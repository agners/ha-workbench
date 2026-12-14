/** Bottom panel: problems and terminal. */

import { mdiAlertCircleOutline, mdiAlertOutline, mdiClose } from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement } from "lit/decorators.js";
import { sharedStyles } from "../styles/shared";
import { WorkspaceController, workspace, type BottomView } from "../workspace";
import type { HcTerminal } from "./hc-terminal";

@customElement("hc-bottom-panel")
export class HcBottomPanel extends LitElement {
  constructor() {
    super();
    new WorkspaceController(this);
  }

  static styles = [
    sharedStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        background: var(--card-background-color);
      }
      .tabs {
        display: flex;
        align-items: center;
        height: 36px;
        padding: 0 4px 0 8px;
        border-bottom: 1px solid var(--divider-color);
        flex: none;
      }
      .tab {
        height: 100%;
        padding: 0 12px;
        border: none;
        border-bottom: 2px solid transparent;
        background: none;
        color: var(--secondary-text-color);
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
      }
      .tab.active {
        color: var(--primary-color);
        border-bottom-color: var(--primary-color);
      }
      .body {
        flex: 1;
        min-height: 0;
      }
      .body > * {
        height: 100%;
      }
      .problems {
        overflow: auto;
      }
      .problem {
        display: flex;
        gap: 8px;
        align-items: flex-start;
        padding: 4px 16px;
        cursor: pointer;
        --icon-size: 18px;
      }
      .problem:hover {
        background: rgba(var(--rgb-primary-text-color), 0.04);
      }
      .problem .error {
        color: var(--error-color);
      }
      .problem .warning {
        color: var(--warning-color);
      }
      .problem.plain {
        cursor: default;
      }
      .group {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 6px 16px 2px;
        font-size: 12px;
        font-weight: 500;
        color: var(--secondary-text-color);
      }
      .group .state {
        font-weight: 400;
      }
      .group .button {
        margin-left: auto;
      }
      .problems .empty {
        padding: 4px 16px 12px;
        text-align: left;
      }
      .problem .where {
        margin-left: auto;
        flex: none;
        font-size: 12px;
        color: var(--secondary-text-color);
      }
    `,
  ];

  render() {
    const view = workspace.bottom;
    const problemCount =
      workspace.problems.filter((problem) => problem.source !== "Home Assistant").length +
      workspace.configCheck.problems.length;
    const tabs: [BottomView, string, boolean][] = [
      ["problems", `Problems${problemCount ? ` (${problemCount})` : ""}`, true],
      ["terminal", "Terminal", !!workspace.config?.exec],
    ];
    return html`
      <div class="tabs" role="tablist">
        ${tabs
          .filter(([, , enabled]) => enabled)
          .map(
            ([id, label]) => html`
              <button
                class="tab ${view === id ? "active" : ""}"
                role="tab"
                @click=${() => workspace.setBottom(id)}
              >
                ${label}
              </button>
            `,
          )}
        <span style="flex: 1"></span>
        <button class="icon-button small" title="Close panel" @click=${() => workspace.setBottom(null)}>
          <hc-icon .path=${mdiClose}></hc-icon>
        </button>
      </div>
      <div class="body">
        ${view === "problems" ? this.renderProblems() : nothing}
        <!-- Kept alive while hidden so the shell session survives -->
        ${workspace.config?.exec && this.terminalOpened
          ? html`<hc-terminal ?hidden=${view !== "terminal"}></hc-terminal>`
          : nothing}
      </div>
    `;
  }

  willUpdate() {
    if (workspace.bottom === "terminal" && !this.terminalOpened) {
      this.terminalOpened = true;
      // The terminal emulator is only loaded when it is first used
      import("./hc-terminal").then(() => this.focusTerminal());
    }
  }

  updated() {
    if (workspace.bottom === "terminal" && this.lastView !== "terminal") this.focusTerminal();
    this.lastView = workspace.bottom;
  }

  private async focusTerminal() {
    const terminal = this.renderRoot.querySelector<HcTerminal>("hc-terminal");
    if (!terminal?.focusInput) return;
    await terminal.updateComplete;
    terminal.focusInput();
  }

  private terminalOpened = false;

  private lastView: BottomView | null = null;

  private renderProblems() {
    const tab = workspace.activeTab;
    const check = workspace.configCheck;
    // Findings of Home Assistant are listed once, in their own group
    const local = workspace.problems.filter((problem) => problem.source !== "Home Assistant");
    const icon = (severity: string) => html`
      <hc-icon
        class=${severity}
        .path=${severity === "error" ? mdiAlertCircleOutline : mdiAlertOutline}
      ></hc-icon>
    `;
    return html`
      <div class="problems">
        ${workspace.config?.hass
          ? html`
              <div class="group">
                <span>Home Assistant configuration</span>
                <span class="state">
                  ${check.running
                    ? "Checking…"
                    : check.failure
                      ? `Check failed: ${check.failure}`
                      : check.valid === null
                        ? "Not checked yet"
                        : check.problems.length
                          ? check.valid
                            ? "Valid, with warnings"
                            : "Invalid"
                          : "Valid"}
                </span>
                <button
                  class="button small"
                  ?disabled=${check.running}
                  @click=${() => workspace.checkConfig()}
                >
                  Check now
                </button>
              </div>
              ${check.problems.map(
                (problem) => html`
                  <div
                    class="problem ${problem.path ? "" : "plain"}"
                    @click=${() =>
                      problem.path &&
                      workspace.openFile(problem.path, { line: problem.line ?? 1, column: problem.column })}
                  >
                    ${icon(problem.severity)}
                    <span>${problem.message}</span>
                    ${problem.path
                      ? html`<span class="where">
                          ${workspace.display(problem.path)}${problem.line ? `:${problem.line}` : ""}
                        </span>`
                      : nothing}
                  </div>
                `,
              )}
              <div class="group"><span>${tab ? tab.name : "Open file"}</span></div>
            `
          : nothing}
        ${local.length
          ? local.map(
              (problem) => html`
                <div
                  class="problem"
                  @click=${() => workspace.editor?.goto({ line: problem.line, column: problem.column })}
                >
                  ${icon(problem.severity)}
                  <span>${problem.message}</span>
                  <span class="where">${tab?.name} ${problem.line}:${problem.column}</span>
                </div>
              `,
            )
          : html`<div class="empty">
              ${tab ? `No syntax problems found in ${tab.name}` : "Open a YAML or JSON file to check it"}
            </div>`}
      </div>
    `;
  }
}
