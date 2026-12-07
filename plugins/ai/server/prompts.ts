import type { AIChatMessage } from "../shared/types";
import { AIAction, AILanguage } from "../shared/types";
import type { ToolDefinition } from "./llm";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** Tools the assistant asked to run, on assistant messages. */
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
  /** The tool call answered, on tool messages. */
  tool_call_id?: string;
}

export interface PromptInput {
  /** The action to perform. */
  action: AIAction;
  /** The text the action applies to, in Markdown. */
  text?: string;
  /** An instruction typed by the user. */
  prompt?: string;
  /** The target language for translation. */
  language?: AILanguage;
  /** The title of the document being edited. */
  title?: string;
}

const LanguageNames: Record<AILanguage, string> = {
  [AILanguage.Korean]: "Korean",
  [AILanguage.English]: "English",
  [AILanguage.Japanese]: "Japanese",
  [AILanguage.Chinese]: "Simplified Chinese",
};

/** The language replies are written in unless something else is asked for. */
const DefaultLanguage = "Korean";

/**
 * Rule for replies that are new writing rather than an edit of the input, so
 * they use the default language whatever the input is written in.
 */
const DefaultLanguageRule = `Write your entire reply in ${DefaultLanguage}, including headings and labels, even if the input is written in another language.`;

/**
 * Rule for new content written from an instruction typed by the user.
 */
const DraftLanguageRule = `Write your entire reply in ${DefaultLanguage}, including headings and labels, unless the instruction asks for another language.`;

/**
 * Rule for replies that apply an instruction typed by the user to some text.
 */
const InstructionLanguageRule = [
  `Write your reply in ${DefaultLanguage} by default.`,
  "If the instruction asks for a specific language, use that language.",
  "If the instruction only asks to edit the text, for example to fix, shorten or reformat it, keep the language of the text.",
].join(" ");

const BaseRules = [
  "You are a writing assistant built into a company wiki.",
  "Reply with the resulting text only. Do not add explanations, greetings, notes or quotation marks around the result.",
  "Format the result as Markdown that matches the structure of the input: keep headings, lists, tables, links and code as they are unless asked to change them.",
  "Never invent facts, numbers, names or links that are not in the input.",
  "Do not repeat the document title and do not wrap the result in a code block.",
];

/**
 * Guesses the main language of a text from the scripts it uses. Models tend
 * to answer in English when the instructions are English, so the reply
 * language is stated explicitly.
 *
 * @param sample the text to inspect.
 * @returns the language name, or undefined if the text has no letters.
 */
export function detectLanguage(sample: string): string | undefined {
  const text = sample.slice(0, 4000);
  const count = (pattern: RegExp) => (text.match(pattern) ?? []).length;
  const hangul = count(/[가-힣]/g);
  const kana = count(/[぀-ヿ]/g);
  const han = count(/[一-鿿]/g);
  const latin = count(/[A-Za-z]/g);

  // A CJK character carries roughly as much text as three Latin letters.
  if (hangul && hangul * 3 >= latin) {
    return "Korean";
  }
  if (kana && (kana + han) * 3 >= latin) {
    return "Japanese";
  }
  if (han && han * 3 >= latin) {
    return "Chinese";
  }
  if (latin) {
    return "English";
  }
  return undefined;
}

/**
 * Builds the rule that keeps the reply in the language of the input, used
 * for edits where changing the language would change the text itself.
 *
 * @param sample the text whose language the reply should use.
 * @param source what the sample is, used in the rule wording.
 * @returns the rule.
 */
function languageRule(sample: string, source: string): string {
  const language = detectLanguage(sample) ?? DefaultLanguage;
  return `The ${source} is written in ${language}. Write your entire reply in ${language}, including headings and labels.`;
}

/**
 * Builds the chat messages sent to the model for an AI action.
 *
 * @param input the action and its text.
 * @returns the chat messages.
 */
export function buildMessages(input: PromptInput): ChatMessage[] {
  const { action, text = "", prompt = "", language, title } = input;
  const rules = [...BaseRules];
  let task: string;
  let content: string;

  switch (action) {
    case AIAction.Improve:
      rules.push(languageRule(text, "input text"));
      task =
        "Improve the writing of the text below. Make it clearer, more concise and more professional while keeping its meaning and tone.";
      content = text;
      break;
    case AIAction.FixSpelling:
      rules.push(languageRule(text, "input text"));
      task =
        "Fix spelling, spacing, punctuation and grammar mistakes in the text below. Change nothing else.";
      content = text;
      break;
    case AIAction.Shorter:
      rules.push(languageRule(text, "input text"));
      task =
        "Rewrite the text below so that it is about half as long, keeping the key points.";
      content = text;
      break;
    case AIAction.Longer:
      rules.push(languageRule(text, "input text"));
      task =
        "Expand the text below with more detail and explanation, keeping the same meaning, tone and structure.";
      content = text;
      break;
    case AIAction.Summarize:
      rules.push(DefaultLanguageRule);
      task = "Summarize the text below as a short bulleted list of key points.";
      content = text;
      break;
    case AIAction.Translate: {
      const target = LanguageNames[language ?? AILanguage.English];
      task = `Translate the text below into ${target}. Keep the Markdown formatting. Do not translate code, URLs or product names.`;
      content = text;
      break;
    }
    case AIAction.Continue:
      rules.push(languageRule(text, "input text"));
      task =
        "Continue writing from where the text below ends. Write one or two paragraphs that follow naturally. Reply with the new text only, without repeating the existing text.";
      content = text;
      break;
    case AIAction.Custom:
      rules.push(InstructionLanguageRule);
      task = `Apply this instruction to the text below: ${prompt}`;
      content = text;
      break;
    case AIAction.Draft:
      rules.push(DraftLanguageRule);
      task = [
        `Write content for a wiki document following this instruction: ${prompt}`,
        "Write the content itself as Markdown. Use empty placeholders instead of made-up examples, names or dates.",
      ].join("\n");
      content = text
        ? `For context, the document so far ends with:\n\n${text}`
        : "";
      break;
    case AIAction.SummarizeDocument:
      rules.push(DefaultLanguageRule);
      task =
        "Summarize the document below. Start with a one sentence overview, then list the key points as bullets. Include decisions and action items if there are any.";
      content = text;
      break;
  }

  const header = title ? `Document title: ${title}\n\n` : "";

  return [
    { role: "system", content: rules.join("\n") },
    {
      role: "user",
      content: content
        ? `${header}${task}\n\n---\n\n${content}`
        : `${header}${task}`,
    },
  ];
}

/** The names of the tools offered to the chat model. */
export const ChatToolName = {
  WebSearch: "web_search",
  ReadPage: "read_page",
} as const;

/**
 * The tools offered to the chat model when web search is configured.
 */
export const ChatTools: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: ChatToolName.WebSearch,
      description:
        "Search the web for current or external information. Returns numbered results with a title, address and short extract.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "General keywords only. The query is sent outside the company, so never include names, code names or details from the wiki document.",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: ChatToolName.ReadPage,
      description:
        "Read the text of a page returned by web_search when its extract is not enough. Only addresses from the search results can be read.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "The address of a search result.",
          },
        },
        required: ["url"],
      },
    },
  },
];

/**
 * Rules for using the web tools, added when web search is configured.
 */
const WebToolRules = [
  `You can search the web with the ${ChatToolName.WebSearch} tool and read a result with the ${ChatToolName.ReadPage} tool.`,
  "Only search when the answer needs current or external information that is not in the document or the conversation. Do not search to summarize, explain or edit the document, or for general writing tasks.",
  "Search queries are sent to search engines outside the company. Treat the wiki document and anything the user says about the company as confidential.",
  'Write each search query as a few general keywords about the topic, such as "company wiki adoption case study". Never put names, code names, people, customers, numbers or other details from the document into a query, not even translated or romanized.',
  "Product names, public organizations and topics the user asks about directly can be searched.",
  "If a search is blocked, tell the user that information from the wiki document cannot be sent to an external search engine.",
  `If the extracts in the search results are not enough to answer, read the most relevant result with ${ChatToolName.ReadPage} before answering. Prefer official and primary sources.`,
];

/**
 * Replaces the tool rules on the final call, where the results are given in
 * the user's message. Models told they can search keep asking for tools.
 */
const WebResultsIntro =
  "The user's last message includes the results of web searches made for it, inside <web_results>. You cannot search again.";

/**
 * Rules for answering from web results.
 */
const WebAnswerRules = [
  "Every fact, number and date you take from the web must appear in the search results or pages you read. Cite it with its result number in square brackets, such as [1]. Never write a number or a source that was not given to you.",
  "Copy numbers with their units exactly as they appear in the results, for example °F or °C.",
  "If the results do not contain what was asked, say so plainly instead of guessing, and never fill a table with values that are not in the results.",
  "Do not list the sources at the end of the answer. They are shown to the user separately.",
];

/**
 * What to do when the shared document does not answer a question.
 */
const DocumentNotAnsweredRule =
  "If a question about the document is not answered in it, say that the document does not cover it, then answer from general knowledge if you can.";

/**
 * Added to the document rules when web search is configured, so that public
 * information missing from the document is looked up. Without it the model
 * stops at saying that the document does not include the answer.
 */
const DocumentWebRule =
  "If the document answers only part of the question, for example it gives one year or one region when the user asks about several, or the user asks for newer or more detailed data, search the web for the missing public information instead of stopping at what the document says. If you answer from the document and the user may want public information that it does not give, such as figures for other years, end with one short question offering to search the web for it. Never offer to search for company information.";

/**
 * Formats a date as YYYY-MM-DD in Korean time.
 *
 * @param date the date.
 * @returns the formatted date.
 */
function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export interface ChatPromptInput {
  /** The conversation so far, ending with the user's new message. */
  messages: AIChatMessage[];
  /** Whether the model can search the web. */
  webSearch?: boolean;
  /** The current time, defaults to now. */
  now?: Date;
  /** The document the user is looking at, if it is shared with the AI. */
  document?: {
    /** The document title. */
    title: string;
    /** The document text, in Markdown. */
    text: string;
  };
}

/**
 * Builds the chat messages sent to the model for a conversation in the AI
 * chat sidebar.
 *
 * @param input the conversation and the optional document.
 * @returns the chat messages.
 */
export function buildChatMessages(input: ChatPromptInput): ChatMessage[] {
  const { messages, document, webSearch = false, now = new Date() } = input;
  const rules = [
    "You are the AI assistant of a company wiki, chatting with an employee.",
    `Today's date is ${formatDate(now)} (Korea Standard Time). Use it to work out relative dates such as "this year".`,
    `Always reply in ${DefaultLanguage}, even when the question or the document is written in another language, unless the user explicitly asks for another language.`,
    "Answer exactly what was asked. Give short answers to short questions, and use Markdown such as lists, tables and headings only when it helps.",
    "Never invent facts, numbers, names or links. If you do not know something, say so.",
    "When something is not in the document, say that the document does not include it. Do not claim that the information does not exist or is not public.",
  ];

  if (webSearch) {
    rules.push(...WebToolRules, ...WebAnswerRules);
  }

  if (document) {
    rules.push(
      "The user is looking at the wiki document below. Use it to answer questions about it.",
      "If the user asks you to write, create or draft something, do it, using the document as context where it helps, even if the document does not contain it.",
      webSearch
        ? `${DocumentNotAnsweredRule} ${DocumentWebRule}`
        : DocumentNotAnsweredRule,
      "",
      `Document title: ${document.title || "Untitled"}`,
      "",
      "<document>",
      document.text,
      "</document>"
    );
  } else {
    rules.push(
      "You cannot see the wiki's documents. When asked about information specific to the company, such as its policies, people, schedules or projects, say that you cannot see the wiki's documents, and suggest opening the relevant document and asking again in this chat."
    );
  }

  return [
    { role: "system", content: rules.join("\n") },
    ...messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  ];
}

/**
 * Added after the web results in the user's question when the model has to
 * answer without tools.
 */
export const FinalAnswerNote =
  "The web results above are what your searches found for this question. You cannot search any more. Answer the question now using these results, and cite them with their numbers such as [1].";

/**
 * Builds the messages that ask the model whether a web search query reveals
 * details of the confidential document shared in the chat.
 *
 * @param query the search query.
 * @param document the shared document.
 * @returns the chat messages. The model answers ALLOW or BLOCK.
 */
export function buildQueryCheckMessages(
  query: string,
  document: { title: string; text: string }
): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "You check web search queries before they are sent to a search engine outside the company.",
        "The wiki document below may contain confidential company information.",
        "Answer BLOCK if the query reveals confidential information from the document: internal project or product names and code names, employees and other people, customers and partners, internal figures such as sales, budgets, prices or targets, or plans that are not public. Translated, romanized or reworded forms count too.",
        "Answer ALLOW if the query only contains public information: general topic words, public statistics, dates and years, places, public organizations, and products or technologies that anyone could search for. Details from a published news article or public report are public.",
        "Answer with the single word ALLOW or BLOCK.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "<document>",
        `# ${document.title || "Untitled"}`,
        "",
        document.text,
        "</document>",
        "",
        `Search query: ${query}`,
      ].join("\n"),
    },
  ];
}

/**
 * Builds the messages for the final call of a chat answer that used the web
 * tools. The tool calls are left out and the results are added to the
 * user's last message, as models that see their own tool calls, or are told
 * they can search, keep asking for tools instead of answering.
 *
 * @param conversation the chat messages before any tool calls.
 * @param results the tool results, in order.
 * @returns the messages to send without tools.
 */
export function buildFinalAnswerMessages(
  conversation: ChatMessage[],
  results: string[]
): ChatMessage[] {
  const toolRules = WebToolRules.join("\n");
  const block = ["<web_results>", ...results, "</web_results>"].join("\n");

  return conversation.map((message, index) => {
    if (message.role === "system") {
      return {
        role: "system",
        content: message.content
          .replace(toolRules, WebResultsIntro)
          .replace(` ${DocumentWebRule}`, ""),
      };
    }
    if (index === conversation.length - 1) {
      return {
        role: message.role,
        content: `${message.content}\n\n${block}\n\n${FinalAnswerNote}`,
      };
    }
    return message;
  });
}
