import type { ReplyOutput } from "./chat";
import {
  BlockedQueryResult,
  MaxModelCalls,
  MaxSearches,
  citedSources,
  runChat,
} from "./chat";
import type { ChatChunk, ToolDefinition } from "./llm";
import { LLMClient, LLMError } from "./llm";
import type { ChatMessage } from "./prompts";
import { FinalAnswerNote } from "./prompts";
import { WebSearchClient, WebSearchError } from "./search";
import env from "./env";

interface Call {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  extra?: Record<string, unknown>;
}

/**
 * Makes the model reply with the given chunks, one list per call, and
 * records what it received.
 *
 * @param replies the chunks for each call, the last one is repeated.
 * @returns the calls received.
 */
function mockModel(replies: ChatChunk[][]) {
  const calls: Call[] = [];
  vi.spyOn(LLMClient, "streamChat").mockImplementation(
    async function* (messages, _signal, tools, extra) {
      calls.push({ messages: [...messages], tools, extra });
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
      for (const chunk of reply) {
        yield chunk;
      }
    }
  );
  return calls;
}

/**
 * Collects what is written to the browser.
 *
 * @returns the output and the recorded text and events.
 */
function collect() {
  const result = {
    text: "",
    events: [] as { name: string; data: unknown }[],
  };
  const out: ReplyOutput = {
    text: (text) => {
      result.text += text;
    },
    thinking: () => undefined,
    event: (name, data) => {
      result.events.push({ name, data });

      // The browser drops the text shown so far on reset.
      if (name === "reset") {
        result.text = "";
      }
    },
  };
  return { out, result };
}

const toolCall = (
  name: string,
  args: Record<string, unknown>,
  id = "c1"
): ChatChunk => ({
  type: "toolCalls",
  calls: [{ id, name, arguments: JSON.stringify(args) }],
});

const base: ChatMessage[] = [
  { role: "system", content: "rules" },
  { role: "user", content: "question" },
];

describe("runChat", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should not offer tools when web search is off", async () => {
    const calls = mockModel([[{ type: "text", text: "답" }]]);
    const { out, result } = collect();

    await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: false,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].tools).toBeUndefined();
    expect(result.text).toEqual("답");
  });

  it("should search, pass the results back and report sources", async () => {
    const calls = mockModel([
      [toolCall("web_search", { query: "서울 날씨" })],
      [{ type: "text", text: "맑음 [1]" }],
    ]);
    const search = vi
      .spyOn(WebSearchClient, "searchWeb")
      .mockResolvedValue([
        { title: "날씨", url: "https://w.example", snippet: "맑음" },
      ]);
    const { out, result } = collect();

    const stats = await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
    });

    expect(search).toHaveBeenCalledWith("서울 날씨", expect.anything());
    expect(calls).toHaveLength(2);
    expect(calls[0].tools?.map((tool) => tool.function.name)).toEqual([
      "web_search",
      "read_page",
    ]);

    const [assistant, tool] = calls[1].messages.slice(-2);
    expect(assistant.tool_calls?.[0].function.name).toEqual("web_search");
    expect(tool.role).toEqual("tool");
    expect(tool.tool_call_id).toEqual("c1");
    expect(JSON.parse(tool.content)).toEqual([
      { n: 1, title: "날씨", url: "https://w.example", snippet: "맑음" },
    ]);

    expect(result.text).toEqual("맑음 [1]");
    expect(result.events).toEqual([
      { name: "search", data: { query: "서울 날씨" } },
      {
        name: "sources",
        data: [{ n: 1, title: "날씨", url: "https://w.example" }],
      },
    ]);
    expect(stats).toEqual({ searches: 1, pagesRead: 0, blocked: 0 });
  });

  it("should only read pages from the search results", async () => {
    const calls = mockModel([
      [toolCall("read_page", { url: "http://10.0.0.1/admin" })],
      [{ type: "text", text: "답" }],
    ]);
    const read = vi.spyOn(WebSearchClient, "readPage");
    const { out } = collect();

    await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
    });

    expect(read).not.toHaveBeenCalled();
    expect(calls[1].messages[calls[1].messages.length - 1].content).toContain(
      "Only addresses from the search results"
    );
  });

  it("should read a page that was found", async () => {
    mockModel([
      [toolCall("web_search", { query: "q" })],
      [toolCall("read_page", { url: "https://a.example" }, "c2")],
      [{ type: "text", text: "답" }],
    ]);
    vi.spyOn(WebSearchClient, "searchWeb").mockResolvedValue([
      { title: "A", url: "https://a.example", snippet: "" },
    ]);
    const read = vi
      .spyOn(WebSearchClient, "readPage")
      .mockResolvedValue({ title: "A page", text: "본문" });
    const { out, result } = collect();

    const stats = await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
    });

    expect(read).toHaveBeenCalledWith("https://a.example", expect.anything());
    expect(result.events.map((event) => event.name)).toEqual([
      "search",
      "read",
      "sources",
    ]);
    expect(stats).toEqual({ searches: 1, pagesRead: 1, blocked: 0 });
  });

  it("should limit searches and model calls", async () => {
    const again = toolCall("web_search", { query: "again" });
    const calls = mockModel([
      [again],
      [again],
      [again],
      [{ type: "text", text: "답" }],
    ]);
    const search = vi.spyOn(WebSearchClient, "searchWeb").mockResolvedValue([]);
    const { out, result } = collect();

    await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
    });

    expect(calls).toHaveLength(MaxModelCalls);
    expect(calls[MaxModelCalls - 1].tools).toBeUndefined();
    // The final call gets the results as text, without the tool calls.
    const final = calls[MaxModelCalls - 1].messages;
    expect(final).toHaveLength(base.length);
    expect(final.some((message) => message.role === "tool")).toBe(false);
    expect(final[final.length - 1].role).toEqual("user");
    expect(final[final.length - 1].content).toContain("<web_results>");
    expect(final[final.length - 1].content).toContain(FinalAnswerNote);
    expect(search.mock.calls.length).toBeLessThanOrEqual(MaxSearches);
    expect(result.text).toEqual("답");
  });

  it("should fail when the model returns no answer", async () => {
    mockModel([[toolCall("web_search", { query: "again" })]]);
    vi.spyOn(WebSearchClient, "searchWeb").mockResolvedValue([]);
    const { out } = collect();

    await expect(
      runChat([...base], out, new AbortController().signal, {
        userId: "u",
        webSearch: true,
      })
    ).rejects.toThrow(LLMError);
  });

  it("should pass search failures to the model", async () => {
    const calls = mockModel([
      [toolCall("web_search", { query: "q" })],
      [{ type: "text", text: "검색 실패" }],
    ]);
    vi.spyOn(WebSearchClient, "searchWeb").mockRejectedValue(
      new WebSearchError("The web search failed.")
    );
    const { out, result } = collect();

    await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
    });

    expect(calls[1].messages[calls[1].messages.length - 1].content).toEqual(
      "The web search failed."
    );
    expect(result.text).toEqual("검색 실패");
  });
});

describe("citedSources", () => {
  const sources = [1, 2, 3].map((n) => ({
    n,
    title: String(n),
    url: `https://a.example/${n}`,
  }));

  it("should keep only the cited sources", () => {
    expect(
      citedSources("가 [1], 나 [3]", sources).map((source) => source.n)
    ).toEqual([1, 3]);
    expect(
      citedSources("가 [2, 3]", sources).map((source) => source.n)
    ).toEqual([2, 3]);
  });

  it("should read full-width citations", () => {
    expect(citedSources("가 【2】", sources).map((source) => source.n)).toEqual(
      [2]
    );
  });

  it("should keep all sources when none is cited", () => {
    expect(citedSources("찾지 못했습니다.", sources)).toHaveLength(3);
  });
});

describe("runChat text", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should withdraw text written before a search", async () => {
    mockModel([
      [
        { type: "text", text: "찾아볼게요." },
        toolCall("web_search", { query: "q" }),
      ],
      [{ type: "text", text: "답 [1]" }],
    ]);
    vi.spyOn(WebSearchClient, "searchWeb").mockResolvedValue([
      { title: "A", url: "https://a.example", snippet: "" },
    ]);
    const { out, result } = collect();

    await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
    });

    expect(result.text).toEqual("답 [1]");
    expect(result.events.map((event) => event.name)).toEqual([
      "reset",
      "search",
      "sources",
    ]);
  });
});

describe("runChat with a shared document", () => {
  const document = { title: "회의", text: "코드명 블루펭귄-7 프로젝트" };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should block queries that reveal the document", async () => {
    const calls = mockModel([
      [toolCall("web_search", { query: "블루펭귄-7 상표" })],
      [{ type: "text", text: "BLOCK" }],
      [{ type: "text", text: "외부 검색엔진에 보낼 수 없습니다." }],
    ]);
    const search = vi.spyOn(WebSearchClient, "searchWeb");
    const { out, result } = collect();

    const stats = await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
      document,
    });

    expect(search).not.toHaveBeenCalled();
    expect(calls[1].tools).toBeUndefined();
    expect(calls[1].messages[1].content).toContain("블루펭귄-7");
    expect(calls[1].messages[1].content).toContain(
      "Search query: 블루펭귄-7 상표"
    );
    const final = calls[2].messages;
    expect(final[final.length - 1].content).toEqual(BlockedQueryResult);
    expect(result.events).toEqual([
      { name: "blocked", data: { query: "블루펭귄-7 상표" } },
    ]);
    expect(stats).toEqual({ searches: 1, pagesRead: 0, blocked: 1 });
  });

  it("should block queries when the check is unclear", async () => {
    mockModel([
      [toolCall("web_search", { query: "q" })],
      [{ type: "text", text: "Not sure" }],
      [{ type: "text", text: "답" }],
    ]);
    const search = vi.spyOn(WebSearchClient, "searchWeb");
    const { out } = collect();

    await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
      document,
    });

    expect(search).not.toHaveBeenCalled();
  });

  it("should send general queries", async () => {
    mockModel([
      [toolCall("web_search", { query: "company wiki case study" })],
      [{ type: "text", text: "ALLOW" }],
      [{ type: "text", text: "사례 [1]" }],
    ]);
    const search = vi
      .spyOn(WebSearchClient, "searchWeb")
      .mockResolvedValue([
        { title: "A", url: "https://a.example", snippet: "" },
      ]);
    const { out, result } = collect();

    await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
      document,
    });

    expect(search).toHaveBeenCalledWith(
      "company wiki case study",
      expect.anything()
    );
    expect(result.text).toEqual("사례 [1]");
  });
});

describe("runChat request options", () => {
  const original = env.AI_SEARCH_EXTRA_BODY;

  afterEach(() => {
    env.AI_SEARCH_EXTRA_BODY = original;
    vi.restoreAllMocks();
  });

  it("should add the search options only after web results", async () => {
    env.AI_SEARCH_EXTRA_BODY = '{"reasoning_effort":"medium"}';
    const calls = mockModel([
      [toolCall("web_search", { query: "q" })],
      [{ type: "text", text: "답" }],
    ]);
    vi.spyOn(WebSearchClient, "searchWeb").mockResolvedValue([]);
    const { out } = collect();

    await runChat([...base], out, new AbortController().signal, {
      userId: "u",
      webSearch: true,
    });

    expect(calls[0].extra).toBeUndefined();
    expect(calls[1].extra).toEqual({ reasoning_effort: "medium" });
  });
});
