/** Small UI building blocks: icon, dialog, menu, toast, confirm and prompt. */

import { LitElement, css, html, nothing, render, svg, type TemplateResult } from "lit";
import { customElement, property, query } from "lit/decorators.js";
import { mdiCheck, mdiChevronRight, mdiClose } from "@mdi/js";
import { sharedStyles } from "./styles/shared";

@customElement("hc-icon")
export class HcIcon extends LitElement {
  @property() path = "";

  static styles = css`
    :host {
      display: inline-flex;
      width: var(--icon-size, 24px);
      height: var(--icon-size, 24px);
      flex: none;
      fill: currentColor;
      vertical-align: middle;
    }
    svg {
      width: 100%;
      height: 100%;
    }
  `;

  render() {
    return svg`<svg viewBox="0 0 24 24" aria-hidden="true"><path d=${this.path}></path></svg>`;
  }
}

export type DialogSize = "small" | "medium" | "large" | "full";

@customElement("hc-dialog")
export class HcDialog extends LitElement {
  @property() heading = "";
  @property() size: DialogSize = "small";
  @property({ type: Boolean }) flush = false;
  @query("dialog") private dialog!: HTMLDialogElement;

  static styles = [
    sharedStyles,
    css`
      dialog {
        padding: 0;
        border: none;
        border-radius: var(--ha-border-radius-3xl);
        background: var(--card-background-color);
        color: var(--primary-text-color);
        box-shadow: var(--dialog-shadow);
        width: min(calc(100vw - 32px), var(--width));
        max-height: calc(100vh - 32px);
        overflow: hidden;
      }
      dialog:focus {
        outline: none;
      }
      dialog[open] {
        display: flex;
        flex-direction: column;
        animation: pop 150ms ease-out;
      }
      dialog::backdrop {
        background: rgba(0, 0, 0, 0.32);
      }
      dialog.small {
        --width: 480px;
      }
      dialog.medium {
        --width: 640px;
      }
      dialog.large {
        --width: 960px;
      }
      dialog.full {
        --width: 1400px;
        height: calc(100vh - 32px);
      }
      header {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 16px 12px 8px 24px;
        min-height: 64px;
      }
      h2 {
        flex: 1;
        margin: 0;
        font-size: 22px;
        line-height: 28px;
        font-weight: 400;
      }
      .content {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding: 8px 24px 16px;
      }
      :host([flush]) .content {
        padding: 0;
      }
      footer {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        padding: 8px 16px 16px;
      }
      footer:not(.has-actions) {
        display: none;
      }
      @keyframes pop {
        from {
          opacity: 0;
          transform: scale(0.96);
        }
      }
      @media (max-width: 600px) {
        dialog.large,
        dialog.full,
        dialog.medium {
          width: 100vw;
          max-width: 100vw;
          height: 100vh;
          max-height: 100vh;
          border-radius: 0;
        }
      }
    `,
  ];

  render() {
    return html`
      <dialog class=${this.size} tabindex="-1" @close=${this.onClose} @click=${this.onBackdrop}>
        <header>
          <h2 class="ellipsis">${this.heading}</h2>
          <slot name="header"></slot>
          <button class="icon-button" title="Close" @click=${() => this.close()}>
            <hc-icon .path=${mdiClose}></hc-icon>
          </button>
        </header>
        <div class="content"><slot></slot></div>
        <footer><slot name="actions" @slotchange=${this.onActions}></slot></footer>
      </dialog>
    `;
  }

  firstUpdated() {
    this.dialog.showModal();
    // Without an element asking for focus the browser picks the close button
    if (!this.querySelector("[autofocus]")) this.dialog.focus();
  }

  close() {
    this.dialog.close();
  }

  private onActions(event: Event) {
    const slot = event.target as HTMLSlotElement;
    slot.parentElement!.classList.toggle("has-actions", slot.assignedNodes().length > 0);
  }

  private onBackdrop(event: MouseEvent) {
    if (event.target === this.dialog) this.close();
  }

  private onClose() {
    this.dispatchEvent(new CustomEvent("closed", { bubbles: true, composed: true }));
  }
}

/** Mount an element in the document until it fires "closed". */
export function mount<T extends HTMLElement>(element: T): T {
  element.addEventListener("closed", () => element.remove());
  document.body.append(element);
  return element;
}

interface ConfirmOptions {
  title: string;
  text?: string | TemplateResult;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
  alternative?: string;
}

/** Resolves to true (confirmed), "alternative" or false (dismissed). */
export function confirmDialog(options: ConfirmOptions): Promise<boolean | "alternative"> {
  return new Promise((resolve) => {
    const dialog = document.createElement("hc-dialog") as HcDialog;
    dialog.heading = options.title;
    let result: boolean | "alternative" = false;
    const finish = (value: boolean | "alternative") => {
      result = value;
      dialog.close();
    };
    render(
      html`
        <div style="white-space: pre-wrap; overflow-wrap: anywhere">${options.text ?? nothing}</div>
        ${options.alternative
          ? html`<button slot="actions" class="button" @click=${() => finish("alternative")}>
              ${options.alternative}
            </button>`
          : nothing}
        <button slot="actions" class="button" @click=${() => finish(false)}>
          ${options.cancelText ?? "Cancel"}
        </button>
        <button
          slot="actions"
          class="button filled ${options.destructive ? "danger" : ""}"
          autofocus
          @click=${() => finish(true)}
        >
          ${options.confirmText ?? "OK"}
        </button>
      `,
      dialog,
    );
    dialog.addEventListener("closed", () => resolve(result));
    mount(dialog);
  });
}

export function alertDialog(title: string, text: string | TemplateResult): Promise<void> {
  return new Promise((resolve) => {
    const dialog = document.createElement("hc-dialog") as HcDialog;
    dialog.heading = title;
    dialog.size = "medium";
    render(
      html`
        <div style="white-space: pre-wrap; overflow-wrap: anywhere">${text}</div>
        <button slot="actions" class="button" autofocus @click=${() => dialog.close()}>
          Close
        </button>
      `,
      dialog,
    );
    dialog.addEventListener("closed", () => resolve());
    mount(dialog);
  });
}

interface PromptOptions {
  title: string;
  label: string;
  value?: string;
  confirmText?: string;
  placeholder?: string;
  multiline?: boolean;
  /** Select only the name without extension */
  selectBaseName?: boolean;
  validate?: (value: string) => string | null;
}

export function promptDialog(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement("hc-dialog") as HcDialog;
    dialog.heading = options.title;
    let result: string | null = null;
    let error: string | null = null;
    const input = () => dialog.querySelector<HTMLInputElement | HTMLTextAreaElement>(".input")!;
    const submit = (event?: Event) => {
      event?.preventDefault();
      const value = input().value.trim();
      error = !value ? "A value is required" : (options.validate?.(value) ?? null);
      if (error) {
        update();
        return;
      }
      result = value;
      dialog.close();
    };
    const update = () =>
      render(
        html`
          <form @submit=${submit}>
            <label class="field">
              <span>${options.label}</span>
              ${options.multiline
                ? html`<textarea
                    class="input"
                    rows="4"
                    style="font-family: inherit; font-size: 14px"
                    placeholder=${options.placeholder ?? ""}
                    .value=${options.value ?? ""}
                    @keydown=${(event: KeyboardEvent) => {
                      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) submit();
                    }}
                  ></textarea>`
                : html`<input
                    class="input"
                    type="text"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder=${options.placeholder ?? ""}
                    .value=${options.value ?? ""}
                  />`}
            </label>
            <div style="min-height: 20px; margin-top: 4px; font-size: 12px; color: var(--error-color)">
              ${error ?? ""}
            </div>
          </form>
          <button slot="actions" class="button" @click=${() => dialog.close()}>Cancel</button>
          <button slot="actions" class="button filled" @click=${() => submit()}>
            ${options.confirmText ?? "OK"}
          </button>
        `,
        dialog,
      );
    update();
    dialog.addEventListener("closed", () => resolve(result));
    mount(dialog);
    requestAnimationFrame(() => {
      const element = input();
      element.focus();
      const value = element.value;
      const dot = value.lastIndexOf(".");
      element.setSelectionRange(
        options.selectBaseName ? value.lastIndexOf("/") + 1 : 0,
        options.selectBaseName && dot > 0 ? dot : value.length,
      );
    });
  });
}

export interface MenuItem {
  label?: string;
  icon?: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  divider?: boolean;
  heading?: string;
  href?: string;
  submenu?: boolean;
  action?: () => void;
}

@customElement("hc-menu")
export class HcMenu extends LitElement {
  @property({ attribute: false }) items: MenuItem[] = [];
  @property({ attribute: false }) position = { x: 0, y: 0, alignRight: false };

  static styles = [
    sharedStyles,
    css`
      :host {
        position: fixed;
        inset: 0;
        z-index: 1000;
      }
      .menu {
        position: absolute;
        min-width: 200px;
        max-width: min(360px, calc(100vw - 16px));
        max-height: calc(100vh - 16px);
        overflow-y: auto;
        padding: 8px 0;
        border-radius: var(--ha-border-radius-lg);
        background: var(--card-background-color);
        box-shadow: var(--menu-shadow);
        visibility: hidden;
      }
      .item {
        display: flex;
        align-items: center;
        gap: 12px;
        width: 100%;
        min-height: 40px;
        padding: 0 16px;
        border: none;
        background: none;
        text-align: left;
        text-decoration: none;
        color: var(--primary-text-color);
        font-size: 14px;
        cursor: pointer;
        --icon-size: 20px;
      }
      .item hc-icon {
        color: var(--secondary-text-color);
      }
      .item:hover,
      .item:focus-visible {
        background: rgba(var(--rgb-primary-text-color), 0.08);
        outline: none;
      }
      .item:disabled {
        color: var(--disabled-text-color);
        pointer-events: none;
      }
      .item:disabled hc-icon {
        color: var(--disabled-text-color);
      }
      .item.danger,
      .item.danger hc-icon {
        color: var(--error-color);
      }
      .label {
        flex: 1;
      }
      .shortcut {
        color: var(--secondary-text-color);
        font-size: 12px;
      }
      hr {
        margin: 8px 0;
        border: none;
        border-top: 1px solid var(--divider-color);
      }
      .heading {
        padding: 8px 16px 4px;
        font-size: 12px;
        font-weight: 500;
        color: var(--secondary-text-color);
      }
    `,
  ];

  render() {
    return html`
      <div class="menu" role="menu" @keydown=${this.onKey}>
        ${this.items.map((item) => {
          if (item.divider) return html`<hr />`;
          if (item.heading) return html`<div class="heading">${item.heading}</div>`;
          const content = html`
            ${item.checked !== undefined
              ? html`<hc-icon .path=${item.checked ? mdiCheck : ""}></hc-icon>`
              : item.icon
                ? html`<hc-icon .path=${item.icon}></hc-icon>`
                : nothing}
            <span class="label ellipsis">${item.label}</span>
            ${item.shortcut ? html`<span class="shortcut">${item.shortcut}</span>` : nothing}
            ${item.submenu ? html`<hc-icon .path=${mdiChevronRight}></hc-icon>` : nothing}
          `;
          return item.href
            ? html`<a
                class="item"
                role="menuitem"
                href=${item.href}
                target="_blank"
                rel="noreferrer noopener"
                @click=${() => this.close()}
                >${content}</a
              >`
            : html`<button
                class="item ${item.danger ? "danger" : ""}"
                role="menuitem"
                ?disabled=${item.disabled}
                @click=${() => this.select(item)}
              >
                ${content}
              </button>`;
        })}
      </div>
    `;
  }

  firstUpdated() {
    const menu = this.renderRoot.querySelector<HTMLElement>(".menu")!;
    const rect = menu.getBoundingClientRect();
    let { x, y } = this.position;
    if (this.position.alignRight) x -= rect.width;
    x = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
    y = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.style.visibility = "visible";
    menu.querySelector<HTMLElement>(".item:not(:disabled)")?.focus();
    this.addEventListener("pointerdown", (event) => {
      if (event.composedPath()[0] === this) this.close();
    });
    this.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      if (event.composedPath()[0] === this) this.close();
    });
  }

  private select(item: MenuItem) {
    this.close();
    item.action?.();
  }

  private onKey(event: KeyboardEvent) {
    const items = [...this.renderRoot.querySelectorAll<HTMLElement>(".item:not(:disabled)")];
    const index = items.indexOf(this.shadowRoot!.activeElement as HTMLElement);
    if (event.key === "Escape") this.close();
    else if (event.key === "ArrowDown") items[(index + 1) % items.length]?.focus();
    else if (event.key === "ArrowUp") items[(index - 1 + items.length) % items.length]?.focus();
    else return;
    event.preventDefault();
  }

  close() {
    this.remove();
  }
}

/** Show a menu below an element or at the position of a mouse event. */
export function showMenu(anchor: HTMLElement | MouseEvent, items: MenuItem[]): void {
  document.querySelector("hc-menu")?.remove();
  const menu = document.createElement("hc-menu") as HcMenu;
  menu.items = items.filter(Boolean);
  if (anchor instanceof MouseEvent) {
    anchor.preventDefault();
    menu.position = { x: anchor.clientX, y: anchor.clientY, alignRight: false };
  } else {
    const rect = anchor.getBoundingClientRect();
    const alignRight = rect.left > window.innerWidth / 2;
    menu.position = { x: alignRight ? rect.right : rect.left, y: rect.bottom + 4, alignRight };
  }
  document.body.append(menu);
}

interface ToastOptions {
  action?: { label: string; run: () => void };
  duration?: number;
  error?: boolean;
}

let toastElement: HTMLElement | null = null;
let toastTimer = 0;

export function toast(message: string, options: ToastOptions = {}): void {
  toastElement?.remove();
  window.clearTimeout(toastTimer);
  const element = document.createElement("div");
  element.className = "hc-toast";
  element.setAttribute("role", "status");
  const dismiss = () => {
    element.remove();
    if (toastElement === element) toastElement = null;
  };
  render(
    html`
      <span>${message}</span>
      ${options.action
        ? html`<button
            class="button small"
            @click=${() => {
              dismiss();
              options.action!.run();
            }}
          >
            ${options.action.label}
          </button>`
        : nothing}
    `,
    element,
  );
  if (options.error) element.classList.add("error");
  // Dialogs render in the top layer; show the toast above an open one
  (document.querySelector("hc-dialog:last-of-type")?.shadowRoot?.querySelector("dialog") ??
    document.body
  ).append(element);
  toastElement = element;
  toastTimer = window.setTimeout(dismiss, options.duration ?? (options.error ? 8000 : 4000));
}

export function toastError(error: unknown, prefix = ""): void {
  const message = error instanceof Error ? error.message : String(error);
  toast(prefix ? `${prefix}: ${message}` : message, { error: true });
}

const globalSheet = new CSSStyleSheet();
globalSheet.replaceSync(`
  .hc-toast {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    z-index: 2000;
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: min(640px, calc(100vw - 32px));
    min-height: 48px;
    padding: 8px 16px;
    border-radius: var(--ha-border-radius-sm);
    background: #323232;
    color: #f5f5f5;
    font-size: 14px;
    box-shadow: var(--menu-shadow);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .hc-toast.error { border-left: 4px solid var(--error-color); }
  .hc-toast .button { color: #4fc3f7; }
`);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sharedStyles.styleSheet!, globalSheet];
