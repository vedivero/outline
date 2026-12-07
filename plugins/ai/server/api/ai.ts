import { PassThrough } from "node:stream";
import Router from "@koa/router";
import documentLoader from "@server/commands/documentLoader";
import { NotFoundError, ValidationError } from "@server/errors";
import Logger from "@server/logging/Logger";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import validate from "@server/middlewares/validate";
import type { Document, User } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import { authorize } from "@server/policies";
import type { APIContext } from "@server/types";
import { AuthenticationType } from "@server/types";
import type { AIChatMessage } from "../../shared/types";
import { AIAction, AIEditActions } from "../../shared/types";
import env from "../env";
import { LLMClient, LLMError, toError } from "../llm";
import type { ReplyOutput } from "../chat";
import { runChat } from "../chat";
import { buildChatMessages, buildMessages } from "../prompts";
import * as T from "./schema";

/** How often a comment is sent to keep idle connections and proxies open. */
const PingInterval = 15 * 1000;

/** Socket idle timeout used while a response is streaming. */
const StreamSocketTimeout = 5 * 60 * 1000;

/** Actions where the end of the text matters more than the start. */
const tailActions: AIAction[] = [AIAction.Continue, AIAction.Draft];

const router = new Router();

/**
 * Loads a document for an AI request, failing if the user cannot read it.
 *
 * @param id the document id.
 * @param user the user making the request.
 * @returns the document.
 */
async function loadDocument(id: string, user: User): Promise<Document> {
  const document = await documentLoader({ id, user });
  if (document.deletedAt) {
    throw NotFoundError();
  }
  return document;
}

/**
 * Streams a reply to the browser as server-sent events: a `data` frame for
 * each piece of text, `thinking` once when the model starts reasoning, any
 * named events from the producer, then `done`, or `error` with a message
 * that is safe to show.
 *
 * @param ctx the request context.
 * @param produce writes the reply, resolving with details for the log.
 * @param log details added to the log line written when the stream ends.
 */
function streamReply(
  ctx: APIContext<T.AIGenerateReq> | APIContext<T.AIChatReq>,
  produce: (
    out: ReplyOutput,
    signal: AbortSignal
  ) => Promise<Record<string, unknown> | void>,
  log: Record<string, unknown>
) {
  const stream = new PassThrough();
  const abort = new AbortController();
  const socket = ctx.req.socket;
  const originalTimeout = socket.timeout ?? 0;
  const startedAt = Date.now();
  let outputLength = 0;
  let reasoningSent = false;

  const write = (frame: string) => {
    if (!stream.writableEnded) {
      stream.write(frame);
    }
  };

  const out: ReplyOutput = {
    text: (text) => {
      outputLength += text.length;
      write(`data: ${JSON.stringify({ text })}\n\n`);
    },
    thinking: () => {
      if (!reasoningSent) {
        reasoningSent = true;
        write("event: thinking\ndata: {}\n\n");
      }
    },
    event: (name, data) => {
      write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
    },
  };

  const ping = setInterval(() => write(": ping\n\n"), PingInterval);

  const finish = () => {
    clearInterval(ping);
    socket.setTimeout(originalTimeout);
    if (!stream.writableEnded) {
      stream.end();
    }
  };

  // Stop generating when the browser goes away, e.g. the user cancelled.
  ctx.res.on("close", () => {
    if (!ctx.res.writableFinished) {
      abort.abort();
    }
    finish();
  });

  socket.setTimeout(StreamSocketTimeout);
  ctx.compress = false;
  ctx.set("Content-Type", "text/event-stream; charset=utf-8");
  ctx.set("Cache-Control", "no-cache, no-transform");
  ctx.set("X-Accel-Buffering", "no");
  ctx.status = 200;
  ctx.body = stream;

  void (async () => {
    let details: Record<string, unknown> | void = undefined;
    try {
      details = await produce(out, abort.signal);
      write("event: done\ndata: {}\n\n");
    } catch (err) {
      const message =
        err instanceof LLMError
          ? err.message
          : "Something went wrong while generating a response.";
      if (!(err instanceof LLMError)) {
        Logger.error("AI generation failed", toError(err));
      }
      write(`event: error\ndata: ${JSON.stringify({ message })}\n\n`);
    } finally {
      Logger.info("plugins", "AI generation", {
        ...log,
        ...details,
        outputLength,
        durationMs: Date.now() - startedAt,
        cancelled: abort.signal.aborted,
      });
      finish();
    }
  })();
}

router.post(
  "ai.generate",
  rateLimiter({ requests: 30, duration: 60 }),
  auth({ type: AuthenticationType.APP }),
  validate(T.AIGenerateSchema),
  async (ctx: APIContext<T.AIGenerateReq>) => {
    const { documentId, action, prompt, language } = ctx.input.body;
    const { user } = ctx.state.auth;

    const document = await loadDocument(documentId, user);
    if (AIEditActions.includes(action)) {
      authorize(user, "update", document);
    }

    // The whole document is read on the server so that only content the user
    // is allowed to see is ever sent to the model.
    let text =
      action === AIAction.SummarizeDocument
        ? await DocumentHelper.toMarkdown(document, { includeTitle: false })
        : (ctx.input.body.text ?? "");

    if (action === AIAction.SummarizeDocument && !text.trim()) {
      throw ValidationError("The document is empty");
    }

    if (text.length > env.AI_MAX_INPUT_CHARS) {
      text = tailActions.includes(action)
        ? text.slice(-env.AI_MAX_INPUT_CHARS)
        : text.slice(0, env.AI_MAX_INPUT_CHARS);
    }

    const messages = buildMessages({
      action,
      text,
      prompt,
      language,
      title: document.title,
    });

    streamReply(
      ctx,
      async (out, signal) => {
        for await (const chunk of LLMClient.streamChat(messages, signal)) {
          if (chunk.type === "text") {
            out.text(chunk.text);
          } else if (chunk.type === "reasoning") {
            out.thinking();
          }
        }
      },
      {
        userId: user.id,
        documentId: document.id,
        action,
        inputLength: text.length,
      }
    );
  }
);

router.post(
  "ai.chat",
  rateLimiter({ requests: 30, duration: 60 }),
  auth({ type: AuthenticationType.APP }),
  validate(T.AIChatSchema),
  async (ctx: APIContext<T.AIChatReq>) => {
    const { documentId } = ctx.input.body;
    const { user } = ctx.state.auth;
    const budget = env.AI_MAX_INPUT_CHARS;

    // As with summaries, the document is read on the server so that only
    // content the user is allowed to see is sent to the model.
    let document: { title: string; text: string } | undefined;
    if (documentId) {
      const model = await loadDocument(documentId, user);
      const text = await DocumentHelper.toMarkdown(model, {
        includeTitle: false,
      });
      document = { title: model.title, text: text.slice(0, budget) };
    }

    const messages = trimConversation(ctx.input.body.messages, budget);
    const webSearch = !!env.AI_SEARCH_URL;
    const prompt = buildChatMessages({ messages, document, webSearch });

    streamReply(
      ctx,
      (out, signal) =>
        runChat(prompt, out, signal, {
          userId: user.id,
          webSearch,
          document,
        }),
      {
        userId: user.id,
        documentId: documentId ?? null,
        action: "chat",
        inputLength:
          (document?.text.length ?? 0) +
          messages.reduce((sum, message) => sum + message.content.length, 0),
      }
    );
  }
);

/**
 * Drops the oldest messages so that the conversation fits the input budget.
 * The newest message is always kept.
 *
 * @param messages the conversation, oldest first.
 * @param budget the maximum number of characters to keep.
 * @returns the messages that fit, oldest first, starting with a user message.
 */
export function trimConversation(
  messages: AIChatMessage[],
  budget: number
): AIChatMessage[] {
  const kept: AIChatMessage[] = [];
  let length = 0;

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (kept.length > 0 && length + message.content.length > budget) {
      break;
    }
    kept.unshift(message);
    length += message.content.length;
  }

  // Models expect the conversation to start with the user.
  while (kept.length > 1 && kept[0].role !== "user") {
    kept.shift();
  }
  return kept;
}

export default router;
