/** Home Assistant tools shown in the sidebar: event observer and template tester. */

import { mdiDeleteSweepOutline, mdiPause, mdiPlay } from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { api, wsUrl } from "../api";
import { loadJson, saveJson } from "../settings";
import { sharedStyles } from "../styles/shared";
import { debounce } from "../util";
import { workspace } from "../workspace";

const panelStyles = css`
  :host {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    /* The layout follows the width of the sidebar, not of the window */
    container-type: inline-size;
  }
  :host([hidden]) {
    display: none;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    flex: none;
  }
  .bar input {
    min-height: 32px;
    padding: 4px 10px;
  }
  .output {
    flex: 1;
    min-height: 0;
    overflow: auto;
    margin: 0;
    padding: 4px 16px 12px;
    font-family: var(--ha-font-family-code);
    font-size: 13px;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
`;

// --- Event observer ----------------------------------------------------------

interface ObservedEvent {
  id: number;
  time: string;
  type: string;
  summary: string;
  body: string;
}

const MAX_EVENTS = 500;

@customElement("hc-events")
export class HcEvents extends LitElement {
  @state() private events: ObservedEvent[] = [];
  @state() private connected = false;
  @state() private status = "Not connected";
  @state() private eventType = "";
  @state() private expanded = new Set<number>();
  private socket: WebSocket | null = null;
  private counter = 0;

  static styles = [
    sharedStyles,
    panelStyles,
    css`
      .status {
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .list {
        flex: 1;
        min-height: 0;
        overflow: auto;
      }
      .event {
        display: grid;
        grid-template-columns: 90px 190px 1fr;
        gap: 12px;
        padding: 3px 16px;
        font-family: var(--ha-font-family-code);
        font-size: 12px;
        line-height: 18px;
        cursor: pointer;
      }
      .event:hover {
        background: rgba(var(--rgb-primary-text-color), 0.04);
      }
      .type {
        color: var(--primary-color);
      }
      pre {
        margin: 0;
        padding: 4px 16px 8px 118px;
        font-size: 12px;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        background: var(--primary-background-color);
      }
      @container (max-width: 700px) {
        .event {
          grid-template-columns: max-content 1fr;
        }
        .event > :first-child {
          white-space: nowrap;
        }
        .event .summary {
          display: none;
        }
        pre {
          padding-left: 16px;
        }
      }
    `,
  ];

  render() {
    const types = workspace.hass?.events ?? [];
    return html`
      <div class="bar">
        <input
          type="text"
          style="flex: 1 1 140px; min-width: 0"
          list="event-types"
          placeholder="Event type (all)"
          autocomplete="off"
          spellcheck="false"
          .value=${this.eventType}
          ?disabled=${this.connected}
          @input=${(event: InputEvent) => (this.eventType = (event.target as HTMLInputElement).value)}
          @keydown=${(event: KeyboardEvent) => event.key === "Enter" && this.start()}
        />
        <datalist id="event-types">
          ${types.map((type) => html`<option value=${type}></option>`)}
        </datalist>
        ${this.connected
          ? html`<button class="button small danger" @click=${this.stop}>
              <hc-icon .path=${mdiPause}></hc-icon>Stop
            </button>`
          : html`<button class="button small tonal" @click=${this.start}>
              <hc-icon .path=${mdiPlay}></hc-icon>Observe
            </button>`}
        <span class="status ellipsis" style="flex: 1 1 100%; order: 1">${this.status}</span>
        <button
          class="icon-button small"
          title="Clear"
          @click=${() => ((this.events = []), (this.expanded = new Set()))}
        >
          <hc-icon .path=${mdiDeleteSweepOutline}></hc-icon>
        </button>
      </div>
      <div class="list">
        ${this.events.map(
          (event) => html`
            <div class="event" @click=${() => this.toggle(event.id)}>
              <span class="secondary">${event.time}</span>
              <span class="type ellipsis">${event.type}</span>
              <span class="summary ellipsis">${event.summary}</span>
            </div>
            ${this.expanded.has(event.id) ? html`<pre>${event.body}</pre>` : nothing}
          `,
        )}
      </div>
    `;
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    // Do not keep listening after the panel is hidden
    this.stop();
  }

  private toggle(id: number) {
    const next = new Set(this.expanded);
    if (!next.delete(id)) next.add(id);
    this.expanded = next;
  }

  private start() {
    if (this.socket) return;
    const type = this.eventType.trim();
    const socket = new WebSocket(wsUrl("hass/events", { event_type: type }));
    this.socket = socket;
    this.status = "Connecting…";
    socket.addEventListener("message", (message) => {
      const data = JSON.parse(message.data);
      if (data.type === "connected") {
        this.connected = true;
        this.status = `Observing ${type || "all events"}`;
      } else if (data.type === "error") {
        this.status = data.message;
      } else if (data.type === "event") {
        const event = data.event;
        const payload = event.data ?? {};
        const summary =
          payload.entity_id ??
          (payload.domain && payload.service ? `${payload.domain}.${payload.service}` : "");
        this.events = [
          {
            id: ++this.counter,
            time: new Date(event.time_fired ?? Date.now()).toLocaleTimeString(),
            type: event.event_type,
            summary: summary || JSON.stringify(payload).slice(0, 200),
            body: JSON.stringify(event, null, 2),
          },
          ...this.events,
        ].slice(0, MAX_EVENTS);
      }
    });
    socket.addEventListener("close", () => {
      if (this.connected) this.status = "Stopped";
      else if (this.status === "Connecting…") this.status = "Connection failed";
      this.connected = false;
      this.socket = null;
    });
  }

  private stop() {
    this.socket?.close();
  }
}

// --- Template tester ---------------------------------------------------------

@customElement("hc-template")
export class HcTemplate extends LitElement {
  @state() private template = loadJson("template", "{{ states | count }} entities, sun is {{ states('sun.sun') }}");
  @state() private result = "";
  @state() private error = "";
  @state() private loading = false;
  private sequence = 0;

  static styles = [
    sharedStyles,
    panelStyles,
    css`
      .split {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: 1fr 1fr;
        border-top: 1px solid var(--divider-color);
      }
      textarea {
        height: 100%;
        resize: none;
        border: none;
        border-bottom: 1px solid var(--divider-color);
        border-radius: 0;
        padding: 8px 16px;
        background: none;
      }
      textarea:focus {
        border-bottom: 1px solid var(--primary-color);
        padding-bottom: 8px;
      }
      .split .output {
        padding-top: 8px;
      }
      .output.error {
        color: var(--error-color);
      }
      @container (max-width: 700px) {
        .split {
          grid-template-columns: 1fr;
          grid-template-rows: 1fr 1fr;
        }
      }
    `,
  ];

  render() {
    return html`
      <div class="bar">
        <span class="secondary" style="flex: 1">
          ${this.loading ? "Rendering…" : "Rendered as you type"}
        </span>
        <button class="button small" @click=${this.useSelection}>Use editor selection</button>
      </div>
      <div class="split">
        <textarea
          spellcheck="false"
          placeholder="{{ states('sun.sun') }}"
          .value=${this.template}
          @input=${(event: InputEvent) => {
            this.template = (event.target as HTMLTextAreaElement).value;
            this.schedule();
          }}
        ></textarea>
        <pre class="output ${this.error ? "error" : ""}">${this.error || this.result}</pre>
      </div>
    `;
  }

  firstUpdated() {
    this.evaluate();
  }

  private useSelection() {
    const selection = workspace.editor?.selection();
    if (!selection) return;
    this.template = selection;
    this.evaluate();
  }

  private schedule = debounce(() => this.evaluate(), 400);

  private async evaluate() {
    saveJson("template", this.template);
    const sequence = ++this.sequence;
    if (!this.template.trim()) {
      this.result = "";
      this.error = "";
      return;
    }
    this.loading = true;
    try {
      const data = await api.template(this.template);
      if (sequence !== this.sequence) return;
      this.result = data.ok ? (data.result ?? "") : "";
      this.error = data.ok ? "" : (data.error ?? "Error");
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (sequence === this.sequence) this.loading = false;
    }
  }
}

// --- Container ---------------------------------------------------------------
