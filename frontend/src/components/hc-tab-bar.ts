/** Tabs of the open files. */

import { mdiCircle, mdiClose, mdiFileImageOutline } from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { sharedStyles } from "../styles/shared";
import { showMenu } from "../ui";
import { copyText } from "../util";
import { WorkspaceController, workspace, type Tab } from "../workspace";

@customElement("hc-tab-bar")
export class HcTabBar extends LitElement {
  private dragged: string | null = null;

  constructor() {
    super();
    new WorkspaceController(this);
  }

  static styles = [
    sharedStyles,
    css`
      :host {
        display: flex;
        min-width: 0;
        height: 40px;
        overflow-x: auto;
        scrollbar-width: none;
        background: var(--card-background-color);
        border-bottom: 1px solid var(--divider-color);
      }
      .tab {
        position: relative;
        display: flex;
        align-items: center;
        gap: 4px;
        flex: none;
        max-width: 240px;
        height: 100%;
        padding: 0 4px 0 16px;
        border: none;
        background: none;
        color: var(--secondary-text-color);
        font-size: 14px;
        cursor: pointer;
        user-select: none;
      }
      .tab:hover {
        background: rgba(var(--rgb-primary-text-color), 0.04);
      }
      .tab.active {
        color: var(--primary-color);
      }
      .tab.active::after {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 2px;
        background: var(--primary-color);
      }
      .tab.drop::before {
        content: "";
        position: absolute;
        left: 0;
        top: 6px;
        bottom: 6px;
        width: 2px;
        background: var(--primary-color);
      }
      .hint {
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .close {
        --icon-size: 16px;
        width: 24px;
        height: 24px;
      }
      .tab:not(:hover):not(.active) .close:not(.dirty) {
        visibility: hidden;
      }
      .close .dot {
        --icon-size: 10px;
        color: var(--primary-color);
      }
      .close.dirty:hover .dot,
      .close.dirty:not(:hover) .x {
        display: none;
      }
    `,
  ];

  render() {
    const names = new Map<string, number>();
    for (const tab of workspace.tabs) names.set(tab.name, (names.get(tab.name) ?? 0) + 1);
    return repeat(
      workspace.tabs,
      (tab) => tab.path,
      (tab) => html`
        <div
          class="tab ${tab.path === workspace.active ? "active" : ""}"
          role="tab"
          draggable="true"
          title=${tab.path}
          aria-selected=${tab.path === workspace.active}
          @click=${() => workspace.activate(tab.path)}
          @auxclick=${(event: MouseEvent) => event.button === 1 && workspace.closeTab(tab.path)}
          @contextmenu=${(event: MouseEvent) => this.menu(event, tab)}
          @dragstart=${(event: DragEvent) => {
            this.dragged = tab.path;
            event.dataTransfer!.effectAllowed = "move";
            event.dataTransfer!.setData("application/x-hc-tab", tab.path);
          }}
          @dragover=${(event: DragEvent) => {
            if (!this.dragged) return;
            event.preventDefault();
            (event.currentTarget as HTMLElement).classList.add("drop");
          }}
          @dragleave=${(event: DragEvent) =>
            (event.currentTarget as HTMLElement).classList.remove("drop")}
          @drop=${(event: DragEvent) => {
            (event.currentTarget as HTMLElement).classList.remove("drop");
            if (this.dragged) workspace.moveTab(this.dragged, tab.path);
            this.dragged = null;
          }}
          @dragend=${() => (this.dragged = null)}
        >
          ${tab.kind === "image"
            ? html`<hc-icon style="--icon-size: 16px" .path=${mdiFileImageOutline}></hc-icon>`
            : nothing}
          <span class="ellipsis">${tab.name}</span>
          ${(names.get(tab.name) ?? 0) > 1
            ? html`<span class="hint ellipsis"
                >${workspace.display(tab.path).split("/").slice(-2, -1)[0] ?? ""}</span
              >`
            : nothing}
          <button
            class="icon-button close ${tab.dirty ? "dirty" : ""}"
            title=${tab.dirty ? "Unsaved changes – close" : "Close"}
            @click=${(event: Event) => {
              event.stopPropagation();
              workspace.closeTab(tab.path);
            }}
          >
            ${tab.dirty ? html`<hc-icon class="dot" .path=${mdiCircle}></hc-icon>` : nothing}
            <hc-icon class="x" .path=${mdiClose}></hc-icon>
          </button>
        </div>
      `,
    );
  }

  updated() {
    this.renderRoot.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  private menu(event: MouseEvent, tab: Tab) {
    const others = workspace.tabs.filter((item) => item !== tab).map((item) => item.path);
    const index = workspace.tabs.indexOf(tab);
    showMenu(event, [
      { label: "Close", shortcut: "Alt+W", action: () => workspace.closeTab(tab.path) },
      { label: "Close others", disabled: !others.length, action: () => workspace.closeTabs(others) },
      {
        label: "Close to the right",
        disabled: index === workspace.tabs.length - 1,
        action: () => workspace.closeTabs(workspace.tabs.slice(index + 1).map((item) => item.path)),
      },
      {
        label: "Close all",
        action: () => workspace.closeTabs(workspace.tabs.map((item) => item.path)),
      },
      { divider: true },
      { label: "Copy path", action: () => copyText(tab.path) },
      { label: "Copy relative path", action: () => copyText(workspace.display(tab.path)) },
      { label: "Show in file tree", action: () => (workspace.setSidebar("files"), workspace.reveal(tab.path)) },
    ]);
  }
}
