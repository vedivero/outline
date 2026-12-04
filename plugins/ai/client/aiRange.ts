import type { EditorState } from "prosemirror-state";
import { PluginKey } from "prosemirror-state";
import type { TextRange } from "./insertMarkdown";

/**
 * Key of the editor plugin that tracks the range the AI panel works on.
 */
export const aiRangeKey = new PluginKey<TextRange | null>("ai-assist");

/**
 * Returns the range the AI panel is working on, mapped through any edits made
 * since it opened.
 *
 * @param state the editor state.
 * @returns the range, or undefined if no session is open.
 */
export function getAIRange(state: EditorState): TextRange | undefined {
  return aiRangeKey.getState(state) ?? undefined;
}
