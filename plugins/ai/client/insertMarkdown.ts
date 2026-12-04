import { Slice } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import { closeHistory } from "@shared/editor/lib/closeHistory";
import normalizePastedMarkdown from "@shared/editor/lib/markdown/normalize";
import type { Editor } from "~/editor";

export interface TextRange {
  from: number;
  to: number;
}

/** How generated Markdown is placed in the document. */
export type InsertMode = "replace" | "below" | "top";

/**
 * Parses Markdown and inserts it into the editor as one undoable change.
 *
 * @param editor the editor.
 * @param markdown the Markdown to insert.
 * @param range the target range in the current document.
 * @param mode "replace" replaces the range, "below" inserts after its block,
 * "top" inserts at the start of the document.
 * @returns whether anything was inserted.
 */
export function insertMarkdown(
  editor: Editor,
  markdown: string,
  range: TextRange,
  mode: InsertMode
): boolean {
  const { view, schema } = editor;
  const parsed = editor.pasteParser.parse(normalizePastedMarkdown(markdown));
  if (!parsed || !parsed.content.size) {
    return false;
  }

  const { doc } = view.state;
  const max = doc.content.size;
  const from = Math.min(Math.max(range.from, 0), max);
  const to = Math.min(Math.max(range.to, from), max);
  const tr = view.state.tr;

  if (mode === "top") {
    tr.insert(0, parsed.content);
    tr.setSelection(
      TextSelection.near(tr.doc.resolve(parsed.content.size), -1)
    );
  } else if (mode === "below") {
    const $to = doc.resolve(to);
    const pos = $to.depth > 0 ? $to.after(1) : to;
    tr.insert(pos, parsed.content);
    tr.setSelection(
      TextSelection.near(tr.doc.resolve(pos + parsed.content.size), -1)
    );
  } else {
    const $from = doc.resolve(from);

    // An empty top level paragraph, e.g. where "/" was typed, is replaced
    // entirely so that block content such as headings is not nested in it.
    if (
      from === to &&
      $from.depth === 1 &&
      $from.parent.type === schema.nodes.paragraph &&
      $from.parent.content.size === 0
    ) {
      const start = $from.before(1);
      tr.replaceWith(start, $from.after(1), parsed.content);
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(start + parsed.content.size), -1)
      );
    } else {
      tr.setSelection(TextSelection.between($from, doc.resolve(to)));
      const slice = parsed.slice(0);
      const single =
        slice.openStart === 0 &&
        slice.openEnd === 0 &&
        slice.content.childCount === 1
          ? slice.content.firstChild
          : null;

      if (single?.type === schema.nodes.paragraph) {
        tr.replaceSelection(new Slice(single.content, 0, 0));
      } else if (single) {
        tr.replaceSelectionWith(single, false);
      } else {
        tr.replaceSelection(slice);
      }
    }
  }

  closeHistory(view);
  view.dispatch(tr.scrollIntoView());
  closeHistory(view);
  view.focus();
  return true;
}
