/** Quick open (files by name) and command palette. */

import { LitElement, css, html, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { api } from "../api";
import { settings } from "../settings";
import { commands, formatShortcut } from "../commands";
import { sharedStyles } from "../styles/shared";
import { basename, dirname, fuzzyScore, join, relativeTo } from "../util";
import { workspace } from "../workspace";

interface Item {
  label: string;
  detail?: string;
  run: () => void;
}

let fileCache: { base: string; files: string[] } | null = null;

@customElement("hc-quick-open")
export class HcQuickOpen extends LitElement {
  @property() initial = "";
  @state() private value = "";
  @state() private index = 0;
  @state() private files: string[] = fileCache?.files ?? [];
  @query("input") private input!: HTMLInputElement;

  static styles = [
    sharedStyles,
    css`
      :host {
        position: fixed;
        inset: 0;
        z-index: 900;
        display: flex;
        justify-content: center;
        align-items: flex-start;
        padding: 64px 16px 16px;
        background: rgba(0, 0, 0, 0.2);
      }
      .box {
        width: min(640px, 100%);
        max-height: min(480px, 100%);
        display: flex;
        flex-direction: column;
        border-radius: var(--ha-border-radius-xl);
        background: var(--card-background-color);
        box-shadow: var(--dialog-shadow);
        overflow: hidden;
      }
      input[type="text"] {
        min-height: 52px;
        padding: 8px 20px;
        font-size: 16px;
        background: none;
        border-bottom: 1px solid var(--divider-color);
        border-radius: 0;
      }
      input[type="text"]:focus {
        border-bottom: 1px solid var(--divider-color);
        padding-bottom: 8px;
      }
      .list {
        overflow: auto;
        padding: 4px 0;
      }
      .item {
        display: flex;
        align-items: baseline;
        gap: 12px;
        padding: 6px 20px;
        cursor: pointer;
      }
      .item.selected {
        background: rgba(var(--rgb-primary-color), 0.14);
      }
      .detail {
        flex: 1;
        font-size: 12px;
        color: var(--secondary-text-color);
        text-align: right;
      }
      .item .label {
        flex: none;
        max-width: 70%;
      }
    `,
  ];

  connectedCallback() {
    super.connectedCallback();
    this.value = this.initial;
    const base = workspace.config?.basepath ?? "";
    if (fileCache?.base !== base) this.files = [];
    api
      .find(base)
      .then((result) => {
        fileCache = { base, files: result.files };
        this.files = result.files;
      })
      .catch(() => undefined);
  }

  firstUpdated() {
    this.input.focus();
    this.input.setSelectionRange(this.value.length, this.value.length);
  }

  private items(): Item[] {
    const value = this.value;
    const base = workspace.config?.basepath ?? "";
    if (value.startsWith(">")) {
      const filter = value.slice(1).trim();
      return commands()
        .map((command) => ({ command, score: fuzzyScore(filter, command.label) }))
        .filter((item) => item.score !== null)
        .sort((a, b) => (filter ? b.score! - a.score! : 0))
        .map(({ command }) => ({
          label: command.label,
          detail: command.shortcut ? formatShortcut(command.shortcut) : undefined,
          run: command.run,
        }));
    }
    if (value.startsWith(":")) {
      const line = Number(value.slice(1));
      return line > 0
        ? [{ label: `Go to line ${line}`, run: () => workspace.editor?.goto({ line }) }]
        : [];
    }
    const toItem = (relative: string): Item => ({
      label: basename(relative),
      detail: dirname(relative) === "/" ? "" : relative.includes("/") ? dirname(relative) : "",
      run: () => workspace.openFile(join(base, relative)),
    });
    const files = settings.value.showHidden
      ? this.files
      : this.files.filter((file) => !file.split("/").some((part) => part.startsWith(".")));
    if (!value.trim()) {
      const recent = workspace.recent
        .map((path) => relativeTo(base, path))
        .filter((path) => !path.startsWith("/"));
      const rest = files.filter((file) => !recent.includes(file));
      return [...recent, ...rest].slice(0, 50).map(toItem);
    }
    return files
      .map((file) => ({ file, score: fuzzyScore(value.trim(), file) }))
      .filter((item) => item.score !== null)
      .sort((a, b) => b.score! - a.score!)
      .slice(0, 50)
      .map((item) => toItem(item.file));
  }

  render() {
    const items = this.items();
    const index = Math.min(this.index, Math.max(0, items.length - 1));
    return html`
      <div class="box" @click=${(event: Event) => event.stopPropagation()}>
        <input
          type="text"
          placeholder="Search files by name  ( > commands,  : line )"
          autocomplete="off"
          spellcheck="false"
          .value=${this.value}
          @input=${(event: InputEvent) => {
            this.value = (event.target as HTMLInputElement).value;
            this.index = 0;
          }}
          @keydown=${(event: KeyboardEvent) => this.onKey(event, items, index)}
        />
        <div class="list">
          ${items.length === 0
            ? html`<div class="empty">Nothing found</div>`
            : items.map(
                (item, position) => html`
                  <div
                    class="item ${position === index ? "selected" : ""}"
                    @click=${() => this.choose(item)}
                    @mousemove=${() => (this.index = position)}
                  >
                    <span class="label ellipsis">${item.label}</span>
                    ${item.detail ? html`<span class="detail ellipsis">${item.detail}</span>` : nothing}
                  </div>
                `,
              )}
        </div>
      </div>
    `;
  }

  updated() {
    this.renderRoot.querySelector(".item.selected")?.scrollIntoView({ block: "nearest" });
    if (!this.onOutside) {
      this.onOutside = () => this.close();
      this.addEventListener("click", this.onOutside);
    }
  }

  private onOutside?: () => void;

  private onKey(event: KeyboardEvent, items: Item[], index: number) {
    if (event.key === "ArrowDown") this.index = (index + 1) % Math.max(1, items.length);
    else if (event.key === "ArrowUp") this.index = (index - 1 + items.length) % Math.max(1, items.length);
    else if (event.key === "Enter") {
      if (items[index]) this.choose(items[index]);
    } else if (event.key === "Escape") this.close();
    else return;
    event.preventDefault();
  }

  private choose(item: Item) {
    this.close();
    item.run();
  }

  private close() {
    this.remove();
    workspace.editor?.focus();
  }
}

export function openQuickOpen(initial = ""): void {
  document.querySelector("hc-quick-open")?.remove();
  const element = document.createElement("hc-quick-open") as HcQuickOpen;
  element.initial = initial;
  document.body.append(element);
}
