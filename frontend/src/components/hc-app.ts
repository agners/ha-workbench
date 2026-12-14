/** Application shell: toolbar, navigation rail, panels and status bar. */

import {
  mdiAlertCircleOutline,
  mdiBookOpenVariant,
  mdiCheckCircleOutline,
  mdiCogOutline,
  mdiConsole,
  mdiContentSave,
  mdiContentSaveAll,
  mdiDotsVertical,
  mdiFileFindOutline,
  mdiFileMultipleOutline,
  mdiFilePlusOutline,
  mdiInformationOutline,
  mdiLogout,
  mdiMagnify,
  mdiMenu,
  mdiOpenInNew,
  mdiShieldLockOutline,
  mdiSourceBranch,
  mdiStickerEmoji,
  mdiUpload,
} from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { ApiError, api } from "../api";
import { haLogo } from "../icons";
import { formatShortcut, isMac } from "../commands";
import { LANGUAGE_CHOICES } from "../editor/languages";
import { settings } from "../settings";
import { sharedStyles } from "../styles/shared";
import { showMenu, toast, toastError, type MenuItem } from "../ui";
import { extension, formatSize } from "../util";
import { WorkspaceController, workspace, type SidebarView } from "../workspace";
import { openDialog } from "./dialogs";
import type { HcEditor } from "./hc-editor";
import { openQuickOpen } from "./hc-quick-open";
import type { HcSearchPanel } from "./hc-search-panel";
import "./hc-bottom-panel";
import "./hc-editor";
import "./hc-file-tree";
import "./hc-git-panel";
import "./hc-hass-panel";
import "./hc-search-panel";
import "./hc-tab-bar";

type Phase = "loading" | "login" | "ready" | "error";

@customElement("hc-app")
export class HcApp extends LitElement {
  @state() private phase: Phase = "loading";
  @state() private error = "";
  @state() private loginError = "";
  @state() private loginBusy = false;
  @state() private narrow = window.innerWidth < 800;

  constructor() {
    super();
    new WorkspaceController(this);
    settings.subscribe(() => this.requestUpdate());
  }

  static styles = [
    sharedStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        height: 100vh;
        height: 100dvh;
        color: var(--primary-text-color);
        background: var(--primary-background-color);
      }
      .toolbar {
        display: flex;
        align-items: center;
        gap: 4px;
        height: var(--header-height);
        padding: 0 8px 0 4px;
        flex: none;
        background: var(--app-header-background-color);
        color: var(--app-header-text-color);
        border-bottom: 1px solid var(--divider-color);
      }
      .toolbar .icon-button {
        --icon-button-color: var(--app-header-text-color);
      }
      .title {
        margin: 0 8px 0 4px;
        font-size: 20px;
        font-weight: 400;
        white-space: nowrap;
      }
      .path {
        flex: 1;
        min-width: 0;
        margin-left: 8px;
        font-size: 14px;
        color: var(--secondary-text-color);
        direction: rtl;
        text-align: left;
      }
      .path bdi {
        direction: ltr;
      }
      .main {
        flex: 1;
        min-height: 0;
        display: flex;
        position: relative;
      }
      .rail {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 4px;
        width: 56px;
        padding: 8px 0;
        flex: none;
        background: var(--sidebar-background-color);
        border-right: 1px solid var(--divider-color);
      }
      .rail button {
        position: relative;
        width: 48px;
        height: 40px;
        border-radius: var(--ha-border-radius-lg);
        color: var(--sidebar-icon-color);
      }
      .rail button.active {
        background: rgba(var(--rgb-primary-color), 0.14);
        color: var(--primary-color);
      }
      .rail .count {
        position: absolute;
        top: 2px;
        right: 4px;
        min-width: 16px;
        height: 16px;
        padding: 0 4px;
        border-radius: 8px;
        background: var(--primary-color);
        color: var(--text-primary-color);
        font-size: 10px;
        font-weight: 700;
        line-height: 16px;
      }
      .sidebar {
        flex: none;
        min-width: 0;
        background: var(--sidebar-background-color);
        border-right: 1px solid var(--divider-color);
        overflow: hidden;
      }
      .sidebar > * {
        height: 100%;
      }
      .resizer {
        flex: none;
        width: 5px;
        margin: 0 -3px 0 -2px;
        z-index: 5;
        cursor: col-resize;
      }
      .resizer.horizontal {
        width: auto;
        height: 5px;
        margin: -2px 0 -3px;
        cursor: row-resize;
      }
      .resizer:hover,
      .resizer.dragging {
        background: rgba(var(--rgb-primary-color), 0.5);
      }
      .content {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
      }
      .area {
        flex: 1;
        min-height: 0;
        position: relative;
        background: var(--code-editor-background-color);
      }
      .bottom {
        flex: none;
        border-top: 1px solid var(--divider-color);
      }
      .image {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 16px;
        padding: 24px;
        overflow: auto;
        background: var(--primary-background-color);
      }
      .image img {
        max-width: 100%;
        max-height: calc(100% - 48px);
        object-fit: contain;
        border-radius: var(--ha-border-radius-md);
        background: repeating-conic-gradient(rgba(128, 128, 128, 0.18) 0% 25%, transparent 0% 50%) 50% / 16px 16px;
      }
      .welcome {
        position: absolute;
        inset: 0;
        overflow: auto;
        display: flex;
        justify-content: center;
        padding: 48px 24px;
        background: var(--primary-background-color);
      }
      .card {
        width: min(560px, 100%);
        height: fit-content;
        padding: 24px;
        border: 1px solid var(--divider-color);
        border-radius: var(--ha-border-radius-lg);
        background: var(--card-background-color);
      }
      .card h1 {
        margin: 0 0 4px;
        font-size: 24px;
        line-height: 32px;
        font-weight: 400;
      }
      .card h2 {
        margin: 24px 0 4px;
        font-size: 14px;
        font-weight: 500;
        color: var(--secondary-text-color);
      }
      .card .buttons {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 16px;
      }
      .recent {
        display: flex;
        align-items: baseline;
        gap: 12px;
        width: 100%;
        padding: 6px 8px;
        margin: 0 -8px;
        border: none;
        border-radius: var(--ha-border-radius-md);
        background: none;
        text-align: left;
        cursor: pointer;
      }
      .recent:hover {
        background: rgba(var(--rgb-primary-text-color), 0.06);
      }
      .recent .dir {
        flex: 1;
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .statusbar {
        display: flex;
        align-items: center;
        height: 26px;
        padding: 0 8px;
        flex: none;
        gap: 2px;
        border-top: 1px solid var(--divider-color);
        background: var(--card-background-color);
        color: var(--secondary-text-color);
        font-size: 12px;
        white-space: nowrap;
        overflow: hidden;
      }
      .statusbar button,
      .statusbar span.item {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 100%;
        padding: 0 8px;
        border: none;
        background: none;
        color: inherit;
        font-size: 12px;
        --icon-size: 14px;
      }
      .statusbar button {
        cursor: pointer;
      }
      .statusbar button:hover {
        background: rgba(var(--rgb-primary-text-color), 0.08);
      }
      .statusbar .errors {
        color: var(--error-color);
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--disabled-text-color);
      }
      .dot.ok {
        background: var(--success-color);
      }
      .dot.bad {
        background: var(--error-color);
      }
      .center {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }
      .login {
        width: min(400px, 100%);
      }
      .login form {
        display: flex;
        flex-direction: column;
        gap: 16px;
        margin-top: 24px;
      }
      .login .failure {
        color: var(--error-color);
        min-height: 20px;
      }
      .scrim {
        display: none;
      }
      @media (max-width: 799px) {
        .rail {
          width: 48px;
        }
        .rail button {
          width: 40px;
        }
        .sidebar {
          position: absolute;
          left: 48px;
          top: 0;
          bottom: 0;
          z-index: 20;
          width: min(340px, calc(100vw - 96px)) !important;
          box-shadow: var(--menu-shadow);
        }
        .scrim {
          display: block;
          position: absolute;
          inset: 0 0 0 48px;
          z-index: 19;
          background: rgba(0, 0, 0, 0.32);
        }
        .main > .resizer {
          display: none;
        }
        .title {
          display: none;
        }
        .statusbar .optional {
          display: none;
        }
      }
    `,
  ];

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener("keydown", this.onKeyDown, true);
    window.addEventListener("beforeunload", this.onBeforeUnload);
    window.addEventListener("focus", this.onFocus);
    window.addEventListener("resize", this.onResize);
    window.addEventListener("hc-auth-required", this.onAuthRequired);
    window.addEventListener("hc-session", this.onSession);
    this.start();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.onKeyDown, true);
    window.removeEventListener("beforeunload", this.onBeforeUnload);
    window.removeEventListener("focus", this.onFocus);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("hc-auth-required", this.onAuthRequired);
    window.removeEventListener("hc-session", this.onSession);
  }

  private async start() {
    try {
      const status = await api.authStatus();
      if (status.auth_required && !status.authenticated) {
        this.phase = "login";
        return;
      }
      await workspace.init();
      this.phase = "ready";
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
      this.phase = "error";
    }
  }

  private onAuthRequired = () => {
    if (this.phase === "ready") {
      this.loginError = "Your session has expired. Log in again to continue.";
      this.phase = "login";
    }
  };

  private onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (workspace.hasDirty) event.preventDefault();
  };

  private onSession = (event: Event) => {
    if (this.phase !== "ready") return;
    const state = (event as CustomEvent<"lost" | "restored" | "expired">).detail;
    if (state === "lost") {
      toast("The session expired. Reconnecting…", { duration: 90_000 });
    } else if (state === "restored") {
      toast("Reconnected");
    } else {
      toast("Could not reconnect. Reload the page to continue.", {
        error: true,
        duration: 3_600_000,
        action: { label: "Reload", run: () => window.location.reload() },
      });
    }
  };

  private onFocus = () => {
    if (this.phase === "ready") workspace.checkExternalChange();
  };

  private onResize = () => {
    this.narrow = window.innerWidth < 800;
  };

  private onKeyDown = (event: KeyboardEvent) => {
    if (this.phase !== "ready") return;
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    const key = event.key.toLowerCase();
    // Modal key bindings own most control keys while typing in the editor
    if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key === "`" && workspace.config?.exec) {
      workspace.setBottom(workspace.bottom === "terminal" ? null : "terminal");
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // The shell owns the keyboard while the terminal has the focus
    if (event.composedPath().some((node) => (node as HTMLElement).localName === "hc-terminal")) return;
    const inEditor = event.composedPath().some((node) => (node as HTMLElement).localName === "hc-editor");
    const modal = inEditor ? settings.value.keymap : "default";
    let handled = true;
    if (event.key === "F1") openQuickOpen(">");
    else if (event.altKey && key === "w") workspace.active && workspace.closeTab(workspace.active);
    else if (mod && !event.shiftKey && !event.altKey && key === "s" && modal !== "emacs") workspace.save();
    else if (modal !== "default") handled = false;
    else if (mod && event.shiftKey && key === "p") openQuickOpen(">");
    else if (mod && !event.shiftKey && key === "p") openQuickOpen();
    else if (mod && event.shiftKey && key === "f") this.searchInFiles();
    else if (mod && !event.shiftKey && key === "b") workspace.setSidebar(workspace.sidebar ? null : "files");
    else if (mod && !event.shiftKey && key === "j") workspace.setBottom(workspace.bottom ? null : "problems");
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  private async searchInFiles() {
    const selection = workspace.editor?.selection() ?? "";
    workspace.setSidebar("search");
    await this.updateComplete;
    const panel = this.renderRoot.querySelector<HcSearchPanel>("hc-search-panel");
    await panel?.updateComplete;
    if (selection && !selection.includes("\n")) panel?.search(selection);
    panel?.focusInput();
  }

  // --- Rendering -------------------------------------------------------------

  private bottomOpened = false;

  render() {
    if (workspace.bottom) this.bottomOpened = true;
    if (this.phase === "loading") return html`<div class="center secondary">Loading…</div>`;
    if (this.phase === "error") {
      return html`
        <div class="center">
          <div class="card">
            <h1>Unable to start</h1>
            <p class="secondary">${this.error}</p>
            <div class="buttons">
              <button class="button filled" @click=${() => location.reload()}>Retry</button>
            </div>
          </div>
        </div>
      `;
    }
    if (this.phase === "login") return this.renderLogin();

    const tab = workspace.activeTab;
    document.title = tab ? `${tab.dirty ? "● " : ""}${tab.name} – Workbench` : "Workbench";
    const sidebarWidth = Math.max(200, Math.min(settings.value.sidebarWidth, window.innerWidth - 200));
    const bottomHeight = Math.max(100, Math.min(settings.value.bottomHeight, window.innerHeight - 220));
    return html`
      <header class="toolbar">
        <button
          class="icon-button"
          title="Toggle side panel (${formatShortcut("Mod+B")})"
          @click=${() => workspace.setSidebar(workspace.sidebar ? null : "files")}
        >
          <hc-icon .path=${mdiMenu}></hc-icon>
        </button>
        <h1 class="title">Workbench</h1>
        <span class="path ellipsis" title=${tab?.path ?? ""}>
          <bdi>${tab ? workspace.display(tab.path) : ""}</bdi>
        </span>
        ${tab?.kind === "text"
          ? html`<button
              class="button ${tab.dirty ? "filled" : ""}"
              ?disabled=${!tab.dirty}
              title="Save (${formatShortcut("Mod+S")})"
              @click=${() => workspace.save()}
            >
              <hc-icon .path=${mdiContentSave}></hc-icon>${this.narrow ? nothing : "Save"}
            </button>`
          : nothing}
        <button
          class="icon-button"
          title="Open file by name (${formatShortcut("Mod+P")})"
          @click=${() => openQuickOpen()}
        >
          <hc-icon .path=${mdiFileFindOutline}></hc-icon>
        </button>
        <button class="icon-button" title="Menu" @click=${this.mainMenu}>
          <hc-icon .path=${mdiDotsVertical}></hc-icon>
        </button>
      </header>
      <div class="main">
        ${this.renderRail()}
        ${workspace.sidebar
          ? html`
              ${this.narrow
                ? html`<div class="scrim" @click=${() => workspace.setSidebar(null)}></div>`
                : nothing}
              <aside class="sidebar" style="width: ${sidebarWidth}px">${this.renderSidebar()}</aside>
              <div
                class="resizer"
                @pointerdown=${(event: PointerEvent) => this.resize(event, "sidebarWidth")}
              ></div>
            `
          : nothing}
        <section class="content">
          ${workspace.tabs.length ? html`<hc-tab-bar></hc-tab-bar>` : nothing}
          <div class="area">
            <hc-editor .tab=${tab} ?hidden=${tab?.kind !== "text"}></hc-editor>
            ${tab?.kind === "image"
              ? html`<div class="image">
                  <img src=${api.rawUrl(tab.path)} alt=${tab.name} />
                  <span class="secondary">${workspace.display(tab.path)}</span>
                  ${extension(tab.path) === "svg"
                    ? html`<button
                        class="button"
                        @click=${() => workspace.openFile(tab.path, undefined, { asText: true })}
                      >
                        Edit as text
                      </button>`
                    : nothing}
                </div>`
              : nothing}
            ${!tab ? this.renderWelcome() : nothing}
          </div>
          ${this.bottomOpened
            ? html`
                <div
                  class="resizer horizontal"
                  ?hidden=${!workspace.bottom}
                  @pointerdown=${(event: PointerEvent) => this.resize(event, "bottomHeight")}
                ></div>
                <!-- Stays mounted while closed so the terminal session survives -->
                <div class="bottom" ?hidden=${!workspace.bottom} style="height: ${bottomHeight}px">
                  <hc-bottom-panel></hc-bottom-panel>
                </div>
              `
            : nothing}
          ${this.renderStatusBar()}
        </section>
      </div>
    `;
  }

  private renderRail() {
    const changes = workspace.git?.files?.length ?? 0;
    const items: [SidebarView, string, string, boolean, number][] = [
      ["files", "Files", mdiFileMultipleOutline, true, 0],
      ["search", "Search in files", mdiMagnify, true, 0],
      ["git", "Git", mdiSourceBranch, !!workspace.config?.git, changes],
      ["hass", "Home Assistant", haLogo, !!workspace.config?.hass, 0],
    ];
    return html`
      <nav class="rail">
        ${items
          .filter(([, , , enabled]) => enabled)
          .map(
            ([view, label, icon, , count]) => html`
              <button
                class="icon-button ${workspace.sidebar === view ? "active" : ""}"
                title=${label}
                aria-label=${label}
                @click=${() => workspace.setSidebar(workspace.sidebar === view ? null : view)}
              >
                <hc-icon .path=${icon}></hc-icon>
                ${count ? html`<span class="count">${count > 99 ? "99+" : count}</span>` : nothing}
              </button>
            `,
          )}
        <span style="flex: 1"></span>
        ${workspace.config?.exec
          ? html`<button
              class="icon-button ${workspace.bottom === "terminal" ? "active" : ""}"
              title="Terminal"
              @click=${() => workspace.setBottom(workspace.bottom === "terminal" ? null : "terminal")}
            >
              <hc-icon .path=${mdiConsole}></hc-icon>
            </button>`
          : nothing}
        <button class="icon-button" title="Settings" @click=${() => openDialog("hc-settings-dialog")}>
          <hc-icon .path=${mdiCogOutline}></hc-icon>
        </button>
      </nav>
    `;
  }

  private renderSidebar() {
    switch (workspace.sidebar) {
      case "search":
        return html`<hc-search-panel></hc-search-panel>`;
      case "git":
        return html`<hc-git-panel></hc-git-panel>`;
      case "hass":
        return html`<hc-hass-panel></hc-hass-panel>`;
      default:
        return html`<hc-file-tree></hc-file-tree>`;
    }
  }

  private renderWelcome() {
    const base = workspace.config?.basepath ?? "";
    return html`
      <div class="welcome">
        <div class="card">
          <h1>Workbench</h1>
          <div class="secondary">Editing <span class="mono">${base}</span></div>
          <div class="buttons">
            <button class="button filled" @click=${() => openQuickOpen()}>
              <hc-icon .path=${mdiFileFindOutline}></hc-icon>Open file
            </button>
            <button class="button tonal" @click=${() => workspace.createEntry(workspace.root, "file")}>
              <hc-icon .path=${mdiFilePlusOutline}></hc-icon>New file
            </button>
            <button class="button" @click=${() => openQuickOpen(">")}>All commands</button>
          </div>
          ${workspace.recent.length
            ? html`
                <h2>Recently opened</h2>
                ${workspace.recent.slice(0, 8).map((path) => {
                  const shown = workspace.display(path);
                  const cut = shown.lastIndexOf("/");
                  return html`
                    <button class="recent" @click=${() => workspace.openFile(path)}>
                      <span>${shown.slice(cut + 1)}</span>
                      <span class="dir ellipsis">${cut > 0 ? shown.slice(0, cut) : ""}</span>
                    </button>
                  `;
                })}
              `
            : nothing}
          <h2>Tips</h2>
          <div class="secondary">
            Press <strong>${formatShortcut("Mod+P")}</strong> to open a file by name,
            <strong>F1</strong> for all commands and <strong>${formatShortcut("Mod+Shift+F")}</strong>
            to search in all files. Drop files onto the file tree to upload them.
          </div>
        </div>
      </div>
    `;
  }

  private renderCheckStatus() {
    const check = workspace.configCheck;
    if (!workspace.config?.hass || (check.valid === null && !check.running && !check.failure)) return nothing;
    const errors = check.problems.filter((problem) => problem.severity === "error").length;
    const warnings = check.problems.length - errors;
    const label = check.running
      ? "Checking configuration…"
      : check.failure
        ? "Configuration check failed"
        : check.valid && !warnings
          ? "Configuration valid"
          : `Configuration: ${[
              errors ? `${errors} error${errors === 1 ? "" : "s"}` : "",
              warnings ? `${warnings} warning${warnings === 1 ? "" : "s"}` : "",
            ]
              .filter(Boolean)
              .join(", ")}`;
    return html`<button
      class=${!check.running && (check.valid === false || check.failure) ? "errors" : ""}
      title="Home Assistant configuration check"
      @click=${() => workspace.setBottom("problems")}
    >
      <hc-icon .path=${haLogo}></hc-icon>${label}
    </button>`;
  }

  private renderStatusBar() {
    const tab = workspace.activeTab;
    const git = workspace.git;
    // Findings of Home Assistant have their own item
    const local = workspace.problems.filter((problem) => problem.source !== "Home Assistant");
    const errors = local.filter((problem) => problem.severity === "error").length;
    const warnings = local.length - errors;
    const text = tab?.kind === "text";
    return html`
      <footer class="statusbar">
        ${git?.repository
          ? html`<button title="Git" @click=${() => workspace.setSidebar("git")}>
              <hc-icon .path=${mdiSourceBranch}></hc-icon>${git.detached ? "detached" : git.branch}
              ${git.files?.length ? `· ${git.files.length}` : ""}
            </button>`
          : nothing}
        ${text
          ? html`<button
              class=${errors ? "errors" : ""}
              title="Problems"
              @click=${() => workspace.setBottom(workspace.bottom === "problems" ? null : "problems")}
            >
              <hc-icon .path=${errors || warnings ? mdiAlertCircleOutline : mdiCheckCircleOutline}></hc-icon>
              ${errors || warnings
                ? `${errors} error${errors === 1 ? "" : "s"}${warnings ? `, ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}`
                : "No problems"}
            </button>`
          : nothing}
        ${this.renderCheckStatus()}
        <span style="flex: 1"></span>
        ${text
          ? html`
              ${!tab!.writable ? html`<span class="item">Read-only</span>` : nothing}
              <button title="Go to line" @click=${() => workspace.editor?.run("gotoLine")}>
                Ln ${workspace.cursor.line}, Col ${workspace.cursor.column}
                ${workspace.cursor.selected ? ` (${workspace.cursor.selected} selected)` : ""}
              </button>
              <button class="optional" title="Indentation" @click=${this.indentMenu}>
                ${settings.value.useTabs ? "Tabs" : "Spaces"}: ${settings.value.tabSize}
              </button>
              <button class="optional" title="Line endings" @click=${this.eolMenu}>
                ${tab!.eol === "\n" ? "LF" : "CRLF"}
              </button>
              <button title="Language" @click=${this.languageMenu}>${workspace.language || "Plain text"}</button>
            `
          : tab
            ? html`<span class="item">${tab.name}</span>`
            : nothing}
        ${workspace.config?.hass
          ? html`<button
              title=${workspace.hassError ?? (workspace.hass ? `Connected to ${workspace.hass.location_name}` : "Connecting")}
              @click=${() => (workspace.hassError ? workspace.loadHass() : workspace.setSidebar("hass"))}
            >
              <span class="dot ${workspace.hass && !workspace.hassError ? "ok" : workspace.hassError ? "bad" : ""}"></span>
              <span class="optional">
                ${workspace.hassError ? "Home Assistant unreachable" : workspace.hass ? `Home Assistant ${workspace.hass.version}` : "Connecting…"}
              </span>
            </button>`
          : nothing}
      </footer>
    `;
  }

  private renderLogin() {
    return html`
      <div class="center">
        <div class="card login">
          <h1>Workbench</h1>
          <div class="secondary">Log in to edit the configuration.</div>
          <form @submit=${this.login}>
            <label class="field">
              <span>Username</span>
              <input type="text" name="username" autocomplete="username" autocapitalize="off" required autofocus />
            </label>
            <label class="field">
              <span>Password</span>
              <input type="password" name="password" autocomplete="current-password" required />
            </label>
            <div class="failure" role="alert">${this.loginError}</div>
            <button class="button filled" ?disabled=${this.loginBusy}>Log in</button>
          </form>
        </div>
      </div>
    `;
  }

  private async login(event: SubmitEvent) {
    event.preventDefault();
    const data = new FormData(event.target as HTMLFormElement);
    this.loginBusy = true;
    this.loginError = "";
    try {
      await api.login(String(data.get("username")), String(data.get("password")));
      if (workspace.config) this.phase = "ready";
      else {
        this.phase = "loading";
        await this.start();
      }
    } catch (error) {
      this.loginError =
        error instanceof ApiError && error.status === 403
          ? "Too many failed attempts. This address is blocked."
          : error instanceof Error
            ? error.message
            : String(error);
    } finally {
      this.loginBusy = false;
    }
  }

  // --- Menus -----------------------------------------------------------------

  private mainMenu(event: Event) {
    const items: MenuItem[] = [
      { label: "New file", icon: mdiFilePlusOutline, action: () => workspace.createEntry(workspace.root, "file") },
      { label: "Upload files", icon: mdiUpload, action: () => workspace.pickAndUpload(workspace.root) },
      {
        label: "Save all",
        icon: mdiContentSaveAll,
        disabled: !workspace.hasDirty,
        action: () => workspace.saveAll(),
      },
      { divider: true },
      { label: "Insert icon…", icon: mdiStickerEmoji, action: () => openDialog("hc-icon-picker") },
      {
        label: "All commands",
        icon: mdiConsole,
        shortcut: "F1",
        action: () => openQuickOpen(">"),
      },
      { divider: true },
      { label: "Settings", icon: mdiCogOutline, action: () => openDialog("hc-settings-dialog") },
      { label: "Network access", icon: mdiShieldLockOutline, action: () => openDialog("hc-network-dialog") },
      {
        label: "Open in new tab",
        icon: mdiOpenInNew,
        action: () => window.open(location.href, "_blank", "noopener"),
      },
      { divider: true },
      { heading: "Documentation" },
      { label: "Configuration", icon: mdiBookOpenVariant, href: "https://www.home-assistant.io/docs/configuration/" },
      { label: "Integrations", icon: mdiBookOpenVariant, href: "https://www.home-assistant.io/integrations/" },
      { label: "Templating", icon: mdiBookOpenVariant, href: "https://www.home-assistant.io/docs/configuration/templating/" },
      { divider: true },
      { label: "About and shortcuts", icon: mdiInformationOutline, action: () => openDialog("hc-about-dialog") },
    ];
    if (workspace.config?.auth) {
      items.push({
        label: "Log out",
        icon: mdiLogout,
        action: async () => {
          if (workspace.hasDirty) await workspace.saveAll();
          await api.logout().catch(toastError);
          location.reload();
        },
      });
    }
    showMenu(event.currentTarget as HTMLElement, items);
  }

  private languageMenu(event: Event) {
    const tab = workspace.activeTab;
    if (!tab) return;
    const apply = (language?: string) => {
      tab.language = language;
      this.renderRoot.querySelector<HcEditor>("hc-editor")?.setLanguage(tab);
    };
    showMenu(event.currentTarget as HTMLElement, [
      { label: "Detect automatically", checked: !tab.language, action: () => apply(undefined) },
      { divider: true },
      ...LANGUAGE_CHOICES.map((language) => ({
        label: language.name,
        checked: workspace.language === language.name,
        action: () => apply(language.name),
      })),
    ]);
  }

  private indentMenu(event: Event) {
    showMenu(event.currentTarget as HTMLElement, [
      { heading: "Indentation" },
      ...[2, 4, 8].map((size) => ({
        label: `${size} spaces`,
        checked: !settings.value.useTabs && settings.value.tabSize === size,
        action: () => settings.update({ useTabs: false, tabSize: size }),
      })),
      {
        label: "Tabs",
        checked: settings.value.useTabs,
        action: () => settings.update({ useTabs: true }),
      },
    ]);
  }

  private eolMenu(event: Event) {
    const tab = workspace.activeTab;
    if (!tab) return;
    const apply = (eol: "\n" | "\r\n") => {
      if (tab.eol === eol) return;
      tab.eol = eol;
      // The content on disk differs now even though the text is the same
      tab.dirty = true;
      workspace.tabs = [...workspace.tabs];
      workspace.changed();
    };
    showMenu(event.currentTarget as HTMLElement, [
      { heading: `Line endings · ${formatSize(tab.saved.length)}` },
      { label: "LF (Unix)", checked: tab.eol === "\n", action: () => apply("\n") },
      { label: "CRLF (Windows)", checked: tab.eol === "\r\n", action: () => apply("\r\n") },
    ]);
  }

  private resize(event: PointerEvent, key: "sidebarWidth" | "bottomHeight") {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("dragging");
    const start = key === "sidebarWidth" ? event.clientX : event.clientY;
    const initial = settings.value[key];
    const move = (moveEvent: PointerEvent) => {
      const delta = key === "sidebarWidth" ? moveEvent.clientX - start : start - moveEvent.clientY;
      settings.update({ [key]: Math.max(key === "sidebarWidth" ? 200 : 100, initial + delta) });
    };
    const stop = () => {
      handle.classList.remove("dragging");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }
}
