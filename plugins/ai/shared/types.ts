/**
 * The writing actions that the AI assistant can perform.
 */
export enum AIAction {
  /** Rewrite the selected text so that it reads better. */
  Improve = "improve",
  /** Correct spelling and grammar in the selected text. */
  FixSpelling = "fixSpelling",
  /** Make the selected text shorter. */
  Shorter = "shorter",
  /** Make the selected text longer. */
  Longer = "longer",
  /** Summarize the selected text. */
  Summarize = "summarize",
  /** Translate the selected text into another language. */
  Translate = "translate",
  /** Continue writing from the text before the cursor. */
  Continue = "continue",
  /** Apply a custom instruction to the selected text. */
  Custom = "custom",
  /** Write new content from an instruction. */
  Draft = "draft",
  /** Summarize the whole document, read on the server. */
  SummarizeDocument = "summarizeDocument",
}

/**
 * The languages that text can be translated into.
 */
export enum AILanguage {
  Korean = "ko",
  English = "en",
  Japanese = "ja",
  Chinese = "zh",
}

/**
 * Actions that require an instruction from the user.
 */
export const AIActionsWithPrompt: AIAction[] = [
  AIAction.Custom,
  AIAction.Draft,
];

/**
 * Actions that change the document and so require permission to edit it.
 */
export const AIEditActions: AIAction[] = Object.values(AIAction).filter(
  (action) => action !== AIAction.SummarizeDocument
);

/**
 * Limits on the size of AI requests.
 */
export const AIValidation = {
  /** The maximum length of text sent from the editor. */
  maxTextLength: 20000,
  /** The maximum length of an instruction typed by the user. */
  maxPromptLength: 2000,
};

/**
 * The path of the streaming generation endpoint.
 */
export const AIGeneratePath = "/api/ai.generate";

/**
 * The path of the streaming chat endpoint.
 */
export const AIChatPath = "/api/ai.chat";

/**
 * Limits on the size of AI chat requests.
 */
export const AIChatValidation = {
  /** The maximum number of messages sent with a request. */
  maxMessages: 40,
  /** The maximum length of a single message. */
  maxMessageLength: 20000,
};

/**
 * A message in an AI chat conversation.
 */
export interface AIChatMessage {
  /** Who wrote the message. */
  role: "user" | "assistant";
  /** The message text, in Markdown. */
  content: string;
}
