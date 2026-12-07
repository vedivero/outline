import Logger from "@server/logging/Logger";
import type { ToolCall } from "./llm";
import env from "./env";
import { LLMClient, LLMError, parseExtraBody, toError } from "./llm";
import type { ChatMessage } from "./prompts";
import {
  ChatToolName,
  ChatTools,
  buildFinalAnswerMessages,
  buildQueryCheckMessages,
} from "./prompts";
import type { SearchResult } from "./search";
import { WebSearchClient, WebSearchError } from "./search";

/**
 * Where a streamed reply is written.
 */
export interface ReplyOutput {
  /** Sends a piece of the answer. */
  text(text: string): void;
  /** Reports that the model is reasoning. */
  thinking(): void;
  /** Sends a named event with JSON data. */
  event(name: string, data: unknown): void;
}

/**
 * A web page used to answer, numbered as the model cites it.
 */
export interface Source {
  n: number;
  title: string;
  url: string;
}

/**
 * The document shared in the chat, treated as confidential.
 */
export interface SharedDocument {
  title: string;
  text: string;
}

export interface RunChatOptions {
  /** The user asking, for logging. */
  userId: string;
  /** Whether the model may search the web. */
  webSearch: boolean;
  /** The shared document. Search queries are checked against it. */
  document?: SharedDocument;
}

/** The most model calls made for one answer, including the final one. */
export const MaxModelCalls = 4;

/** The most searches made for one answer, including blocked ones. */
export const MaxSearches = 3;

/** The most pages read for one answer. */
export const MaxPagesRead = 3;

/** Returned to the model when a query would reveal the shared document. */
export const BlockedQueryResult =
  "Blocked: the query contained information from the confidential wiki document and was not sent. Search again with general keywords only, or answer without searching.";

/**
 * Streams an answer to a chat conversation. When web search is enabled the
 * model may call the web tools, whose results are added to the conversation
 * before it is asked again. Text written before a tool call is withdrawn
 * from the browser with a `reset` event, as it is a note rather than the
 * answer.
 *
 * @param messages the messages to send, extended with tool calls in place.
 * @param out where the reply is written.
 * @param signal aborts the reply.
 * @param options the user, whether web search is enabled and the document.
 * @returns the number of searches and pages read.
 * @throws {LLMError} if the model returns no answer.
 */
export async function runChat(
  messages: ChatMessage[],
  out: ReplyOutput,
  signal: AbortSignal,
  options: RunChatOptions
): Promise<{ searches: number; pagesRead: number; blocked: number }> {
  const tools = new WebToolRunner(options, out, signal);
  const afterResults = parseExtraBody(env.AI_SEARCH_EXTRA_BODY);
  const conversation = [...messages];
  const results: string[] = [];
  let answer = "";

  for (let call = 0; call < MaxModelCalls && !signal.aborted; call++) {
    // The last call has no tools, so the model has to answer.
    const offerTools = options.webSearch && call < MaxModelCalls - 1;
    let toolCalls: ToolCall[] = [];
    answer = "";

    // Models that saw their own tool calls keep asking for tools even when
    // none are offered, so the last call gets the results as plain text.
    const request =
      !offerTools && results.length
        ? buildFinalAnswerMessages(conversation, results)
        : messages;

    for await (const chunk of LLMClient.streamChat(
      request,
      signal,
      offerTools ? ChatTools : undefined,
      // Calls after the first one read web results, where care matters most.
      call > 0 ? afterResults : undefined
    )) {
      if (chunk.type === "text") {
        answer += chunk.text;
        out.text(chunk.text);
      } else if (chunk.type === "reasoning") {
        out.thinking();
      } else if (chunk.type === "toolCalls") {
        toolCalls = chunk.calls;
      }
    }

    if (!offerTools || !toolCalls.length) {
      break;
    }
    if (answer) {
      out.event("reset", {});
    }

    messages.push({
      role: "assistant",
      content: answer,
      tool_calls: toolCalls.map((toolCall) => ({
        id: toolCall.id,
        type: "function",
        function: { name: toolCall.name, arguments: toolCall.arguments },
      })),
    });
    for (const toolCall of toolCalls) {
      const content = await tools.run(toolCall);
      results.push(content);
      messages.push({ role: "tool", tool_call_id: toolCall.id, content });
    }
  }

  if (!answer.trim() && !signal.aborted) {
    throw new LLMError("The AI did not return an answer. Please try again.");
  }

  const sources = citedSources(answer, tools.sources);
  if (sources.length) {
    out.event(
      "sources",
      sources.map(({ n, title, url }) => ({ n, title, url }))
    );
  }

  return {
    searches: tools.searches,
    pagesRead: tools.pagesRead,
    blocked: tools.blocked,
  };
}

/**
 * Returns the sources cited in an answer, such as "[1]" or "[1, 3]". When
 * nothing is cited, all sources are returned so the user can check them.
 *
 * @param answer the answer text.
 * @param sources the sources found while answering.
 * @returns the sources to show.
 */
export function citedSources<T extends Source>(
  answer: string,
  sources: T[]
): T[] {
  const cited = new Set<number>();
  // gpt-oss sometimes cites with full-width brackets, such as 【1】.
  for (const match of answer.matchAll(/[[【](\d+(?:\s*[,，]\s*\d+)*)[\]】]/g)) {
    for (const value of match[1].split(/[,，]/)) {
      cited.add(Number(value.trim()));
    }
  }

  const used = sources.filter((source) => cited.has(source.n));
  return used.length ? used : sources;
}

/** The longest search query passed to the search engine. */
const MaxQueryLength = 200;

/**
 * Runs the web tools the model asks for during one answer, keeping the
 * numbered list of sources it can cite and read.
 */
class WebToolRunner {
  /** Pages found so far, numbered in the order they were found. */
  public sources: (Source & { snippet: string })[] = [];

  /** The number of searches requested, including blocked ones. */
  public searches = 0;

  /** The number of searches blocked to protect the shared document. */
  public blocked = 0;

  /** The number of pages read. */
  public pagesRead = 0;

  constructor(
    private options: RunChatOptions,
    private out: ReplyOutput,
    private signal: AbortSignal
  ) {}

  /**
   * Runs one tool call.
   *
   * @param call the tool call from the model.
   * @returns the result passed back to the model.
   */
  public async run(call: ToolCall): Promise<string> {
    let args: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(call.arguments || "{}");
      if (parsed && typeof parsed === "object") {
        args = parsed;
      }
    } catch {
      return "The tool arguments were not valid JSON.";
    }

    try {
      switch (call.name) {
        case ChatToolName.WebSearch:
          return await this.search(args.query);
        case ChatToolName.ReadPage:
          return await this.read(args.url);
        default:
          return `Unknown tool "${call.name}".`;
      }
    } catch (err) {
      if (err instanceof WebSearchError) {
        return err.message;
      }
      if (this.signal.aborted) {
        throw err;
      }
      Logger.error("AI web tool failed", toError(err));
      return "The tool failed.";
    }
  }

  private async search(value: unknown): Promise<string> {
    const query =
      typeof value === "string" ? value.trim().slice(0, MaxQueryLength) : "";
    if (!query) {
      return "A search query is required.";
    }
    if (this.searches >= MaxSearches) {
      return "The search limit for this answer was reached. Answer with the results you already have.";
    }
    this.searches++;

    const { document, userId } = this.options;
    if (document && !(await this.isAllowed(query, document))) {
      this.blocked++;
      Logger.info("plugins", "AI web search blocked", { userId, query });
      this.out.event("blocked", { query });
      return BlockedQueryResult;
    }

    this.out.event("search", { query });
    const results = await WebSearchClient.searchWeb(query, this.signal);
    Logger.info("plugins", "AI web search", {
      userId,
      query,
      resultCount: results.length,
    });

    if (!results.length) {
      return "No results were found.";
    }
    return JSON.stringify(results.map((result) => this.number(result)));
  }

  /**
   * Asks the model whether a query can leave the company without revealing
   * the shared document. Anything but a clear ALLOW blocks the query.
   *
   * @param query the search query.
   * @param document the shared document.
   * @returns true if the query can be sent.
   */
  private async isAllowed(
    query: string,
    document: SharedDocument
  ): Promise<boolean> {
    let verdict = "";
    for await (const chunk of LLMClient.streamChat(
      buildQueryCheckMessages(query, document),
      this.signal
    )) {
      if (chunk.type === "text") {
        verdict += chunk.text;
      }
    }
    return /\bALLOW\b/i.test(verdict) && !/\bBLOCK\b/i.test(verdict);
  }

  private async read(value: unknown): Promise<string> {
    const url = typeof value === "string" ? value.trim() : "";
    const source = this.sources.find((item) => item.url === url);
    if (!source) {
      return "Only addresses from the search results can be read.";
    }
    if (this.pagesRead >= MaxPagesRead) {
      return "The page limit for this answer was reached. Answer with what you already have.";
    }
    this.pagesRead++;
    this.out.event("read", { title: source.title, url: source.url });

    const page = await WebSearchClient.readPage(source.url, this.signal);
    return JSON.stringify({
      n: source.n,
      title: page.title || source.title,
      text: page.text || "The page has no readable text.",
    });
  }

  /**
   * Gives a search result its source number, reusing the number of a page
   * that was already found.
   *
   * @param result the search result.
   * @returns the result with its number.
   */
  private number(result: SearchResult): Source & { snippet: string } {
    const existing = this.sources.find((item) => item.url === result.url);
    if (existing) {
      return existing;
    }
    const source = { n: this.sources.length + 1, ...result };
    this.sources.push(source);
    return source;
  }
}
