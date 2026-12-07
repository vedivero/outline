import { action, computed, makeObservable, observable } from "mobx";
import Logger from "~/utils/Logger";
import type { AIChatMessage } from "../../shared/types";
import { AIChatValidation } from "../../shared/types";
import type { AISource } from "../api";
import { AIRequestError, streamAIChat } from "../api";

/** How often streamed text is shown, to limit re-rendering. */
const FlushInterval = 80;

let lastId = 0;

/**
 * Returns an id for a chat entry. crypto.randomUUID is avoided as it only
 * exists on secure origins.
 *
 * @returns a unique id.
 */
const nextId = () => `ai-chat-${++lastId}`;

export interface ChatEntry extends AIChatMessage {
  /** A unique id used as the React key. */
  id: string;
  /** The title of the document shared with this question, if any. */
  documentTitle?: string;
  /** Why the reply failed, if it did. */
  error?: "rateLimited" | "failed";
  /** Web searches and page reads made while answering. */
  steps?: ChatStep[];
  /** Web pages used to answer, numbered as the answer cites them. */
  sources?: AISource[];
}

/**
 * A web search, page read or blocked search made while answering.
 */
export interface ChatStep {
  kind: "search" | "read" | "blocked";
  /** The search query or the page title. */
  text: string;
}

export type ChatStatus = "idle" | "loading" | "streaming";

/**
 * Holds the AI chat sidebar state. The conversation lives in memory for the
 * browser tab, so it survives moving between pages but not a reload.
 */
class AIChatStore {
  /** Whether the chat sidebar is open. */
  @observable
  isOpen = false;

  /** The conversation, oldest first. */
  @observable
  entries: ChatEntry[] = [];

  /** Whether a reply is being requested or streamed. */
  @observable
  status: ChatStatus = "idle";

  /** Whether the model is reasoning before it starts writing. */
  @observable
  thinking = false;

  /** Whether the open document is shared with the AI. */
  @observable
  includeDocument = true;

  private abortController?: AbortController;

  constructor() {
    makeObservable(this);
  }

  /** Whether a reply is on its way. */
  @computed
  get isBusy() {
    return this.status !== "idle";
  }

  @action
  open = () => {
    this.isOpen = true;
  };

  @action
  close = () => {
    this.isOpen = false;
  };

  @action
  toggle = () => {
    this.isOpen = !this.isOpen;
  };

  @action
  setIncludeDocument = (value: boolean) => {
    this.includeDocument = value;
  };

  /** Starts a new conversation. */
  @action
  reset = () => {
    this.stop();
    this.entries = [];
  };

  /** Stops the reply that is being written. */
  @action
  stop = () => {
    this.abortController?.abort();
    this.abortController = undefined;
    this.status = "idle";
    this.thinking = false;
  };

  /**
   * Asks the last question again, replacing the reply that failed.
   *
   * @param document the document to share with the AI, if any.
   */
  @action
  retry = (document?: { id: string; title: string }) => {
    if (this.isBusy) {
      return;
    }
    const index = this.entries.map((entry) => entry.role).lastIndexOf("user");
    if (index === -1) {
      return;
    }
    const { content } = this.entries[index];
    this.entries.splice(index);
    void this.send(content, document);
  };

  /**
   * Sends a message and streams the reply into the conversation.
   *
   * @param text the message typed by the user.
   * @param document the document to share with the AI, if any.
   */
  @action
  send = async (text: string, document?: { id: string; title: string }) => {
    const content = text.trim();
    if (!content || this.isBusy) {
      return;
    }

    this.entries.push({
      id: nextId(),
      role: "user",
      content: content.slice(0, AIChatValidation.maxMessageLength),
      documentTitle: document?.title,
    });

    // Failed and empty replies are left out of what the model sees.
    const messages: AIChatMessage[] = this.entries
      .filter((entry) => !entry.error && entry.content.trim())
      .slice(-AIChatValidation.maxMessages)
      .map(({ role, content: body }) => ({ role, content: body }));
    while (messages.length && messages[0].role !== "user") {
      messages.shift();
    }

    const reply: ChatEntry = {
      id: nextId(),
      role: "assistant",
      content: "",
      steps: [],
      sources: [],
    };
    this.entries.push(reply);
    // Mutations go through the observable copy in the array.
    const entry = this.entries[this.entries.length - 1];

    const abortController = new AbortController();
    this.abortController = abortController;
    this.status = "loading";
    this.thinking = false;

    let pending = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = action(() => {
      timer = undefined;
      if (pending) {
        entry.content += pending;
        pending = "";
        this.status = "streaming";
      }
    });

    try {
      await streamAIChat(
        { messages, documentId: document?.id },
        {
          onText: (chunk) => {
            pending += chunk;
            timer ??= setTimeout(flush, FlushInterval);
          },
          onThinking: action(() => {
            this.thinking = true;
          }),
          onSearch: action((query: string) => {
            entry.steps?.push({ kind: "search", text: query });
          }),
          onBlocked: action((query: string) => {
            entry.steps?.push({ kind: "blocked", text: query });
          }),
          onRead: action((page: { title: string; url: string }) => {
            entry.steps?.push({ kind: "read", text: page.title || page.url });
          }),
          onSources: action((sources: AISource[]) => {
            entry.sources = sources;
          }),
          onReset: action(() => {
            pending = "";
            entry.content = "";
          }),
        },
        abortController.signal
      );
    } catch (err) {
      if (!abortController.signal.aborted) {
        Logger.error(
          "AI chat failed",
          err instanceof Error ? err : new Error(String(err))
        );
        action(() => {
          entry.error =
            err instanceof AIRequestError && err.status === 429
              ? "rateLimited"
              : "failed";
        })();
      }
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      flush();
      if (this.abortController === abortController) {
        action(() => {
          this.abortController = undefined;
          this.status = "idle";
          this.thinking = false;
        })();
      }
    }
  };
}

/** The chat state shared by the launcher button and the sidebar. */
export const aiChat = new AIChatStore();
