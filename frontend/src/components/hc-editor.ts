/** The code editor: one CodeMirror view showing the document of the active tab. */

import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  toggleComment,
  undo,
} from "@codemirror/commands";
import {
  bracketMatching,
  foldAll,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxTree,
  unfoldAll,
} from "@codemirror/language";
import {
  forEachDiagnostic,
  forceLinting,
  lintGutter,
  lintKeymap,
  linter,
  setDiagnosticsEffect,
  type Diagnostic,
} from "@codemirror/lint";
import { gotoLine, highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import {
  Compartment,
  EditorSelection,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  Text,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightTrailingWhitespace,
  highlightWhitespace,
  keymap,
  lineNumbers,
  rectangularSelection,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import { NodeProp, type Tree } from "@lezer/common";
import { LitElement, css, html, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";
import { hassCompletion } from "../editor/completion";
import { detectLanguage, languageByName } from "../editor/languages";
import { jsonLintSource, yamlLintSource } from "../editor/lint";
import { editorHighlighting, editorTheme } from "../editor/theme";
import { settings, type Settings } from "../settings";
import { workspace, type EditorBridge, type Position, type Tab } from "../workspace";

const YAML_BOOL = /^(?:true|True|TRUE|false|False|FALSE|yes|Yes|YES|no|No|NO|on|On|ON|off|Off|OFF)$/;
const YAML_NULL = /^(?:~|null|Null|NULL)$/;
const YAML_NUMBER = /^[+-]?(?:0x[0-9a-fA-F]+|0o[0-7]+|(?:\d[\d_]*)?\.?\d+(?:[eE][+-]?\d+)?|\.(?:inf|Inf|INF))$/;
const scalarMarks = {
  bool: Decoration.mark({ class: "yaml-bool" }),
  null: Decoration.mark({ class: "yaml-null" }),
  number: Decoration.mark({ class: "yaml-number" }),
  string: Decoration.mark({ class: "yaml-string" }),
};

/**
 * The YAML grammar tags every plain scalar the same way. Color booleans,
 * numbers and strings differently, like the Home Assistant frontend does.
 */
function yamlScalars(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  const mark = (from: number, to: number) => {
    const text = doc.sliceString(from, to);
    builder.add(
      from,
      to,
      YAML_BOOL.test(text)
        ? scalarMarks.bool
        : YAML_NULL.test(text)
          ? scalarMarks.null
          : YAML_NUMBER.test(text)
            ? scalarMarks.number
            : scalarMarks.string,
    );
  };
  const visit = (tree: Tree, offset: number, from: number, to: number) => {
    tree.iterate({
      from: from - offset,
      to: to - offset,
      enter(node) {
        // With the Jinja wrapper the YAML tree is mounted inside the template
        // nodes, with positions relative to the node it is mounted on.
        const mounted = node.tree?.prop(NodeProp.mounted);
        if (mounted) {
          visit(mounted.tree, offset + node.from, from, to);
          return false;
        }
        if (node.name === "Literal" && node.node.parent?.name !== "Key") {
          mark(offset + node.from, offset + node.to);
        }
        return undefined;
      },
    });
  };
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) visit(tree, 0, from, to);
  return builder.finish();
}

const yamlScalarHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = yamlScalars(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = yamlScalars(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

interface Document {
  state: EditorState;
  saved: Text;
  language: string;
  scroll: number;
}

type KeymapLoader = () => Promise<Extension>;
const KEYMAPS: Record<string, KeymapLoader> = {
  default: async () => [],
  vim: async () => {
    const { vim, Vim } = await import("@replit/codemirror-vim");
    Vim.defineEx("write", "w", () => workspace.save());
    Vim.defineEx("quit", "q", () => workspace.active && workspace.closeTab(workspace.active));
    Vim.defineEx("wq", "wq", async () => {
      if (workspace.active && (await workspace.save())) workspace.closeTab(workspace.active);
    });
    return vim({ status: true });
  },
  emacs: async () => (await import("@replit/codemirror-emacs")).emacs(),
};

const refreshLintEffect = StateEffect.define<null>();

@customElement("hc-editor")
export class HcEditor extends LitElement implements EditorBridge {
  @property({ attribute: false }) tab: Tab | null = null;

  private view!: EditorView;
  private documents = new Map<string, Document>();
  private shown: string | null = null;
  private unsubscribe?: () => void;

  // Shared by all documents and reconfigured when settings change
  private options = new Compartment();
  private keys = new Compartment();
  // Different per document
  private language = new Compartment();
  private lint = new Compartment();
  private readOnly = new Compartment();
  private keymapExtension: Extension = [];
  // The completion engine identifies a source by identity, so this has to be
  // the same object on every lookup.
  private yamlData = [
    {
      autocomplete: hassCompletion(() => ({
        hass: workspace.hass,
        secrets: workspace.secrets,
        files: workspace.yamlFiles,
      })),
    },
    // The Jinja wrapper only declares "{", restore the usual pairs
    { closeBrackets: { brackets: ["(", "[", "{", "'", '"'] } },
  ];

  static styles = css`
    :host {
      display: block;
      height: 100%;
      min-height: 0;
      overflow: hidden;
      background: var(--code-editor-background-color);
    }
    .cm-editor {
      height: 100%;
    }
  `;

  render() {
    return html``;
  }

  // The editor lives in the shadow root next to Lit's (empty) template
  firstUpdated() {
    this.view = new EditorView({
      parent: this.renderRoot as ShadowRoot,
      root: this.renderRoot as ShadowRoot,
      state: EditorState.create({ extensions: this.extensions("", null) }),
    });
    this.applyFontSize();
    this.unsubscribe = settings.subscribe(() => this.reconfigure());
    this.loadKeymap();
    workspace.editor = this;
    this.show();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubscribe?.();
    if (workspace.editor === this) workspace.editor = null;
    this.view?.destroy();
  }

  protected updated(changed: PropertyValues) {
    if (changed.has("tab") && this.view) this.show();
  }

  // --- Configuration ---------------------------------------------------------

  private optionExtensions(value: Settings): Extension {
    return [
      value.lineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
      value.foldGutter ? foldGutter() : [],
      value.highlightActiveLine ? highlightActiveLine() : [],
      value.highlightSelectionMatches ? highlightSelectionMatches() : [],
      value.closeBrackets ? closeBrackets() : [],
      value.wordWrap ? EditorView.lineWrapping : [],
      value.showInvisibles ? [highlightWhitespace(), highlightTrailingWhitespace()] : [],
      value.indentGuides
        ? indentationMarkers({
            thickness: 1,
            colors: {
              light: "rgba(0,0,0,0.08)",
              dark: "rgba(255,255,255,0.08)",
              activeLight: "rgba(0,0,0,0.2)",
              activeDark: "rgba(255,255,255,0.2)",
            },
          })
        : [],
      EditorState.tabSize.of(value.tabSize),
      indentUnit.of(value.useTabs ? "\t" : " ".repeat(value.tabSize)),
      value.autocomplete
        ? autocompletion({ activateOnTyping: true, maxRenderedOptions: 60 })
        : autocompletion({ activateOnTyping: false, override: [] }),
    ];
  }

  private extensions(path: string, tab: Tab | null): Extension {
    return [
      // A modal keymap has to see keys before everything else
      this.keys.of(this.keymapExtension),
      this.options.of(this.optionExtensions(settings.value)),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      rectangularSelection(),
      crosshairCursor(),
      search({ top: true }),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...lintKeymap,
        indentWithTab,
      ]),
      editorTheme,
      editorHighlighting,
      this.language.of([]),
      this.lint.of([]),
      this.readOnly.of(EditorState.readOnly.of(tab ? !tab.writable : true)),
      EditorView.updateListener.of((update) => this.onUpdate(path, update)),
      EditorView.contentAttributes.of({ "aria-label": "File content", spellcheck: "false" }),
    ];
  }

  private languageExtensions(name: string, support: Extension | null): Extension {
    const extras: Extension[] = [];
    if (name === "YAML") {
      extras.push(yamlScalarHighlighter, EditorState.languageData.of(() => this.yamlData));
    }
    return [support ?? [], extras];
  }

  private lintExtensions(name: string): Extension {
    if (!settings.value.lint) return [];
    const source = name === "YAML" ? yamlLintSource : name === "JSON" ? jsonLintSource : null;
    if (!source) return [];
    return [
      linter((view) => [...source(view.state.doc), ...this.configDiagnostics(view.state)], {
        delay: 400,
        needsRefresh: (update) =>
          update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refreshLintEffect))),
      }),
      lintGutter(),
    ];
  }

  /** Findings of Home Assistant's check for the shown file, as saved. */
  private configDiagnostics(state: EditorState): Diagnostic[] {
    const path = this.shown;
    const saved = path ? this.documents.get(path)?.saved : null;
    // Line numbers refer to the saved file and move once it is edited
    if (!path || !saved || !state.doc.eq(saved)) return [];
    return workspace.configCheck.problems
      .filter((problem) => problem.path === path && problem.line)
      .map((problem) => {
        const line = state.doc.line(Math.min(problem.line!, state.doc.lines));
        const indent = /^\s*/.exec(line.text)![0].length;
        return {
          from: line.from + Math.min(indent, line.length),
          to: line.to,
          severity: problem.severity,
          message: problem.message,
          source: "Home Assistant",
        };
      });
  }

  refreshLint() {
    // The linter only runs again by itself when the document changes
    this.view.dispatch({ effects: refreshLintEffect.of(null) });
    forceLinting(this.view);
  }

  private applyFontSize() {
    this.style.setProperty("--editor-font-size", `${settings.value.fontSize}px`);
  }

  /** Apply an effect to every document, shown or not. */
  private dispatchAll(effects: (document: Document | null) => TransactionSpec) {
    for (const [path, document] of this.documents) {
      if (path === this.shown) continue;
      document.state = document.state.update(effects(document)).state;
    }
    this.view.dispatch(effects(this.shown ? (this.documents.get(this.shown) ?? null) : null));
  }

  private reconfigure() {
    this.applyFontSize();
    this.dispatchAll((document) => ({
      effects: [
        this.options.reconfigure(this.optionExtensions(settings.value)),
        this.lint.reconfigure(document ? this.lintExtensions(document.language) : []),
      ],
    }));
    this.loadKeymap();
  }

  private loadedKeymap = "default";

  private async loadKeymap() {
    const wanted = settings.value.keymap;
    if (wanted === this.loadedKeymap) return;
    this.loadedKeymap = wanted;
    try {
      this.keymapExtension = await KEYMAPS[wanted]();
    } catch {
      this.keymapExtension = [];
    }
    if (settings.value.keymap !== wanted) return;
    this.dispatchAll(() => ({ effects: this.keys.reconfigure(this.keymapExtension) }));
  }

  // --- Documents -------------------------------------------------------------

  private create(tab: Tab): Document {
    const document: Document = {
      state: EditorState.create({ doc: tab.saved, extensions: this.extensions(tab.path, tab) }),
      saved: Text.of(tab.saved.split("\n")),
      language: "",
      scroll: 0,
    };
    this.documents.set(tab.path, document);
    this.setLanguage(tab);
    return document;
  }

  /** Detect or apply the language of a tab; loads the grammar on demand. */
  async setLanguage(tab: Tab) {
    const document = this.documents.get(tab.path);
    if (!document) return;
    const info = tab.language ? languageByName(tab.language) : detectLanguage(tab.path, tab.saved);
    document.language = info.name;
    if (this.shown === tab.path) {
      workspace.language = info.name;
      workspace.changed();
    }
    let support: Extension | null = null;
    try {
      support = await info.load();
    } catch {
      support = null;
    }
    // The tab may have been closed or switched to another language meanwhile
    const path = [...this.documents].find(([, value]) => value === document)?.[0];
    if (!path || document.language !== info.name) return;
    const spec = {
      effects: [
        this.language.reconfigure(this.languageExtensions(info.name, support)),
        this.lint.reconfigure(this.lintExtensions(info.name)),
      ],
    };
    if (this.shown === path) this.view.dispatch(spec);
    else document.state = document.state.update(spec).state;
  }

  private show() {
    const tab = this.tab?.kind === "text" ? this.tab : null;
    if (this.shown && this.shown !== tab?.path) {
      const previous = this.documents.get(this.shown);
      if (previous) {
        previous.state = this.view.state;
        previous.scroll = this.view.scrollDOM.scrollTop;
      }
    }
    if (!tab) {
      this.shown = null;
      return;
    }
    if (this.shown !== tab.path) {
      const document = this.documents.get(tab.path) ?? this.create(tab);
      this.shown = tab.path;
      this.view.setState(document.state);
      workspace.language = document.language;
      requestAnimationFrame(() => {
        if (this.shown !== tab.path) return;
        this.view.scrollDOM.scrollTop = document.scroll;
        const position = workspace.takePendingGoto(tab.path);
        if (position) this.goto(position);
        this.view.focus();
      });
      this.reportCursor(this.view.state);
      this.reportProblems(this.view.state);
    } else {
      const position = workspace.takePendingGoto(tab.path);
      if (position) this.goto(position);
    }
  }

  private current(path: string): EditorState | null {
    if (path === this.shown) return this.view.state;
    return this.documents.get(path)?.state ?? null;
  }

  private onUpdate(path: string, update: ViewUpdate) {
    // setState replaces the listener's document; ignore events of others
    if (path !== this.shown) return;
    const document = this.documents.get(path);
    if (!document) return;
    if (update.docChanged) {
      workspace.setDirty(path, !update.state.doc.eq(document.saved));
    }
    if (update.docChanged || update.selectionSet) this.reportCursor(update.state);
    if (update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setDiagnosticsEffect)))) {
      this.reportProblems(update.state);
    }
  }

  private reportCursor(state: EditorState) {
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    const selected = state.selection.ranges.reduce((sum, range) => sum + (range.to - range.from), 0);
    workspace.cursor = { line: line.number, column: head - line.from + 1, selected };
    workspace.changed();
  }

  private reportProblems(state: EditorState) {
    const problems: typeof workspace.problems = [];
    forEachDiagnostic(state, (diagnostic, from, to) => {
      const line = state.doc.lineAt(Math.min(from, state.doc.length));
      problems.push({
        from,
        to,
        line: line.number,
        column: from - line.from + 1,
        severity: diagnostic.severity,
        message: diagnostic.message,
        source: diagnostic.source,
      });
    });
    problems.sort((a, b) => a.from - b.from);
    workspace.problems = problems;
    workspace.changed();
  }

  // --- EditorBridge ----------------------------------------------------------

  content(path: string): string | null {
    return this.current(path)?.doc.toString() ?? null;
  }

  prepareSave(path: string): void {
    const state = this.current(path);
    if (!state) return;
    const { trimTrailingWhitespace, insertFinalNewline } = settings.value;
    const changes: { from: number; to?: number; insert?: string }[] = [];
    if (trimTrailingWhitespace) {
      for (let number = 1; number <= state.doc.lines; number += 1) {
        const line = state.doc.line(number);
        const trimmed = line.text.replace(/[ \t]+$/, "");
        if (trimmed.length !== line.length) {
          changes.push({ from: line.from + trimmed.length, to: line.to });
        }
      }
    }
    if (insertFinalNewline && state.doc.length > 0 && state.doc.line(state.doc.lines).length > 0) {
      changes.push({ from: state.doc.length, insert: "\n" });
    }
    if (!changes.length) return;
    if (path === this.shown) this.view.dispatch({ changes });
    else this.documents.get(path)!.state = state.update({ changes }).state;
  }

  markSaved(path: string, content: string): void {
    const document = this.documents.get(path);
    if (document) document.saved = Text.of(content.split("\n"));
  }

  replaceContent(path: string, content: string): void {
    const document = this.documents.get(path);
    const state = this.current(path);
    if (!document || !state) return;
    document.saved = Text.of(content.split("\n"));
    const spec = {
      changes: { from: 0, to: state.doc.length, insert: content },
      selection: { anchor: Math.min(state.selection.main.head, content.length) },
    };
    if (path === this.shown) this.view.dispatch(spec);
    else document.state = state.update(spec).state;
  }

  rename(from: string, to: string): void {
    const document = this.documents.get(from);
    if (!document) return;
    if (this.shown === from) document.state = this.view.state;
    this.documents.delete(from);
    // The update listener is bound to the path, so rebuild the state
    const tab = workspace.tabs.find((item) => item.path === from);
    const rebuilt: Document = {
      ...document,
      state: EditorState.create({
        doc: document.state.doc,
        selection: document.state.selection,
        extensions: this.extensions(to, tab ?? null),
      }),
      language: "",
    };
    this.documents.set(to, rebuilt);
    if (this.shown === from) {
      this.shown = to;
      this.view.setState(rebuilt.state);
    }
    if (tab) queueMicrotask(() => this.setLanguage(tab));
  }

  drop(path: string): void {
    this.documents.delete(path);
    if (this.shown === path) this.shown = null;
  }

  insert(text: string): void {
    if (!this.shown) return;
    const state = this.view.state;
    const range = state.selection.main;
    const line = state.doc.lineAt(range.from);
    const before = line.text.slice(0, range.from - line.from);
    let insert = text;
    if (text.includes("\n")) {
      // Keep the block aligned with the column it is inserted at
      const indent = /^\s*$/.test(before) ? before : " ".repeat(before.length);
      insert = text.split("\n").join(`\n${indent}`);
    }
    this.view.dispatch({
      changes: { from: range.from, to: range.to, insert },
      selection: EditorSelection.range(range.from, range.from + insert.length),
      scrollIntoView: true,
      userEvent: "input.paste",
    });
    this.view.focus();
  }

  goto({ line, column = 1, length = 0 }: Position): void {
    if (!this.shown) return;
    const doc = this.view.state.doc;
    const target = doc.line(Math.max(1, Math.min(line, doc.lines)));
    const anchor = Math.min(target.from + column - 1, target.to);
    this.view.dispatch({
      selection: EditorSelection.range(anchor, Math.min(anchor + length, target.to)),
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
    this.view.focus();
  }

  selection(): string {
    if (!this.shown) return "";
    const range = this.view.state.selection.main;
    return this.view.state.sliceDoc(range.from, range.to);
  }

  focus(): void {
    this.view?.focus();
  }

  run(command: string): void {
    if (!this.shown) return;
    const commands: Record<string, (view: EditorView) => boolean> = {
      undo,
      redo,
      find: openSearchPanel,
      gotoLine,
      toggleComment,
      foldAll,
      unfoldAll,
    };
    commands[command]?.(this.view);
    if (command !== "find" && command !== "gotoLine") this.view.focus();
  }

  /** Update whether a document can be edited, e.g. after its first save. */
  setWritable(path: string, writable: boolean): void {
    const spec = { effects: this.readOnly.reconfigure(EditorState.readOnly.of(!writable)) };
    if (path === this.shown) this.view.dispatch(spec);
    else {
      const document = this.documents.get(path);
      if (document) document.state = document.state.update(spec).state;
    }
  }
}
