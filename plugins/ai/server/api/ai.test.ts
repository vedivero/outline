import { buildDocument, buildUser, buildViewer } from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { AIAction } from "../../shared/types";
import { LLMClient, LLMError } from "../llm";
import { trimConversation } from "./ai";
import type { ChatMessage } from "../prompts";
import { WebSearchClient } from "../search";

const server = getTestServer();

/**
 * Makes the model stream the given pieces of text instead of calling a
 * server.
 *
 * @param pieces the text to stream.
 * @returns the messages the model received, filled in when it is called.
 */
function mockModel(pieces: string[]) {
  const received: ChatMessage[][] = [];
  vi.spyOn(LLMClient, "streamChat").mockImplementation(
    async function* (messages) {
      received.push(messages);
      yield { type: "reasoning" };
      for (const text of pieces) {
        yield { type: "text", text };
      }
    }
  );
  return received;
}

describe("#ai.generate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should require authentication", async () => {
    const res = await server.post("/api/ai.generate", {
      body: { documentId: crypto.randomUUID(), action: AIAction.Improve },
    });
    expect(res.status).toEqual(401);
  });

  it("should stream generated text as server-sent events", async () => {
    const user = await buildUser();
    const document = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
    });
    const received = mockModel(["안녕", "하세요"]);

    const res = await server.post("/api/ai.generate", user, {
      body: {
        documentId: document.id,
        action: AIAction.Improve,
        text: "안녕 하세요",
      },
    });
    const body = await res.text();

    expect(res.status).toEqual(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(body).toContain("event: thinking");
    expect(body).toContain(`data: ${JSON.stringify({ text: "안녕" })}`);
    expect(body).toContain(`data: ${JSON.stringify({ text: "하세요" })}`);
    expect(body).toContain("event: done");
    expect(received[0][1].content).toContain("안녕 하세요");
  });

  it("should report model errors in the stream", async () => {
    const user = await buildUser();
    const document = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
    });
    vi.spyOn(LLMClient, "streamChat").mockImplementation(
      // oxlint-disable-next-line require-yield
      async function* () {
        throw new LLMError("The AI server could not be reached.");
      }
    );

    const res = await server.post("/api/ai.generate", user, {
      body: {
        documentId: document.id,
        action: AIAction.Summarize,
        text: "Some text",
      },
    });
    const body = await res.text();

    expect(res.status).toEqual(200);
    expect(body).toContain("event: error");
    expect(body).toContain("The AI server could not be reached.");
    expect(body).not.toContain("localhost");
  });

  it("should summarize the stored document rather than client text", async () => {
    const user = await buildUser();
    const document = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
      text: "Quarterly plan with three goals",
    });
    const received = mockModel(["Summary"]);

    const res = await server.post("/api/ai.generate", user, {
      body: {
        documentId: document.id,
        action: AIAction.SummarizeDocument,
        text: "Text that must be ignored",
      },
    });
    await res.text();

    expect(res.status).toEqual(200);
    expect(received[0][1].content).toContain("Quarterly plan with three goals");
    expect(received[0][1].content).not.toContain("Text that must be ignored");
  });

  it("should allow viewers to summarize a document", async () => {
    const user = await buildUser();
    const viewer = await buildViewer({ teamId: user.teamId });
    const document = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
    });
    mockModel(["Summary"]);

    const res = await server.post("/api/ai.generate", viewer, {
      body: {
        documentId: document.id,
        action: AIAction.SummarizeDocument,
      },
    });
    await res.text();

    expect(res.status).toEqual(200);
  });

  it("should not allow viewers to use editing actions", async () => {
    const user = await buildUser();
    const viewer = await buildViewer({ teamId: user.teamId });
    const document = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
    });
    const received = mockModel(["Never"]);

    const res = await server.post("/api/ai.generate", viewer, {
      body: {
        documentId: document.id,
        action: AIAction.Improve,
        text: "Some text",
      },
    });

    expect(res.status).toEqual(403);
    expect(received).toHaveLength(0);
  });

  it("should not allow access to another team's document", async () => {
    const user = await buildUser();
    const document = await buildDocument();
    const received = mockModel(["Never"]);

    const res = await server.post("/api/ai.generate", user, {
      body: {
        documentId: document.id,
        action: AIAction.SummarizeDocument,
      },
    });

    expect([403, 404]).toContain(res.status);
    expect(received).toHaveLength(0);
  });

  it("should require an instruction for custom actions", async () => {
    const user = await buildUser();
    const document = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
    });

    const res = await server.post("/api/ai.generate", user, {
      body: {
        documentId: document.id,
        action: AIAction.Custom,
        text: "Some text",
      },
    });

    expect(res.status).toEqual(400);
  });

  it("should reject unknown actions", async () => {
    const user = await buildUser();
    const document = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
    });

    const res = await server.post("/api/ai.generate", user, {
      body: {
        documentId: document.id,
        action: "unknown",
        text: "Some text",
      },
    });

    expect(res.status).toEqual(400);
  });
});

describe("#ai.chat", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should require authentication", async () => {
    const res = await server.post("/api/ai.chat", {
      body: { messages: [{ role: "user", content: "Hi" }] },
    });
    expect(res.status).toEqual(401);
  });

  it("should stream a reply to the conversation", async () => {
    const user = await buildUser();
    const received = mockModel(["안녕하세요"]);

    const res = await server.post("/api/ai.chat", user, {
      body: {
        messages: [
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello" },
          { role: "user", content: "How are you?" },
        ],
      },
    });
    const body = await res.text();

    expect(res.status).toEqual(200);
    expect(body).toContain(`data: ${JSON.stringify({ text: "안녕하세요" })}`);
    expect(body).toContain("event: done");
    expect(received[0][0].role).toEqual("system");
    expect(received[0].slice(1).map((message) => message.content)).toEqual([
      "Hi",
      "Hello",
      "How are you?",
    ]);
  });

  it("should read the shared document on the server", async () => {
    const user = await buildUser();
    const viewer = await buildViewer({ teamId: user.teamId });
    const document = await buildDocument({
      teamId: user.teamId,
      userId: user.id,
      text: "Quarterly plan with three goals",
    });
    const received = mockModel(["Summary"]);

    const res = await server.post("/api/ai.chat", viewer, {
      body: {
        documentId: document.id,
        messages: [{ role: "user", content: "Summarize this" }],
      },
    });
    await res.text();

    expect(res.status).toEqual(200);
    expect(received[0][0].content).toContain("Quarterly plan with three goals");
  });

  it("should not share another team's document", async () => {
    const user = await buildUser();
    const document = await buildDocument();
    const received = mockModel(["Never"]);

    const res = await server.post("/api/ai.chat", user, {
      body: {
        documentId: document.id,
        messages: [{ role: "user", content: "Summarize this" }],
      },
    });

    expect([403, 404]).toContain(res.status);
    expect(received).toHaveLength(0);
  });

  it("should require the conversation to end with the user", async () => {
    const user = await buildUser();

    const res = await server.post("/api/ai.chat", user, {
      body: { messages: [{ role: "assistant", content: "Hello" }] },
    });

    expect(res.status).toEqual(400);
  });

  it("should stream web search steps and sources", async () => {
    const user = await buildUser();
    let call = 0;
    vi.spyOn(LLMClient, "streamChat").mockImplementation(
      async function* (_messages, _signal, tools) {
        call++;
        if (call === 1 && tools?.length) {
          yield {
            type: "toolCalls",
            calls: [
              { id: "c1", name: "web_search", arguments: '{"query":"날씨"}' },
            ],
          };
          return;
        }
        yield { type: "text", text: "맑음 [1]" };
      }
    );
    vi.spyOn(WebSearchClient, "searchWeb").mockResolvedValue([
      { title: "날씨", url: "https://w.example", snippet: "맑음" },
    ]);

    const res = await server.post("/api/ai.chat", user, {
      body: { messages: [{ role: "user", content: "오늘 날씨는?" }] },
    });
    const body = await res.text();

    expect(res.status).toEqual(200);
    expect(body).toContain(
      `event: search\ndata: ${JSON.stringify({ query: "날씨" })}`
    );
    expect(body).toContain(
      `event: sources\ndata: ${JSON.stringify([
        { n: 1, title: "날씨", url: "https://w.example" },
      ])}`
    );
    expect(body.indexOf("event: sources")).toBeLessThan(
      body.indexOf("event: done")
    );
  });
});

describe("trimConversation", () => {
  it("should drop the oldest messages that do not fit", () => {
    const messages = [
      { role: "user" as const, content: "aaaa" },
      { role: "assistant" as const, content: "bbbb" },
      { role: "user" as const, content: "cccc" },
      { role: "assistant" as const, content: "dddd" },
      { role: "user" as const, content: "eeee" },
    ];

    expect(
      trimConversation(messages, 13).map((message) => message.content)
    ).toEqual(["cccc", "dddd", "eeee"]);
  });

  it("should always keep the newest message", () => {
    expect(
      trimConversation([{ role: "user", content: "long message" }], 3)
    ).toHaveLength(1);
  });
});
