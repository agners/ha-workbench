/** Interactive terminal, attached to a shell on the server. */

import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import xtermStyles from "@xterm/xterm/css/xterm.css?inline";
import { LitElement, css, html, unsafeCSS } from "lit";
import { customElement, query } from "lit/decorators.js";
import { wsUrl } from "../api";
import { settings } from "../settings";
import { workspace } from "../workspace";

// ANSI colors readable on the respective background
const LIGHT: ITheme = {
  black: "#141414",
  red: "#c62828",
  green: "#2e7d32",
  yellow: "#a36a00",
  blue: "#1565c0",
  magenta: "#8e24aa",
  cyan: "#00838f",
  white: "#9e9e9e",
  brightBlack: "#616161",
  brightRed: "#e53935",
  brightGreen: "#43a047",
  brightYellow: "#c79100",
  brightBlue: "#1e88e5",
  brightMagenta: "#ab47bc",
  brightCyan: "#00acc1",
  brightWhite: "#5e5e5e",
};

const DARK: ITheme = {
  black: "#3a3a3a",
  red: "#ef5350",
  green: "#66bb6a",
  yellow: "#ffca28",
  blue: "#42a5f5",
  magenta: "#ba68c8",
  cyan: "#4dd0e1",
  white: "#e1e1e1",
  brightBlack: "#8a8a8a",
  brightRed: "#ff8a80",
  brightGreen: "#a5d6a7",
  brightYellow: "#ffe082",
  brightBlue: "#90caf9",
  brightMagenta: "#e1bee7",
  brightCyan: "#80deea",
  brightWhite: "#ffffff",
};

const encoder = new TextEncoder();

@customElement("hc-terminal")
export class HcTerminal extends LitElement {
  @query(".terminal") private container!: HTMLElement;

  private terminal: Terminal | null = null;
  private fit = new FitAddon();
  private socket: WebSocket | null = null;
  private exited = false;
  private resizeObserver = new ResizeObserver(() => this.resize());
  private themeObserver = new MutationObserver(() => this.applyOptions());
  private unsubscribe?: () => void;

  static styles = [
    unsafeCSS(xtermStyles),
    css`
      :host {
        display: block;
        height: 100%;
        min-height: 0;
        padding: 4px 0 4px 12px;
        box-sizing: border-box;
        background: var(--code-editor-background-color);
      }
      :host([hidden]) {
        display: none;
      }
      .terminal {
        height: 100%;
      }
      /* The stylesheet of xterm paints this black below the last row */
      .xterm .xterm-viewport {
        background-color: transparent !important;
      }
    `,
  ];

  render() {
    return html`<div class="terminal"></div>`;
  }

  firstUpdated() {
    const terminal = new Terminal({
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      macOptionIsMeta: true,
    });
    this.terminal = terminal;
    terminal.loadAddon(this.fit);
    this.applyOptions();
    terminal.open(this.container);
    terminal.onData((data) => this.input(data));
    terminal.onBinary((data) => this.input(data, true));
    terminal.onResize(({ cols, rows }) => this.send(JSON.stringify({ type: "resize", cols, rows })));
    this.resizeObserver.observe(this);
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "style"],
    });
    this.unsubscribe = settings.subscribe(() => this.applyOptions());
    this.resize();
    this.connect();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.resizeObserver.disconnect();
    this.themeObserver.disconnect();
    this.unsubscribe?.();
    this.socket?.close();
    this.socket = null;
    this.terminal?.dispose();
    this.terminal = null;
  }

  focusInput() {
    this.resize();
    this.terminal?.focus();
  }

  private applyOptions() {
    const terminal = this.terminal;
    if (!terminal) return;
    const style = getComputedStyle(this);
    const value = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    const dark = document.documentElement.dataset.theme === "dark";
    const foreground = value("--primary-text-color", dark ? "#e1e1e1" : "#141414");
    terminal.options.theme = {
      ...(dark ? DARK : LIGHT),
      background: value("--code-editor-background-color", dark ? "#1c1c1c" : "#ffffff"),
      foreground,
      cursor: foreground,
      cursorAccent: value("--code-editor-background-color", dark ? "#1c1c1c" : "#ffffff"),
      selectionBackground: dark ? "rgba(0, 154, 199, 0.4)" : "rgba(0, 154, 199, 0.25)",
    };
    terminal.options.fontFamily = value("--ha-font-family-code", "monospace");
    terminal.options.fontSize = Math.max(10, settings.value.fontSize - 1);
    this.resize();
  }

  private resize() {
    // Fitting a hidden terminal would shrink it to nothing
    if (!this.terminal || this.hidden || !this.offsetWidth || !this.offsetHeight) return;
    this.fit.fit();
  }

  private connect() {
    const terminal = this.terminal;
    if (!terminal) return;
    this.exited = false;
    const socket = new WebSocket(
      wsUrl("terminal", { path: workspace.root, cols: terminal.cols, rows: terminal.rows }),
    );
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") {
        terminal.write(new Uint8Array(event.data as ArrayBuffer));
        return;
      }
      const message = JSON.parse(event.data);
      if (message.type === "exit") {
        const reason = message.error ?? `Process exited with code ${message.code}`;
        this.finish(reason);
      }
    });
    socket.addEventListener("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.finish("Connection closed");
    });
  }

  private finish(reason: string) {
    if (this.exited) return;
    this.exited = true;
    this.terminal?.write(`\r\n\x1b[2m[${reason}. Press Enter to start a new session.]\x1b[0m\r\n`);
  }

  private input(data: string, binary = false) {
    if (this.exited) {
      if (data === "\r") {
        this.socket?.close();
        this.terminal?.reset();
        this.connect();
      }
      return;
    }
    const bytes = binary ? Uint8Array.from(data, (char) => char.charCodeAt(0)) : encoder.encode(data);
    this.send(bytes);
  }

  private send(data: string | Uint8Array<ArrayBuffer>) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(data);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "hc-terminal": HcTerminal;
  }
}
