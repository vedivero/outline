/**
 * Text shown in the AI chat sidebar. Company users work in Korean, so the
 * text is written here directly rather than through the translation files.
 */
export const ChatText = {
  /** Open AI chat */
  openChat: "AI 채팅 열기",
  /** Inserted into the document */
  inserted: "문서에 넣었습니다",
  /** Summarize this document */
  suggestSummarize: "이 문서를 요약해 줘",
  /** List the action items in this document */
  suggestActionItems: "이 문서에서 할 일만 뽑아 줘",
  /** How could this document be easier to read? */
  suggestReadability: "이 문서를 더 읽기 쉽게 하려면?",
  /** Write a meeting notes template */
  suggestMeetingNotes: "회의록 양식을 만들어 줘",
  /** Draft a work email */
  suggestEmail: "업무 메일 초안을 써 줘",
  /** Outline a report */
  suggestReport: "보고서 목차를 짜 줘",
  /** AI chat */
  title: "AI 채팅",
  /** New chat */
  newChat: "새 대화",
  /** How can I help? */
  emptyTitle: "무엇을 도와드릴까요?",
  /** Ask anything about this document, or anything else. */
  emptyWithDocument:
    "이 문서에 대해 무엇이든 물어보세요. 다른 질문도 괜찮습니다.",
  /** Ask a question or ask for a draft. Open a document to ask about it. */
  emptyWithoutDocument:
    "질문하거나 초안을 요청하세요. 문서를 열면 그 문서에 대해 물어볼 수 있습니다.",
  /** Click to stop sharing this document with AI */
  stopSharing: "누르면 이 문서를 AI에게 보여 주지 않습니다",
  /** Click to share this document with AI */
  startSharing: "누르면 이 문서를 AI에게 보여 줍니다",
  /** Not using this document */
  notUsingDocument: "현재 문서 사용 안 함",
  /** Ask AI anything… */
  placeholder: "AI에게 무엇이든 물어보세요…",
  /** Message */
  message: "메시지",
  /** Stop */
  stop: "중지",
  /** Send */
  send: "보내기",
  /** AI can make mistakes. Check important information. */
  disclaimer: "AI는 실수할 수 있습니다. 중요한 내용은 확인하세요.",
  /** Copied to clipboard */
  copied: "클립보드에 복사되었습니다",
  /** Too many AI requests. Please wait a moment and try again. */
  rateLimited: "AI 요청이 너무 많습니다. 잠시 후 다시 시도하세요.",
  /** The AI could not respond. Please try again. */
  failed: "AI가 응답하지 못했습니다. 다시 시도하세요.",
  /** Try again */
  tryAgain: "다시 시도",
  /** Thinking… */
  thinking: "생각하는 중…",
  /** Writing… */
  writing: "작성하는 중…",
  /** Stopped. */
  stopped: "중지했습니다.",
  /** Copy */
  copy: "복사",
  /** Insert into document */
  insert: "문서에 넣기",
  /** Shown after a web search query */
  searched: "검색",
  /** Shown after the title of a web page that was read */
  read: "읽음",
  /** Heading of the list of web pages used to answer */
  sources: "출처",
  /** Shown after a search query that was not sent */
  blocked: "검색 안 함 · 문서의 사내 정보 포함",
  /** Explains why a search query was not sent */
  blockedHint:
    "문서의 사내 정보가 외부 검색엔진으로 나가지 않도록 이 검색어는 보내지 않았습니다.",
};
