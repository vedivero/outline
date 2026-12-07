import { CSRF } from "@shared/constants";
import EDITOR_VERSION from "@shared/editor/version";
import { getCSRFToken } from "~/utils/csrf";
import type { AIAction, AIChatMessage, AILanguage } from "../shared/types";
import { AIChatPath, AIGeneratePath } from "../shared/types";

export interface AIRequest {
  /** The document being edited or summarized. */
  documentId: string;
  /** The action to perform. */
  action: AIAction;
  /** The text the action applies to, in Markdown. */
  text?: string;
  /** An instruction typed by the user. */
  prompt?: string;
  /** The target language for translation. */
  language?: AILanguage;
}

export interface AIChatRequest {
  /** The conversation so far, ending with the user's new message. */
  messages: AIChatMessage[];
  /** The document the user is looking at, shared with the AI. */
  documentId?: string;
}

export interface AIStreamHandlers {
  /** Called with each new piece of generated text. */
  onText: (text: string) => void;
  /** Called once when a thinking model starts reasoning. */
  onThinking?: () => void;
  /** Called when the AI searches the web. */
  onSearch?: (query: string) => void;
  /** Called when the AI reads a web page. */
  onRead?: (page: { title: string; url: string }) => void;
  /** Called when a search was not sent as it held document details. */
  onBlocked?: (query: string) => void;
  /** Called with the web pages used, numbered as the answer cites them. */
  onSources?: (sources: AISource[]) => void;
  /** Called when the text received so far was a note, not the answer. */
  onReset?: () => void;
}

/**
 * A web page used to answer, numbered as the answer cites it.
 */
export interface AISource {
  n: number;
  title: string;
  url: string;
}

/**
 * An error from the AI endpoint with a message that can be shown to users.
 */
export class AIRequestError extends Error {
  constructor(
    message: string,
    public status?: number
  ) {
    super(message);
    this.name = "AIRequestError";
  }
}

/**
 * Requests generated text from the server and reads the streamed response.
 *
 * @param request the action to perform.
 * @param handlers callbacks for streamed events.
 * @param signal aborts the request.
 * @returns a promise that resolves when generation is complete.
 * @throws {AIRequestError} if the request fails.
 */
export function streamAI(
  request: AIRequest,
  handlers: AIStreamHandlers,
  signal: AbortSignal
): Promise<void> {
  return streamEvents(AIGeneratePath, request, handlers, signal);
}

/**
 * Sends a chat conversation to the server and reads the streamed reply.
 *
 * @param request the conversation.
 * @param handlers callbacks for streamed events.
 * @param signal aborts the request.
 * @returns a promise that resolves when the reply is complete.
 * @throws {AIRequestError} if the request fails.
 */
export function streamAIChat(
  request: AIChatRequest,
  handlers: AIStreamHandlers,
  signal: AbortSignal
): Promise<void> {
  return streamEvents(AIChatPath, request, handlers, signal);
}

/**
 * Posts a request to a streaming AI endpoint and reads the server-sent events
 * in the response.
 *
 * @param path the endpoint path.
 * @param request the request body.
 * @param handlers callbacks for streamed events.
 * @param signal aborts the request.
 * @returns a promise that resolves when the stream ends.
 * @throws {AIRequestError} if the request fails.
 */
async function streamEvents(
  path: string,
  request: AIRequest | AIChatRequest,
  handlers: AIStreamHandlers,
  signal: AbortSignal
): Promise<void> {
  const headers: Record<string, string> = {
    Accept: "text/event-stream",
    "Content-Type": "application/json",
    "x-editor-version": EDITOR_VERSION,
    "x-api-version": "4",
  };
  const csrfToken = getCSRFToken();
  if (csrfToken) {
    headers[CSRF.headerName] = csrfToken;
  }

  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers,
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok || !response.body) {
    let message: string | undefined;
    try {
      const json = await response.json();
      message = json.message;
    } catch {
      // The body was not JSON, fall back to a generic message.
    }
    throw new AIRequestError(
      response.status === 429
        ? "Too many AI requests. Please wait a moment and try again."
        : (message ?? "The AI request failed."),
      response.status
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });

    let index = buffer.indexOf("\n\n");
    while (index !== -1) {
      const frame = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      handleFrame(frame, handlers);
      index = buffer.indexOf("\n\n");
    }
  }
}

/**
 * Handles one server-sent event frame.
 *
 * @param frame the raw frame text.
 * @param handlers callbacks for streamed events.
 * @throws {AIRequestError} if the frame reports an error.
 */
function handleFrame(frame: string, handlers: AIStreamHandlers) {
  let event = "message";
  let data = "";

  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      data += line.slice(5).trim();
    }
  }

  if (!data) {
    return;
  }

  const json = JSON.parse(data);

  if (event === "error") {
    throw new AIRequestError(json.message ?? "The AI request failed.");
  }
  if (event === "thinking") {
    handlers.onThinking?.();
    return;
  }
  if (event === "reset") {
    handlers.onReset?.();
    return;
  }
  if (event === "search" && typeof json.query === "string") {
    handlers.onSearch?.(json.query);
    return;
  }
  if (event === "blocked" && typeof json.query === "string") {
    handlers.onBlocked?.(json.query);
    return;
  }
  if (
    event === "read" &&
    typeof json.title === "string" &&
    typeof json.url === "string"
  ) {
    handlers.onRead?.({ title: json.title, url: json.url });
    return;
  }
  if (event === "sources" && Array.isArray(json)) {
    handlers.onSources?.(
      json.filter(
        (item): item is AISource =>
          !!item &&
          typeof item.n === "number" &&
          typeof item.title === "string" &&
          typeof item.url === "string" &&
          /^https?:\/\//i.test(item.url)
      )
    );
    return;
  }
  if (event === "message" && typeof json.text === "string") {
    handlers.onText(json.text);
  }
}
