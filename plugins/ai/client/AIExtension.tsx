import { action, makeObservable, observable, runInAction } from "mobx";
import { Plugin, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import Extension from "@shared/editor/lib/Extension";
import type { SelectionToolbarMenuDescriptor } from "@shared/editor/types";
import getFormattingMenuItems from "~/editor/menus/formatting";
import env from "~/env";
import Logger from "~/utils/Logger";
import type { AILanguage } from "../shared/types";
import { AIActionsWithPrompt, AIAction } from "../shared/types";
import { AIPanel } from "./AIPanel";
import { aiRangeKey, getAIRange } from "./aiRange";
import { AIRequestError, streamAI } from "./api";
import type { InsertMode, TextRange } from "./insertMarkdown";
import { insertMarkdown } from "./insertMarkdown";
import { AIAssistCommand, aiToolbarMenuItem } from "./menuItems";

/** The characters of preceding text sent as context when writing at the cursor. */
const ContextLength = 4000;

/** How often streamed text is pushed to the UI, in milliseconds. */
const FlushInterval = 80;

/** The progress of an AI session. */
export type AISessionStatus =
  | "input"
  | "loading"
  | "streaming"
  | "done"
  | "error";

/**
 * One use of the AI panel, from opening it until it is closed.
 */
export interface AISession {
  /** The action being performed. */
  action: AIAction;
  /** The target language for translation. */
  language?: AILanguage;
  /** The instruction typed by the user, for actions that need one. */
  prompt: string;
  /** The Markdown sent to the model. */
  source: string;
  /** Whether the session works on a selection or at the cursor. */
  mode: "selection" | "cursor";
  /** The progress of the session. */
  status: AISessionStatus;
  /** Whether the model is reasoning before it answers. */
  thinking: boolean;
  /** The generated Markdown so far. */
  output: string;
  /** A message to show when the request failed. */
  error?: string;
}

interface AIAssistAttrs {
  action: AIAction;
  language?: AILanguage;
}

const pluginKey = aiRangeKey;

/**
 * Checks that command attributes describe an AI action.
 *
 * @param attrs the attributes passed to the command.
 * @returns whether the attributes are valid.
 */
function isAssistAttrs(attrs: unknown): attrs is AIAssistAttrs {
  return (
    !!attrs &&
    typeof attrs === "object" &&
    "action" in attrs &&
    Object.values(AIAction).some((value) => value === attrs.action)
  );
}

/**
 * Editor extension that adds the AI writing assistant: the toolbar menu, the
 * command used by the "/" menu and the floating result panel.
 */
export default class AIExtension extends Extension {
  @observable
  session: AISession | undefined = undefined;

  private abortController: AbortController | undefined;

  private pending = "";

  private flushTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: Partial<object> = {}) {
    super(options);
    makeObservable(this);
  }

  get name() {
    return "ai";
  }

  get focusAfterExecution() {
    return false;
  }

  get plugins() {
    return [
      new Plugin<TextRange | null>({
        key: pluginKey,
        state: {
          init: () => null,
          apply: (tr, value) => {
            const meta = tr.getMeta(pluginKey);
            if (meta !== undefined) {
              return meta;
            }
            if (!value || !tr.docChanged) {
              return value;
            }
            const from = tr.mapping.map(value.from, 1);
            return { from, to: Math.max(from, tr.mapping.map(value.to, -1)) };
          },
        },
        props: {
          decorations: (state) => {
            const range = pluginKey.getState(state);
            if (!range || range.from >= range.to) {
              return null;
            }
            return DecorationSet.create(state.doc, [
              Decoration.inline(range.from, range.to, {
                class: "ai-target",
                style: "background: rgba(130, 80, 223, 0.18);",
              }),
            ]);
          },
        },
      }),
    ];
  }

  commands() {
    return {
      [AIAssistCommand]: (attrs?: unknown) => () => {
        if (!isAssistAttrs(attrs)) {
          return false;
        }
        this.open(attrs);
        return true;
      },
    };
  }

  selectionToolbarMenus(): SelectionToolbarMenuDescriptor[] {
    return [
      {
        // Just above the default formatting toolbar, which it extends.
        priority: 1,
        matches: (ctx) =>
          this.isAvailable &&
          !ctx.readOnly &&
          !ctx.isEmpty &&
          !ctx.isInCode &&
          !ctx.isTableCell &&
          !ctx.isTemplate &&
          ctx.selectedNodeType === undefined,
        getItems: (ctx) => [
          ...getFormattingMenuItems(ctx),
          { name: "separator" },
          aiToolbarMenuItem(),
        ],
      },
    ];
  }

  /**
   * Whether AI can be used in this editor.
   *
   * @returns true if a model is configured and the editor shows a document.
   */
  get isAvailable(): boolean {
    return (
      !!env.AI_ENABLED && !!this.editor?.props.id && !this.editor.props.template
    );
  }

  /**
   * Opens the AI panel for the current selection or cursor position.
   *
   * @param attrs the action to perform.
   */
  @action
  open(attrs: AIAssistAttrs) {
    if (!this.isAvailable) {
      return;
    }
    this.cancel();

    const { view, serializer } = this.editor;
    const { state } = view;
    const { selection, doc } = state;
    const atCursor =
      selection.empty ||
      attrs.action === AIAction.Continue ||
      attrs.action === AIAction.Draft;
    const pos = selection.to;
    const range = atCursor ? { from: pos, to: pos } : selection;

    let source: string;
    if (atCursor) {
      const before = serializer.serialize(doc.cut(0, pos));
      source = before.slice(-ContextLength);
    } else {
      source = serializer.serialize(
        doc.type.create(null, selection.content().content)
      );
    }

    // Collapse the selection so the formatting toolbar gives way to the panel,
    // the target stays highlighted by a decoration instead.
    const tr = state.tr
      .setMeta(pluginKey, { from: range.from, to: range.to })
      .setMeta("addToHistory", false);
    if (!selection.empty) {
      tr.setSelection(TextSelection.create(tr.doc, pos));
    }
    view.dispatch(tr);

    this.session = {
      action: attrs.action,
      language: attrs.language,
      prompt: "",
      source,
      mode: atCursor ? "cursor" : "selection",
      status: "input",
      thinking: false,
      output: "",
    };

    if (!AIActionsWithPrompt.includes(attrs.action)) {
      this.generate();
    }
  }

  /**
   * Sends the current session to the model and streams the response.
   *
   * @param prompt an instruction typed by the user, for actions that need one.
   */
  @action
  generate(prompt?: string) {
    const session = this.session;
    const documentId = this.editor.props.id;
    if (!session || !documentId) {
      return;
    }

    this.abortController?.abort();
    const abortController = new AbortController();
    this.abortController = abortController;
    this.pending = "";

    if (prompt !== undefined) {
      session.prompt = prompt;
    }
    session.status = "loading";
    session.thinking = false;
    session.output = "";
    session.error = undefined;

    streamAI(
      {
        documentId,
        action: session.action,
        text: session.source || undefined,
        prompt: session.prompt || undefined,
        language: session.language,
      },
      {
        onText: (text) => {
          this.pending += text;
          this.flushTimer ??= setTimeout(this.flush, FlushInterval);
        },
        onThinking: () => {
          runInAction(() => {
            session.thinking = true;
          });
        },
      },
      abortController.signal
    )
      .then(() => {
        this.flush();
        runInAction(() => {
          if (this.session === session) {
            session.status = "done";
          }
        });
      })
      .catch((err: unknown) => {
        if (abortController.signal.aborted) {
          return;
        }
        Logger.error(
          "AI request failed",
          err instanceof Error ? err : new Error(String(err))
        );
        this.flush();
        runInAction(() => {
          session.status = "error";
          session.error =
            err instanceof AIRequestError && err.status === 429
              ? "rateLimited"
              : "failed";
        });
      });
  }

  /**
   * Stops a response that is still being generated.
   */
  @action
  stop() {
    this.abortController?.abort();
    this.abortController = undefined;
    this.flush();
    if (this.session && this.session.status !== "input") {
      this.session.status = "done";
    }
  }

  /**
   * Places the generated text in the document and closes the panel.
   *
   * @param mode whether to replace the target or insert below it.
   */
  apply = (mode: InsertMode) => {
    const session = this.session;
    const range = getAIRange(this.editor.view.state);
    if (!session?.output.trim() || !range) {
      return;
    }
    this.cancel();
    this.clearRange();
    insertMarkdown(this.editor, session.output, range, mode);
    runInAction(() => {
      this.session = undefined;
    });
  };

  /**
   * Closes the panel without changing the document.
   */
  close = () => {
    this.cancel();
    this.clearRange();
    runInAction(() => {
      this.session = undefined;
    });
    this.editor.view.focus();
  };

  widget = () => (this.session ? <AIPanel extension={this} /> : undefined);

  private cancel() {
    this.abortController?.abort();
    this.abortController = undefined;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    this.pending = "";
  }

  private clearRange() {
    const { view } = this.editor;
    if (getAIRange(view.state)) {
      view.dispatch(
        view.state.tr.setMeta(pluginKey, null).setMeta("addToHistory", false)
      );
    }
  }

  private flush = () => {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (!this.pending) {
      return;
    }
    const text = this.pending;
    this.pending = "";
    runInAction(() => {
      if (this.session) {
        this.session.output += text;
        this.session.status = "streaming";
      }
    });
  };
}
