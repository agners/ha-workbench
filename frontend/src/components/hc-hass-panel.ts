/** Home Assistant helpers: insert entities, actions, events and snippets. */

import {
  mdiCheckCircleOutline,
  mdiChevronDown,
  mdiChevronRight,
  mdiRefresh,
  mdiRestart,
  mdiSync,
} from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import type { HassService } from "../api";
import { ACTIONS, BLOCKS, CONDITIONS, TRIGGERS, type Snippet } from "../editor/snippets";
import { sharedStyles } from "../styles/shared";
import { toast } from "../ui";
import { copyText, uuid } from "../util";
import { checkConfig, restart } from "../hass-actions";
import { WorkspaceController, workspace, type HassView } from "../workspace";
import { openDialog } from "./dialogs";
import "./hc-hass-tools";

type Section = "entities" | "services" | "events" | "snippets";
const LIMIT = 200;

@customElement("hc-hass-panel")
export class HcHassPanel extends LitElement {
  @state() private section: Section = "entities";
  @state() private filter = "";
  @state() private open = new Set<string>(["Triggers"]);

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
      }
      header {
        display: flex;
        align-items: center;
        height: 48px;
        padding: 0 4px 0 16px;
        flex: none;
      }
      header .title {
        flex: 1;
        font-size: 16px;
        font-weight: 500;
      }
      .status {
        padding: 0 16px 8px;
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        padding: 0 12px 8px;
        flex: none;
      }
      .actions .button {
        padding: 0 10px;
      }
      .tabs {
        display: flex;
        border-bottom: 1px solid var(--divider-color);
        flex: none;
      }
      .sections {
        display: flex;
        gap: 4px;
        padding: 8px 12px 0;
        flex: none;
      }
      .sections button {
        height: 28px;
        padding: 0 8px;
        white-space: nowrap;
        border: 1px solid var(--divider-color);
        border-radius: 14px;
        background: none;
        color: var(--secondary-text-color);
        font-size: 12px;
        cursor: pointer;
      }
      .sections button.active {
        border-color: var(--primary-color);
        background: rgba(var(--rgb-primary-color), 0.12);
        color: var(--primary-color);
      }
      .tabs button {
        flex: 1;
        height: 40px;
        padding: 0 4px;
        border: none;
        border-bottom: 2px solid transparent;
        background: none;
        color: var(--secondary-text-color);
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
      }
      .tabs button.active {
        color: var(--primary-color);
        border-bottom-color: var(--primary-color);
      }
      .filter {
        padding: 8px 12px;
        flex: none;
      }
      .list {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding-bottom: 24px;
      }
      .item {
        display: flex;
        flex-direction: column;
        justify-content: center;
        width: 100%;
        min-height: 44px;
        padding: 4px 16px;
        border: none;
        background: none;
        text-align: left;
        cursor: pointer;
        line-height: 18px;
      }
      .item.single {
        min-height: 32px;
      }
      .item:hover {
        background: rgba(var(--rgb-primary-text-color), 0.04);
      }
      .item .id {
        font-family: var(--ha-font-family-code);
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .row {
        display: flex;
        gap: 8px;
        align-items: baseline;
      }
      .row .value {
        margin-left: auto;
        flex: none;
        max-width: 40%;
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .group {
        display: flex;
        align-items: center;
        gap: 4px;
        height: 36px;
        padding: 0 12px;
        font-weight: 500;
        cursor: pointer;
        --icon-size: 18px;
      }
      .group:hover {
        background: rgba(var(--rgb-primary-text-color), 0.04);
      }
      .snippet {
        padding-left: 36px;
      }
      .hint {
        padding: 8px 16px;
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .error {
        padding: 16px;
        color: var(--error-color);
        overflow-wrap: anywhere;
      }
    `,
  ];

  render() {
    const hass = workspace.hass;
    return html`
      <header>
        <span class="title">Home Assistant</span>
        <button class="icon-button small" title="Reload data" @click=${() => workspace.loadHass()}>
          <hc-icon .path=${mdiRefresh}></hc-icon>
        </button>
      </header>
      ${workspace.hassError
        ? html`<div class="error">${workspace.hassError}</div>`
        : hass
          ? html`<div class="status ellipsis">
              ${hass.location_name} · ${hass.version} · ${hass.entities.length} entities
            </div>`
          : html`<div class="status">${workspace.hassLoading ? "Connecting…" : ""}</div>`}
      <div class="actions">
        <button class="button small" title="Let Home Assistant validate the saved files" @click=${() => checkConfig()}>
          <hc-icon .path=${mdiCheckCircleOutline}></hc-icon>Check
        </button>
        <button
          class="button small"
          title="Reload YAML configuration without restarting"
          @click=${() => openDialog("hc-reload-dialog")}
        >
          <hc-icon .path=${mdiSync}></hc-icon>Reload
        </button>
        <button class="button small danger" title="Restart Home Assistant" @click=${() => restart()}>
          <hc-icon .path=${mdiRestart}></hc-icon>Restart
        </button>
      </div>
      <div class="tabs" role="tablist">
        ${(["insert", "events", "template"] as HassView[]).map(
          (view) => html`
            <button
              class=${workspace.hassView === view ? "active" : ""}
              role="tab"
              @click=${() => workspace.showHass(view)}
            >
              ${{ insert: "Insert", events: "Events", template: "Template" }[view]}
            </button>
          `,
        )}
      </div>
      ${workspace.hassView === "insert" ? this.renderInsert() : nothing}
      <!-- Kept alive while another tab is shown so observing continues -->
      ${this.eventsOpened ? html`<hc-events ?hidden=${workspace.hassView !== "events"}></hc-events>` : nothing}
      ${workspace.hassView === "template" ? html`<hc-template></hc-template>` : nothing}
    `;
  }

  private eventsOpened = false;

  willUpdate() {
    if (workspace.hassView === "events") this.eventsOpened = true;
  }

  private renderInsert() {
    return html`
      <div class="sections" role="tablist">
        ${(["entities", "services", "events", "snippets"] as Section[]).map(
          (section) => html`
            <button
              class=${this.section === section ? "active" : ""}
              role="tab"
              @click=${() => ((this.section = section), (this.filter = ""))}
            >
              ${{ entities: "Entities", services: "Actions", events: "Event types", snippets: "Snippets" }[section]}
            </button>
          `,
        )}
      </div>
      ${this.section === "snippets"
        ? this.renderSnippets()
        : html`
            <div class="filter">
              <input
                type="search"
                placeholder="Filter"
                autocomplete="off"
                spellcheck="false"
                .value=${this.filter}
                @input=${(event: InputEvent) => (this.filter = (event.target as HTMLInputElement).value)}
              />
            </div>
            <div class="list">${this.renderList()}</div>
          `}
    `;
  }

  private matchesFilter(...values: (string | null)[]): boolean {
    const words = this.filter.toLowerCase().split(/\s+/).filter(Boolean);
    const text = values.join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  }

  private renderList() {
    const hass = workspace.hass;
    if (!hass) return nothing;
    if (this.section === "entities") {
      const found = hass.entities.filter((entity) => this.matchesFilter(entity.entity_id, entity.name));
      return html`
        ${found.slice(0, LIMIT).map(
          (entity) => html`
            <button class="item" title="Insert ${entity.entity_id}" @click=${() => this.insert(entity.entity_id)}>
              <span class="row">
                <span class="ellipsis">${entity.name}</span>
                <span class="value ellipsis">${entity.state}${entity.unit ? ` ${entity.unit}` : ""}</span>
              </span>
              <span class="id ellipsis">${entity.entity_id}</span>
            </button>
          `,
        )}
        ${this.more(found.length)}
      `;
    }
    if (this.section === "services") {
      const found = hass.services.filter((service) => this.matchesFilter(service.service, service.name));
      return html`
        ${found.slice(0, LIMIT).map(
          (service) => html`
            <button
              class="item"
              title="${service.description}\n\nClick to insert the name, Shift+click for a full action block"
              @click=${(event: MouseEvent) =>
                this.insert(event.shiftKey ? this.actionBlock(service) : service.service)}
            >
              <span class="ellipsis">${service.name}</span>
              <span class="id ellipsis">${service.service}</span>
            </button>
          `,
        )}
        ${this.more(found.length)}
        <div class="hint">Shift+click inserts a complete action with its fields.</div>
      `;
    }
    const found = hass.events.filter((event) => this.matchesFilter(event));
    return found.map(
      (event) => html`
        <button class="item single" title="Insert ${event}" @click=${() => this.insert(event)}>
          <span class="id ellipsis">${event}</span>
        </button>
      `,
    );
  }

  private more(total: number) {
    if (total === 0) return html`<div class="empty">Nothing found</div>`;
    return total > LIMIT
      ? html`<div class="hint">${total - LIMIT} more – refine the filter to see them.</div>`
      : nothing;
  }

  private renderSnippets() {
    const groups: [string, Snippet[]][] = [
      ["Triggers", TRIGGERS],
      ["Conditions", CONDITIONS],
      ["Actions", ACTIONS],
      ["Blocks", BLOCKS],
    ];
    return html`
      <div class="list">
        ${groups.map(([name, snippets]) => {
          const open = this.open.has(name);
          return html`
            <div class="group" @click=${() => this.toggle(name)}>
              <hc-icon .path=${open ? mdiChevronDown : mdiChevronRight}></hc-icon>${name}
            </div>
            ${open
              ? snippets.map(
                  (snippet) => html`
                    <button
                      class="item single snippet"
                      title=${snippet.text}
                      @click=${() => this.insert(snippet.text.replace("{{uuid}}", uuid()))}
                    >
                      ${snippet.label}
                    </button>
                  `,
                )
              : nothing}
          `;
        })}
        <div class="group" @click=${() => this.insert(uuid())}>
          <hc-icon .path=${""}></hc-icon>Generate UUID
        </div>
      </div>
    `;
  }

  private toggle(name: string) {
    const next = new Set(this.open);
    if (!next.delete(name)) next.add(name);
    this.open = next;
  }

  private actionBlock(service: HassService): string {
    const lines = [`- action: ${service.service}`];
    if (service.target) lines.push("  target:", "    entity_id: ");
    const fields = Object.entries(service.fields).filter(([name]) => name !== "entity_id");
    if (fields.length) {
      lines.push("  data:");
      for (const [name, field] of fields) {
        const example = field.example === undefined || field.example === null ? "" : field.example;
        const value = typeof example === "object" ? JSON.stringify(example) : String(example);
        lines.push(`    ${field.required ? "" : "# "}${name}: ${value}`);
      }
    }
    return lines.join("\n");
  }

  private async insert(text: string) {
    if (workspace.activeTab?.kind === "text" && workspace.editor) {
      workspace.editor.insert(text);
    } else if (await copyText(text)) {
      toast("No file open – copied to the clipboard");
    }
  }
}
