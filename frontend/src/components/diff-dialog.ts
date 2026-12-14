/** Side by side comparison of two versions of a file. */

import { MergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { detectLanguage } from "../editor/languages";
import { editorHighlighting, editorTheme } from "../editor/theme";
import { settings } from "../settings";
import { sharedStyles } from "../styles/shared";
import { mount } from "../ui";

export interface DiffOptions {
  title: string;
  original: string;
  modified: string;
  originalLabel: string;
  modifiedLabel: string;
  path: string;
}

@customElement("hc-diff-dialog")
export class HcDiffDialog extends LitElement {
  @property({ attribute: false }) options!: DiffOptions;
  private view?: MergeView;

  static styles = [
    sharedStyles,
    css`
      .labels {
        display: grid;
        grid-template-columns: 1fr 1fr;
        border-bottom: 1px solid var(--divider-color);
        font-size: 12px;
        font-weight: 500;
        color: var(--secondary-text-color);
      }
      .labels span {
        padding: 6px 16px;
      }
      .wrap {
        display: flex;
        flex-direction: column;
        height: 100%;
      }
      .merge {
        flex: 1;
        min-height: 0;
        overflow: auto;
      }
      .cm-mergeView,
      .cm-mergeViewEditors {
        min-height: 100%;
      }
      .cm-mergeViewEditor:first-child {
        border-right: 1px solid var(--divider-color);
      }
      .cm-editor {
        height: auto !important;
      }
      .cm-content {
        padding-bottom: 8px !important;
      }
      .cm-changedLine {
        background: rgba(var(--rgb-success-color), 0.12) !important;
      }
      .cm-merge-a .cm-changedLine,
      .cm-deletedChunk {
        background: rgba(var(--rgb-error-color), 0.12) !important;
      }
      .cm-changedText {
        background: rgba(var(--rgb-success-color), 0.3) !important;
      }
      .cm-merge-a .cm-changedText {
        background: rgba(var(--rgb-error-color), 0.3) !important;
      }
      .cm-collapsedLines::before,
      .cm-collapsedLines::after {
        content: "" !important;
      }
      .cm-collapsedLines {
        background: var(--primary-background-color) !important;
        color: var(--secondary-text-color) !important;
        padding: 4px 16px !important;
      }
      .identical {
        padding: 8px 16px;
        color: var(--secondary-text-color);
        border-bottom: 1px solid var(--divider-color);
      }
    `,
  ];

  render() {
    const { options } = this;
    return html`
      <hc-dialog heading="Compare ${options.title}" size="full" flush>
        <div class="wrap" style="--editor-font-size: ${settings.value.fontSize}px">
          <div class="labels">
            <span>${options.originalLabel}</span><span>${options.modifiedLabel}</span>
          </div>
          ${options.original === options.modified
            ? html`<div class="identical">The two versions are identical.</div>`
            : ""}
          <div class="merge"></div>
        </div>
      </hc-dialog>
    `;
  }

  async firstUpdated() {
    const { options } = this;
    const language = await detectLanguage(options.path, options.modified)
      .load()
      .catch(() => null);
    const extensions = [
      lineNumbers(),
      editorTheme,
      editorHighlighting,
      language ?? [],
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorState.tabSize.of(settings.value.tabSize),
    ];
    this.view = new MergeView({
      a: { doc: options.original, extensions },
      b: { doc: options.modified, extensions },
      parent: this.renderRoot.querySelector<HTMLElement>(".merge")!,
      root: this.renderRoot as ShadowRoot,
      collapseUnchanged: { margin: 3, minSize: 6 },
      gutter: true,
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.view?.destroy();
  }
}

export function openDiff(options: DiffOptions): void {
  const dialog = document.createElement("hc-diff-dialog") as HcDiffDialog;
  dialog.options = options;
  mount(dialog);
}
