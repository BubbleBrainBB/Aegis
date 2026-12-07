import { syntaxTree } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

/**
 * A hint on the empty line the caret is on, and on an empty page: what can be
 * typed there. It is drawn by CSS from the line's attribute, so it is never
 * part of the text.
 */
export function pagePlaceholder(text: string): Extension {
  const mark = Decoration.line({ class: 'aegis-page-hint', attributes: { 'data-page-hint': text } });
  const build = (view: EditorView): DecorationSet => {
    const { state } = view;
    const selection = state.selection.main;
    const line = state.doc.lineAt(selection.head);
    // An empty line of code is code: nothing is suggested there.
    let inCode = false;
    for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(line.from, 1); node && !inCode; node = node.parent) {
      inCode = node.name === 'FencedCode' || node.name === 'CodeBlock';
    }
    const here = selection.empty && line.length === 0 && !inCode && (view.hasFocus || state.doc.length === 0);
    return here ? Decoration.set([mark.range(line.from)]) : Decoration.none;
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.focusChanged) this.decorations = build(update.view);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}
