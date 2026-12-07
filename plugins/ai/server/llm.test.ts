import {
  SSELineParser,
  ToolCallAccumulator,
  parseExtraBody,
  parseStreamPayload,
} from "./llm";

describe("SSELineParser", () => {
  it("should return data payloads of complete lines", () => {
    const parser = new SSELineParser();
    expect(parser.push('data: {"a":1}\n\ndata: {"b":2}\n\n')).toEqual([
      '{"a":1}',
      '{"b":2}',
    ]);
  });

  it("should buffer lines split across chunks", () => {
    const parser = new SSELineParser();
    expect(parser.push('data: {"te')).toEqual([]);
    expect(parser.push('xt":"hi"}\n')).toEqual(['{"text":"hi"}']);
  });

  it("should ignore comments, events and blank lines", () => {
    const parser = new SSELineParser();
    expect(parser.push(": ping\r\nevent: x\r\n\r\ndata: [DONE]\r\n")).toEqual([
      "[DONE]",
    ]);
  });

  it("should flush a final unterminated line", () => {
    const parser = new SSELineParser();
    parser.push("data: last");
    expect(parser.flush()).toEqual(["last"]);
    expect(parser.flush()).toEqual([]);
  });
});

describe("parseStreamPayload", () => {
  it("should return text content", () => {
    expect(
      parseStreamPayload(
        JSON.stringify({ choices: [{ delta: { content: "안녕" } }] })
      )
    ).toEqual({ type: "text", text: "안녕" });
  });

  it("should report reasoning without returning it as text", () => {
    expect(
      parseStreamPayload(
        JSON.stringify({
          choices: [{ delta: { content: "", reasoning: "thinking" } }],
        })
      )
    ).toEqual({ type: "reasoning" });
    expect(
      parseStreamPayload(
        JSON.stringify({ choices: [{ delta: { reasoning_content: "hmm" } }] })
      )
    ).toEqual({ type: "reasoning" });
  });

  it("should detect the end of the stream", () => {
    expect(parseStreamPayload("[DONE]")).toEqual({ type: "done" });
  });

  it("should ignore invalid or empty payloads", () => {
    expect(parseStreamPayload("not json")).toBeUndefined();
    expect(parseStreamPayload(JSON.stringify({ choices: [] }))).toBeUndefined();
    expect(
      parseStreamPayload(JSON.stringify({ choices: [{ delta: {} }] }))
    ).toBeUndefined();
  });
});

describe("tool calls", () => {
  it("should parse tool call pieces", () => {
    expect(
      parseStreamPayload(
        JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_1",
                    function: { name: "web_search", arguments: "{}" },
                  },
                ],
              },
            },
          ],
        })
      )
    ).toEqual({
      type: "toolCallDeltas",
      deltas: [{ index: 0, id: "call_1", name: "web_search", arguments: "{}" }],
    });
  });

  it("should keep whole calls as sent by Ollama", () => {
    const accumulator = new ToolCallAccumulator();
    accumulator.add([
      {
        index: 0,
        id: "call_a",
        name: "web_search",
        arguments: '{"query":"서울 날씨"}',
      },
    ]);

    expect(accumulator.result()).toEqual([
      { id: "call_a", name: "web_search", arguments: '{"query":"서울 날씨"}' },
    ]);
  });

  it("should join calls streamed in pieces as sent by vLLM", () => {
    const accumulator = new ToolCallAccumulator();
    accumulator.add([{ index: 0, id: "call_b", name: "web_search" }]);
    accumulator.add([{ index: 0, arguments: '{"que' }]);
    accumulator.add([{ index: 1, name: "read_page", arguments: '{"url"' }]);
    accumulator.add([{ index: 0, arguments: 'ry":"vLLM"}' }]);
    accumulator.add([{ index: 1, arguments: ':"https://a.example"}' }]);

    expect(accumulator.result()).toEqual([
      { id: "call_b", name: "web_search", arguments: '{"query":"vLLM"}' },
      {
        id: "call_1",
        name: "read_page",
        arguments: '{"url":"https://a.example"}',
      },
    ]);
  });
});

describe("parseExtraBody", () => {
  it("should return JSON objects only", () => {
    expect(parseExtraBody('{"reasoning_effort":"low"}')).toEqual({
      reasoning_effort: "low",
    });
    expect(parseExtraBody(undefined)).toEqual({});
    expect(parseExtraBody("[1]")).toEqual({});
    expect(parseExtraBody("not json")).toEqual({});
  });
});
