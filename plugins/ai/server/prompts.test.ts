import { AIAction, AILanguage } from "../shared/types";
import {
  buildChatMessages,
  buildFinalAnswerMessages,
  buildMessages,
  buildQueryCheckMessages,
  detectLanguage,
} from "./prompts";

describe("buildMessages", () => {
  it("should include the text and keep the input language", () => {
    const messages = buildMessages({
      action: AIAction.Improve,
      text: "회의는 내일 합니다",
    });

    expect(messages).toHaveLength(2);
    expect(messages[0].role).toEqual("system");
    expect(messages[0].content).toContain("entire reply in Korean");
    expect(messages[1].role).toEqual("user");
    expect(messages[1].content).toContain("회의는 내일 합니다");
  });

  it("should name the target language when translating", () => {
    const messages = buildMessages({
      action: AIAction.Translate,
      text: "Hello",
      language: AILanguage.Korean,
    });

    expect(messages[1].content).toContain("into Korean");
    expect(messages[0].content).not.toContain("entire reply in");
  });

  it("should default translation to English", () => {
    const messages = buildMessages({
      action: AIAction.Translate,
      text: "안녕하세요",
    });

    expect(messages[1].content).toContain("into English");
  });

  it("should include the instruction for custom actions", () => {
    const messages = buildMessages({
      action: AIAction.Custom,
      text: "본문",
      prompt: "표로 정리해 줘",
    });

    expect(messages[1].content).toContain("표로 정리해 줘");
    expect(messages[1].content).toContain("본문");
  });

  it("should draft without context", () => {
    const messages = buildMessages({
      action: AIAction.Draft,
      prompt: "주간 회의 안건",
      title: "회의록",
    });

    expect(messages[1].content).toContain("주간 회의 안건");
    expect(messages[1].content).toContain("Document title: 회의록");
    expect(messages[1].content).not.toContain("---");
  });

  it("should add preceding text as context when drafting", () => {
    const messages = buildMessages({
      action: AIAction.Draft,
      prompt: "다음 단락",
      text: "앞부분",
    });

    expect(messages[1].content).toContain("the document so far ends with");
    expect(messages[1].content).toContain("앞부분");
  });
});

describe("detectLanguage", () => {
  it("should detect Korean even with some English words", () => {
    expect(detectLanguage("Outline 서버 설치를 다음주까지 마친다")).toEqual(
      "Korean"
    );
  });

  it("should detect other languages", () => {
    expect(detectLanguage("The meeting is tomorrow")).toEqual("English");
    expect(detectLanguage("会議は明日です")).toEqual("Japanese");
    expect(detectLanguage("会议明天举行")).toEqual("Chinese");
    expect(detectLanguage("1234 !!")).toBeUndefined();
  });
});

describe("reply language", () => {
  it("should keep the language of the text when editing it", () => {
    const messages = buildMessages({
      action: AIAction.FixSpelling,
      text: "The meeting is tomorow",
    });

    expect(messages[0].content).toContain("entire reply in English");
  });

  it("should summarize in Korean whatever the input language", () => {
    for (const action of [AIAction.Summarize, AIAction.SummarizeDocument]) {
      const messages = buildMessages({
        action,
        text: "The meeting is tomorrow",
      });

      expect(messages[0].content).toContain("entire reply in Korean");
      expect(messages[0].content).not.toContain("entire reply in English");
    }
  });

  it("should draft in Korean unless asked otherwise", () => {
    const messages = buildMessages({
      action: AIAction.Draft,
      prompt: "Write a meeting agenda",
    });

    expect(messages[0].content).toContain("entire reply in Korean");
    expect(messages[0].content).toContain(
      "unless the instruction asks for another language"
    );
  });

  it("should default custom instructions to Korean", () => {
    const messages = buildMessages({
      action: AIAction.Custom,
      text: "Hello",
      prompt: "Make this a table",
    });

    expect(messages[0].content).toContain("reply in Korean by default");
  });
});

describe("buildChatMessages", () => {
  it("should reply in Korean and keep the conversation", () => {
    const messages = buildChatMessages({
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "안녕하세요" },
        { role: "user", content: "What can you do?" },
      ],
    });

    expect(messages).toHaveLength(4);
    expect(messages[0].role).toEqual("system");
    expect(messages[0].content).toContain("Always reply in Korean");
    expect(messages[0].content).not.toContain("<document>");
    expect(messages.slice(1).map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
  });

  it("should include the shared document", () => {
    const messages = buildChatMessages({
      messages: [{ role: "user", content: "요약해 줘" }],
      document: { title: "주간 회의", text: "서버 설치를 마친다" },
    });

    expect(messages[0].content).toContain("Document title: 주간 회의");
    expect(messages[0].content).toContain("서버 설치를 마친다");
  });
});

describe("buildChatMessages with web search", () => {
  it("should include today's date in Korean time", () => {
    const messages = buildChatMessages({
      messages: [{ role: "user", content: "올해는?" }],
      now: new Date("2026-12-31T16:00:00Z"),
    });

    expect(messages[0].content).toContain("Today's date is 2027-01-01");
  });

  it("should only add search rules when web search is on", () => {
    const input = { messages: [{ role: "user" as const, content: "질문" }] };

    expect(buildChatMessages(input)[0].content).not.toContain("web_search");
    const rules = buildChatMessages({ ...input, webSearch: true })[0].content;
    expect(rules).toContain("web_search");
    expect(rules).toContain("not even translated or romanized");
    expect(rules).toContain("[1]");
  });
});

describe("buildQueryCheckMessages", () => {
  it("should include the document and the query", () => {
    const messages = buildQueryCheckMessages("블루펭귄 상표", {
      title: "회의",
      text: "코드명 블루펭귄-7",
    });

    expect(messages[0].content).toContain("ALLOW or BLOCK");
    expect(messages[1].content).toContain("코드명 블루펭귄-7");
    expect(messages[1].content).toContain("Search query: 블루펭귄 상표");
  });
});

describe("buildFinalAnswerMessages", () => {
  it("should replace the tool rules and add the results to the question", () => {
    const conversation = buildChatMessages({
      messages: [{ role: "user", content: "오늘 날씨는?" }],
      webSearch: true,
    });

    const messages = buildFinalAnswerMessages(conversation, ['[{"n":1}]']);

    expect(messages).toHaveLength(2);
    expect(messages[0].content).not.toContain("web_search");
    expect(messages[0].content).toContain("You cannot search again");
    expect(messages[0].content).toContain("[1]");
    expect(messages[1].content).toContain("오늘 날씨는?");
    expect(messages[1].content).toContain(
      '<web_results>\n[{"n":1}]\n</web_results>'
    );
    expect(conversation[1].content).toEqual("오늘 날씨는?");
  });
});

describe("document rules with web search", () => {
  const document = { title: "기사", text: "2026년 비중 48.2%" };
  const messages = [{ role: "user" as const, content: "2010년부터 비율은?" }];

  it("should look up public information the document lacks", () => {
    const withSearch = buildChatMessages({
      messages,
      document,
      webSearch: true,
    });
    const withoutSearch = buildChatMessages({ messages, document });

    expect(withSearch[0].content).toContain(
      "search the web for the missing public information"
    );
    expect(withSearch[0].content).toContain("offering to search the web");
    expect(withoutSearch[0].content).not.toContain("search the web");
  });

  it("should drop the search rules on the final call", () => {
    const conversation = buildChatMessages({
      messages,
      document,
      webSearch: true,
    });

    const final = buildFinalAnswerMessages(conversation, ["[]"]);

    expect(final[0].content).not.toContain("search the web");
    expect(final[0].content).toContain(
      "say that the document does not cover it"
    );
    expect(final[0].content).toContain("2026년 비중 48.2%");
  });
});
