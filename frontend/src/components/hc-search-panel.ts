/** Search in the content of all files. */

import { mdiChevronDown, mdiChevronRight, mdiFormatLetterCase, mdiRegex } from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { api, type SearchResult } from "../api";
import { sharedStyles } from "../styles/shared";
import { debounce } from "../util";
import { workspace } from "../workspace";

@customElement("hc-search-panel")
export class HcSearchPanel extends LitElement {
  @state() private query = "";
  @state() private glob = "";
  @state() private regex = false;
  @state() private caseSensitive = false;
  @state() private results: SearchResult[] | null = null;
  @state() private truncated = false;
  @state() private loading = false;
  @state() private error = "";
  @state() private collapsed = new Set<string>();
  private sequence = 0;

  static styles = [
    sharedStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
      }
      header {
        display: flex;
        align-items: center;
        height: 48px;
        padding: 0 16px;
        font-size: 16px;
        font-weight: 500;
        flex: none;
      }
      form {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 0 12px 12px;
      }
      .query {
        position: relative;
      }
      .query input {
        padding-right: 68px;
      }
      .toggles {
        position: absolute;
        top: 6px;
        right: 4px;
        display: flex;
      }
      .toggles .icon-button.on {
        background: rgba(var(--rgb-primary-color), 0.16);
        color: var(--primary-color);
      }
      .summary {
        padding: 4px 16px 8px;
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .results {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding-bottom: 24px;
      }
      .file {
        display: flex;
        align-items: center;
        gap: 4px;
        height: 32px;
        padding: 0 12px 0 8px;
        font-weight: 500;
        cursor: pointer;
        --icon-size: 18px;
      }
      .file:hover,
      .match:hover {
        background: rgba(var(--rgb-primary-text-color), 0.04);
      }
      .count {
        margin-left: auto;
      }
      .match {
        display: flex;
        gap: 8px;
        padding: 3px 12px 3px 30px;
        cursor: pointer;
        font-family: var(--ha-font-family-code);
        font-size: 12px;
        line-height: 18px;
        white-space: pre;
        overflow: hidden;
      }
      .line {
        flex: none;
        min-width: 28px;
        text-align: right;
        color: var(--secondary-text-color);
      }
      mark {
        background: rgba(var(--rgb-accent-color), 0.4);
        color: inherit;
        border-radius: 2px;
      }
    `,
  ];

  focusInput() {
    const input = this.renderRoot.querySelector<HTMLInputElement>("input");
    input?.focus();
    input?.select();
  }

  /** Start a search from elsewhere, e.g. with the editor selection. */
  search(query: string) {
    this.query = query;
    this.run();
  }

  render() {
    const total = this.results?.reduce((sum, result) => sum + result.matches.length, 0) ?? 0;
    return html`
      <header>Search</header>
      <form @submit=${(event: Event) => (event.preventDefault(), this.run())}>
        <div class="query">
          <input
            type="search"
            placeholder="Text to find"
            aria-label="Text to find"
            autocomplete="off"
            spellcheck="false"
            .value=${this.query}
            @input=${(event: InputEvent) => {
              this.query = (event.target as HTMLInputElement).value;
              this.schedule();
            }}
            @keydown=${(event: KeyboardEvent) => event.key === "Enter" && this.run()}
          />
          <div class="toggles">
            <button
              type="button"
              class="icon-button small ${this.caseSensitive ? "on" : ""}"
              title="Match case"
              @click=${() => ((this.caseSensitive = !this.caseSensitive), this.run())}
            >
              <hc-icon .path=${mdiFormatLetterCase}></hc-icon>
            </button>
            <button
              type="button"
              class="icon-button small ${this.regex ? "on" : ""}"
              title="Regular expression"
              @click=${() => ((this.regex = !this.regex), this.run())}
            >
              <hc-icon .path=${mdiRegex}></hc-icon>
            </button>
          </div>
        </div>
        <input
          type="text"
          placeholder="Only in files named, e.g. *.yaml"
          aria-label="Only in files named"
          autocomplete="off"
          spellcheck="false"
          .value=${this.glob}
          @input=${(event: InputEvent) => {
            this.glob = (event.target as HTMLInputElement).value;
            this.schedule();
          }}
          @keydown=${(event: KeyboardEvent) => event.key === "Enter" && this.run()}
        />
      </form>
      ${this.error ? html`<div class="summary" style="color: var(--error-color)">${this.error}</div>` : nothing}
      ${this.loading
        ? html`<div class="summary">Searching…</div>`
        : this.results
          ? html`<div class="summary">
              ${total === 0
                ? "No results"
                : `${total} result${total === 1 ? "" : "s"} in ${this.results.length} file${this.results.length === 1 ? "" : "s"}`}
              ${this.truncated ? " (more matches not shown)" : ""}
            </div>`
          : nothing}
      <div class="results">
        ${this.results?.map((result) => {
          const collapsed = this.collapsed.has(result.path);
          return html`
            <div class="file" title=${result.path} @click=${() => this.toggle(result.path)}>
              <hc-icon .path=${collapsed ? mdiChevronRight : mdiChevronDown}></hc-icon>
              <span class="ellipsis">${result.relative}</span>
              <span class="chip count">${result.matches.length}</span>
            </div>
            ${collapsed
              ? nothing
              : result.matches.map(
                  (match) => html`
                    <div
                      class="match"
                      @click=${() =>
                        workspace.openFile(result.path, {
                          line: match.line,
                          column: match.column,
                          length: match.length,
                        })}
                    >
                      <span class="line">${match.line}</span>
                      <span class="ellipsis"
                        >${match.text.slice(0, match.offset).trimStart()}<mark
                          >${match.text.slice(match.offset, match.offset + match.length)}</mark
                        >${match.text.slice(match.offset + match.length)}</span
                      >
                    </div>
                  `,
                )}
          `;
        })}
      </div>
    `;
  }

  private toggle(path: string) {
    const next = new Set(this.collapsed);
    if (!next.delete(path)) next.add(path);
    this.collapsed = next;
  }

  private schedule = debounce(() => this.run(), 350);

  private async run() {
    const query = this.query;
    this.error = "";
    if (!query) {
      this.results = null;
      return;
    }
    const sequence = ++this.sequence;
    this.loading = true;
    try {
      const data = await api.search({
        path: workspace.root,
        q: query,
        regex: this.regex,
        case: this.caseSensitive,
        glob: this.glob,
      });
      if (sequence !== this.sequence) return;
      this.results = data.results;
      this.truncated = data.truncated;
      this.collapsed = new Set();
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.results = null;
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (sequence === this.sequence) this.loading = false;
    }
  }
}
