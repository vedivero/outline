import Logger from "@server/logging/Logger";
import fetch from "@server/utils/fetch";
import env from "./env";
import type { ChatMessage } from "./prompts";

/**
 * A tool the model asked to run.
 */
export interface ToolCall {
  /** The id used to answer the call. */
  id: string;
  /** The name of the tool. */
  name: string;
  /** The arguments, as a JSON string. */
  arguments: string;
}

/**
 * A tool the model may call, in the OpenAI function calling format.
 */
export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/**
 * A piece of a streamed model response. Tool calls are reported once, after
 * the stream ends.
 */
export type ChatChunk =
  | { type: "text"; text: string }
  | { type: "reasoning" }
  | { type: "toolCalls"; calls: ToolCall[] }
  | { type: "done" };

/**
 * Part of a tool call as it arrives in a stream. Ollama sends whole calls
 * while vLLM sends the arguments in pieces, joined by index.
 */
export interface ToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}

/**
 * A parsed stream payload.
 */
export type StreamPart =
  | Exclude<ChatChunk, { type: "toolCalls" }>
  | { type: "toolCallDeltas"; deltas: ToolCallDelta[] };

/**
 * Joins streamed tool call pieces into complete calls.
 */
export class ToolCallAccumulator {
  private calls = new Map<number, ToolCall>();

  /**
   * Adds pieces of tool calls.
   *
   * @param deltas the pieces received.
   */
  public add(deltas: ToolCallDelta[]) {
    for (const delta of deltas) {
      const call = this.calls.get(delta.index) ?? {
        id: "",
        name: "",
        arguments: "",
      };
      if (delta.id) {
        call.id = delta.id;
      }
      if (delta.name) {
        call.name += delta.name;
      }
      if (delta.arguments) {
        call.arguments += delta.arguments;
      }
      this.calls.set(delta.index, call);
    }
  }

  /**
   * Returns the complete calls in order.
   *
   * @returns the calls that have a tool name.
   */
  public result(): ToolCall[] {
    return [...this.calls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, call]) => ({
        ...call,
        id: call.id || `call_${index}`,
      }))
      .filter((call) => call.name);
  }
}

/**
 * An error raised when the model server cannot be used. The message is safe
 * to show to users and never contains the server address.
 */
export class LLMError extends Error {
  constructor(
    message: string,
    public status?: number
  ) {
    super(message);
    this.name = "LLMError";
  }
}

/**
 * Splits a server-sent events stream into the payloads of its "data:" lines,
 * buffering partial lines between chunks.
 */
export class SSELineParser {
  private buffer = "";

  /**
   * Adds a chunk of the stream.
   *
   * @param chunk the text received.
   * @returns the data payloads of every line completed by this chunk.
   */
  public push(chunk: string): string[] {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    return this.extract(lines);
  }

  /**
   * Flushes any final line that was not terminated by a newline.
   *
   * @returns the data payload of the remaining line, if any.
   */
  public flush(): string[] {
    const rest = this.buffer;
    this.buffer = "";
    return this.extract([rest]);
  }

  private extract(lines: string[]): string[] {
    return lines
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
  }
}

/**
 * Converts one OpenAI-compatible stream payload into a part. Reasoning
 * content from thinking models is reported but not returned as text.
 *
 * @param payload the data payload of one stream line.
 * @returns the part, or undefined if the payload carries nothing useful.
 */
export function parseStreamPayload(payload: string): StreamPart | undefined {
  if (payload === "[DONE]") {
    return { type: "done" };
  }

  let json: {
    choices?: {
      delta?: {
        content?: string | null;
        reasoning?: string | null;
        reasoning_content?: string | null;
        tool_calls?: {
          index?: number;
          id?: string;
          function?: { name?: string; arguments?: string };
        }[];
      };
    }[];
  };

  try {
    json = JSON.parse(payload);
  } catch {
    return undefined;
  }

  const delta = json.choices?.[0]?.delta;
  if (!delta) {
    return undefined;
  }
  if (delta.tool_calls?.length) {
    return {
      type: "toolCallDeltas",
      deltas: delta.tool_calls.map((call, position) => ({
        index: call.index ?? position,
        id: call.id,
        name: call.function?.name,
        arguments: call.function?.arguments,
      })),
    };
  }
  if (delta.content) {
    return { type: "text", text: delta.content };
  }
  if (delta.reasoning || delta.reasoning_content) {
    return { type: "reasoning" };
  }
  return undefined;
}

/**
 * Normalizes a thrown value into an Error for logging.
 *
 * @param err the thrown value.
 * @returns an Error.
 */
export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Parses an optional setting holding extra request fields as a JSON object,
 * such as AI_EXTRA_BODY.
 *
 * @param setting the JSON text of the setting.
 * @returns the extra request fields.
 */
export function parseExtraBody(setting?: string): Record<string, unknown> {
  if (!setting) {
    return {};
  }
  try {
    const value = JSON.parse(setting);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    return {};
  }
}

/**
 * Streams a chat completion from the configured OpenAI-compatible server.
 *
 * @param messages the chat messages.
 * @param signal aborts the request, e.g. when the browser disconnects.
 * @param tools tools the model may call.
 * @param extra request fields for this call, applied after AI_EXTRA_BODY.
 * @yields chunks of the response.
 * @throws {LLMError} if the server cannot be reached or rejects the request.
 */
export async function* streamChat(
  messages: ChatMessage[],
  signal: AbortSignal,
  tools?: ToolDefinition[],
  extra?: Record<string, unknown>
): AsyncGenerator<ChatChunk> {
  if (!env.AI_BASE_URL || !env.AI_MODEL) {
    throw new LLMError("AI is not configured.");
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (env.AI_API_KEY) {
    headers.Authorization = `Bearer ${env.AI_API_KEY}`;
  }

  let response;
  try {
    response = await fetch(`${env.AI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...parseExtraBody(env.AI_EXTRA_BODY),
        ...extra,
        model: env.AI_MODEL,
        messages,
        stream: true,
        ...(tools?.length ? { tools } : {}),
      }),
      signal,

      // The address comes only from server configuration, and the model
      // server is expected to live on the internal network.
      allowPrivateIPAddress: true,
    });
  } catch (err) {
    if (signal.aborted) {
      return;
    }
    Logger.error("AI model server request failed", toError(err));
    throw new LLMError("The AI server could not be reached.");
  }

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    Logger.warn("AI model server returned an error", {
      status: response.status,
      detail: detail.slice(0, 500),
    });
    throw new LLMError("The AI server returned an error.", response.status);
  }

  const parser = new SSELineParser();
  const decoder = new TextDecoder();
  const toolCalls = new ToolCallAccumulator();

  // Returns the chunk to pass on, collecting tool call pieces on the way.
  const handle = (payload: string): ChatChunk | undefined => {
    const parsed = parseStreamPayload(payload);
    if (parsed?.type === "toolCallDeltas") {
      toolCalls.add(parsed.deltas);
      return undefined;
    }
    return parsed;
  };

  try {
    let ended = false;
    for await (const chunk of response.body) {
      const text =
        typeof chunk === "string"
          ? chunk
          : decoder.decode(chunk as Buffer, { stream: true });

      for (const payload of parser.push(text)) {
        const parsed = handle(payload);
        if (parsed?.type === "done") {
          ended = true;
          break;
        }
        if (parsed) {
          yield parsed;
        }
      }
      if (ended) {
        break;
      }
    }

    if (!ended) {
      for (const payload of parser.flush()) {
        const parsed = handle(payload);
        if (parsed && parsed.type !== "done") {
          yield parsed;
        }
      }
    }

    const calls = toolCalls.result();
    if (calls.length) {
      yield { type: "toolCalls", calls };
    }
  } catch (err) {
    if (signal.aborted) {
      return;
    }
    Logger.error("AI model stream failed", toError(err));
    throw new LLMError("The AI response was interrupted.");
  }
}

/**
 * Model client used by the API, an object so that tests can replace it.
 */
export const LLMClient = { streamChat };
