/** Larger dialogs: settings, icon picker, network access, reload, about. */

import { mdiDeleteOutline, mdiPlus } from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { loadAllIcons, type IconEntry } from "../all-icons";
import { api } from "../api";
import { reload, reloadables } from "../hass-actions";
import { DEFAULT_SETTINGS, settings, type Settings } from "../settings";
import { sharedStyles } from "../styles/shared";
import { confirmDialog, mount, toast, toastError } from "../ui";
import { copyText } from "../util";
import { workspace } from "../workspace";

const formStyles = css`
  h3 {
    margin: 20px 0 4px;
    font-size: 14px;
    font-weight: 500;
    color: var(--primary-color);
  }
  h3:first-child {
    margin-top: 0;
  }
  .setting {
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 48px;
    padding: 4px 0;
  }
  .setting .text {
    flex: 1;
    min-width: 0;
  }
  .setting .text small {
    display: block;
    color: var(--secondary-text-color);
    font-size: 12px;
    line-height: 16px;
  }
  .setting select,
  .setting input[type="number"],
  .setting input[type="text"] {
    width: 180px;
    flex: none;
  }
`;

type BooleanKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

@customElement("hc-settings-dialog")
export class HcSettingsDialog extends LitElement {
  @state() private value = settings.value;
  private unsubscribe = settings.subscribe((value) => (this.value = value));

  static styles = [sharedStyles, formStyles];

  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubscribe();
  }

  private toggle(key: BooleanKey, label: string, description = "") {
    return html`
      <label class="setting">
        <span class="text">${label}${description ? html`<small>${description}</small>` : nothing}</span>
        <input
          type="checkbox"
          class="switch"
          .checked=${this.value[key]}
          @change=${(event: Event) =>
            settings.update({ [key]: (event.target as HTMLInputElement).checked })}
        />
      </label>
    `;
  }

  private number(key: "fontSize" | "tabSize", label: string, min: number, max: number) {
    return html`
      <label class="setting">
        <span class="text">${label}</span>
        <input
          type="number"
          min=${min}
          max=${max}
          .value=${String(this.value[key])}
          @change=${(event: Event) => {
            const input = event.target as HTMLInputElement;
            const value = Math.max(min, Math.min(max, Number(input.value) || DEFAULT_SETTINGS[key]));
            input.value = String(value);
            settings.update({ [key]: value });
          }}
        />
      </label>
    `;
  }

  private select<K extends "theme" | "keymap">(key: K, label: string, options: [Settings[K], string][]) {
    return html`
      <label class="setting">
        <span class="text">${label}</span>
        <select
          @change=${(event: Event) =>
            settings.update({ [key]: (event.target as HTMLSelectElement).value })}
        >
          ${options.map(
            ([value, text]) =>
              html`<option value=${value} ?selected=${this.value[key] === value}>${text}</option>`,
          )}
        </select>
      </label>
    `;
  }

  private text(key: "gitName" | "gitEmail", label: string, placeholder: string) {
    return html`
      <label class="setting">
        <span class="text">${label}</span>
        <input
          type="text"
          placeholder=${placeholder}
          autocomplete="off"
          .value=${this.value[key]}
          @change=${(event: Event) =>
            settings.update({ [key]: (event.target as HTMLInputElement).value.trim() })}
        />
      </label>
    `;
  }

  render() {
    return html`
      <hc-dialog heading="Settings" size="medium">
        <h3>Appearance</h3>
        ${this.select("theme", "Theme", [
          ["auto", "Automatic"],
          ["light", "Light"],
          ["dark", "Dark"],
        ])}
        ${this.number("fontSize", "Editor font size", 8, 32)}
        ${this.toggle("lineNumbers", "Line numbers")}
        ${this.toggle("foldGutter", "Code folding")}
        ${this.toggle("indentGuides", "Indentation guides")}
        ${this.toggle("highlightActiveLine", "Highlight the current line")}
        ${this.toggle("highlightSelectionMatches", "Highlight matches of the selection")}
        ${this.toggle("showInvisibles", "Show whitespace", "Spaces, tabs and trailing whitespace")}
        ${this.toggle("wordWrap", "Wrap long lines")}
        ${this.toggle("showFileDetails", "File details", "Show size and modification date in the file tree")}

        <h3>Editing</h3>
        ${this.number("tabSize", "Indentation width", 1, 8)}
        ${this.toggle("useTabs", "Indent with tabs", "YAML does not allow tabs for indentation")}
        ${this.toggle("closeBrackets", "Close brackets and quotes automatically")}
        ${this.toggle("autocomplete", "Completion while typing", "Entities, actions, secrets and icons in YAML files")}
        ${this.toggle("lint", "Check YAML and JSON syntax")}
        ${this.select("keymap", "Key bindings", [
          ["default", "Standard"],
          ["vim", "Vim"],
          ["emacs", "Emacs"],
        ])}

        <h3>Saving</h3>
        ${this.toggle(
          "checkOnSave",
          "Check the configuration after saving",
          "Home Assistant validates the saved YAML files; problems are listed with file and line",
        )}
        ${this.toggle("insertFinalNewline", "End files with a newline")}
        ${this.toggle("trimTrailingWhitespace", "Remove trailing whitespace")}
        ${this.toggle("confirmSave", "Ask before saving")}
        ${this.toggle("restoreSession", "Reopen files", "Restore the open files when the page is loaded")}

        ${workspace.config?.git
          ? html`
              <h3>Git</h3>
              ${this.text("gitName", "Author name", "From the Git configuration")}
              ${this.text("gitEmail", "Author email", "From the Git configuration")}
            `
          : nothing}

        <button
          slot="actions"
          class="button"
          @click=${async () => {
            const confirmed = await confirmDialog({
              title: "Reset settings?",
              text: "All settings are set back to their defaults.",
              confirmText: "Reset",
            });
            if (confirmed === true) settings.reset();
          }}
        >
          Reset to defaults
        </button>
      </hc-dialog>
    `;
  }
}

@customElement("hc-icon-picker")
export class HcIconPicker extends LitElement {
  @state() private icons: IconEntry[] | null = null;
  @state() private filter = "";

  static styles = [
    sharedStyles,
    css`
      .search {
        position: sticky;
        top: -8px;
        z-index: 1;
        padding: 8px 0;
        background: var(--card-background-color);
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
        gap: 4px;
        min-height: 320px;
        align-content: start;
      }
      .icon {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        padding: 12px 4px 8px;
        border: none;
        border-radius: var(--ha-border-radius-md);
        background: none;
        cursor: pointer;
        font-size: 11px;
        line-height: 14px;
        color: var(--secondary-text-color);
        --icon-size: 28px;
      }
      .icon hc-icon {
        color: var(--primary-text-color);
      }
      .icon:hover {
        background: rgba(var(--rgb-primary-color), 0.12);
      }
      .icon span {
        max-width: 100%;
        text-align: center;
        overflow-wrap: anywhere;
      }
    `,
  ];

  async firstUpdated() {
    this.renderRoot.querySelector<HTMLInputElement>("input")?.focus();
    this.icons = await loadAllIcons();
  }

  render() {
    const words = this.filter.toLowerCase().split(/[\s-]+/).filter(Boolean);
    const found = (this.icons ?? []).filter((icon) => words.every((word) => icon.name.includes(word)));
    return html`
      <hc-dialog heading="Material Design Icons" size="large">
        <div class="search">
          <input
            type="text"
            placeholder="Search ${this.icons?.length ?? ""} icons"
            autocomplete="off"
            spellcheck="false"
            .value=${this.filter}
            @input=${(event: InputEvent) => (this.filter = (event.target as HTMLInputElement).value)}
          />
        </div>
        <div class="grid">
          ${found.slice(0, 240).map(
            (icon) => html`
              <button class="icon" title="Insert mdi:${icon.name}" @click=${() => this.pick(icon)}>
                <hc-icon .path=${icon.path}></hc-icon>
                <span>${icon.name}</span>
              </button>
            `,
          )}
        </div>
        ${!this.icons
          ? html`<div class="empty">Loading icons…</div>`
          : found.length === 0
            ? html`<div class="empty">No icon found</div>`
            : found.length > 240
              ? html`<div class="empty">${found.length - 240} more – refine the search</div>`
              : nothing}
      </hc-dialog>
    `;
  }

  private async pick(icon: IconEntry) {
    const text = `mdi:${icon.name}`;
    const dialog = this.renderRoot.querySelector("hc-dialog") as HTMLElement & { close(): void };
    if (workspace.activeTab?.kind === "text" && workspace.editor) {
      dialog.close();
      workspace.editor.insert(text);
    } else if (await copyText(text)) {
      toast(`Copied ${text}`);
    }
  }
}

@customElement("hc-network-dialog")
export class HcNetworkDialog extends LitElement {
  @state() private data: Awaited<ReturnType<typeof api.netstat>> | null = null;
  @state() private network = "";
  @state() private ip = "";

  static styles = [
    sharedStyles,
    formStyles,
    css`
      .entry {
        display: flex;
        align-items: center;
        min-height: 36px;
      }
      .entry span {
        flex: 1;
      }
      form {
        display: flex;
        gap: 8px;
        margin: 4px 0 8px;
      }
      p {
        margin: 4px 0 12px;
        color: var(--secondary-text-color);
      }
    `,
  ];

  firstUpdated() {
    this.load();
  }

  private async load() {
    try {
      this.data = await api.netstat();
    } catch (error) {
      toastError(error);
    }
  }

  private async change(action: () => Promise<unknown>) {
    try {
      await action();
      await this.load();
    } catch (error) {
      toastError(error);
    }
  }

  render() {
    const data = this.data;
    return html`
      <hc-dialog heading="Network access" size="medium">
        <p>
          Your address is <strong class="mono">${data?.client_ip ?? "…"}</strong>. Changes apply
          until Workbench is restarted.
        </p>
        <h3>Allowed networks</h3>
        ${data?.allowed_networks.length === 0
          ? html`<div class="secondary">No restriction: every address may connect.</div>`
          : nothing}
        ${data?.allowed_networks.map(
          (network) => html`
            <div class="entry">
              <span class="mono">${network}</span>
              <button
                class="icon-button small"
                title="Remove"
                @click=${() => this.change(() => api.allowedNetwork(network, "remove"))}
              >
                <hc-icon .path=${mdiDeleteOutline}></hc-icon>
              </button>
            </div>
          `,
        )}
        <form
          @submit=${(event: Event) => {
            event.preventDefault();
            const network = this.network.trim();
            if (!network) return;
            this.network = "";
            this.change(() => api.allowedNetwork(network, "add"));
          }}
        >
          <input
            type="text"
            placeholder="192.168.1.0/24"
            autocomplete="off"
            .value=${this.network}
            @input=${(event: InputEvent) => (this.network = (event.target as HTMLInputElement).value)}
          />
          <button class="button tonal"><hc-icon .path=${mdiPlus}></hc-icon>Allow</button>
        </form>

        <h3>Banned addresses</h3>
        ${data?.banned_ips.length === 0 ? html`<div class="secondary">No address is banned.</div>` : nothing}
        ${data?.banned_ips.map(
          (ip) => html`
            <div class="entry">
              <span class="mono">${ip}</span>
              <button
                class="icon-button small"
                title="Unban"
                @click=${() => this.change(() => api.bannedIp(ip, "unban"))}
              >
                <hc-icon .path=${mdiDeleteOutline}></hc-icon>
              </button>
            </div>
          `,
        )}
        <form
          @submit=${(event: Event) => {
            event.preventDefault();
            const ip = this.ip.trim();
            if (!ip) return;
            this.ip = "";
            this.change(() => api.bannedIp(ip, "ban"));
          }}
        >
          <input
            type="text"
            placeholder="203.0.113.7"
            autocomplete="off"
            .value=${this.ip}
            @input=${(event: InputEvent) => (this.ip = (event.target as HTMLInputElement).value)}
          />
          <button class="button tonal danger"><hc-icon .path=${mdiPlus}></hc-icon>Ban</button>
        </form>
      </hc-dialog>
    `;
  }
}

@customElement("hc-reload-dialog")
export class HcReloadDialog extends LitElement {
  static styles = [
    sharedStyles,
    css`
      .item {
        display: flex;
        align-items: center;
        min-height: 44px;
        border-bottom: 1px solid var(--divider-color);
      }
      .item span {
        flex: 1;
      }
      p {
        margin: 0 0 8px;
        color: var(--secondary-text-color);
      }
    `,
  ];

  render() {
    const items = reloadables();
    return html`
      <hc-dialog heading="Reload configuration" size="small">
        <p>Apply changes to YAML configuration without restarting Home Assistant.</p>
        <div class="item">
          <span><strong>All YAML configuration</strong></span>
          <button class="button small filled" @click=${() => reload("homeassistant", "reload_all", "YAML configuration")}>
            Reload all
          </button>
        </div>
        <div class="item">
          <span>Location &amp; customizations</span>
          <button class="button small" @click=${() => reload("homeassistant", "reload_core_config", "Core configuration")}>
            Reload
          </button>
        </div>
        ${items.map(
          (item) => html`
            <div class="item">
              <span>${item.label}</span>
              <button class="button small" @click=${() => reload(item.domain, item.service, item.label)}>
                Reload
              </button>
            </div>
          `,
        )}
      </hc-dialog>
    `;
  }
}

@customElement("hc-about-dialog")
export class HcAboutDialog extends LitElement {
  static styles = [
    sharedStyles,
    css`
      dl {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 6px 16px;
        margin: 0 0 16px;
      }
      dt {
        color: var(--secondary-text-color);
      }
      dd {
        margin: 0;
        overflow-wrap: anywhere;
      }
      kbd {
        padding: 1px 6px;
        border: 1px solid var(--divider-color);
        border-radius: 4px;
        font-family: var(--ha-font-family-code);
        font-size: 12px;
      }
      h3 {
        margin: 16px 0 8px;
        font-size: 14px;
        font-weight: 500;
        color: var(--primary-color);
      }
    `,
  ];

  render() {
    const config = workspace.config;
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
    const shortcuts: [string, string][] = [
      [`${mod}+S`, "Save"],
      [`${mod}+P`, "Open file by name"],
      ["F1", "Command palette"],
      [`${mod}+Shift+F`, "Search in files"],
      [`${mod}+F`, "Find and replace in file"],
      [`${mod}+G`, "Go to line"],
      [`${mod}+/`, "Toggle comment"],
      [`${mod}+B`, "Toggle side panel"],
      [`${mod}+J`, "Toggle bottom panel"],
      ["Alt+W", "Close tab"],
      [`${mod}+Space`, "Completion"],
    ];
    return html`
      <hc-dialog heading="About Workbench" size="small">
        <dl>
          <dt>Version</dt>
          <dd>${config?.version}</dd>
          <dt>Base folder</dt>
          <dd class="mono">${config?.basepath}${config?.enforce_basepath ? " (enforced)" : ""}</dd>
          <dt>Home Assistant</dt>
          <dd>
            ${!config?.hass
              ? "Not configured (standalone)"
              : workspace.hass
                ? `${workspace.hass.location_name}, ${workspace.hass.version}`
                : (workspace.hassError ?? "Connecting…")}
          </dd>
          <dt>Your address</dt>
          <dd class="mono">${config?.client_ip}</dd>
        </dl>
        <h3>Keyboard shortcuts</h3>
        <dl>
          ${shortcuts.map(([keys, label]) => html`<dt><kbd>${keys}</kbd></dt><dd>${label}</dd>`)}
        </dl>
      </hc-dialog>
    `;
  }
}

export function openDialog(
  tag: "hc-settings-dialog" | "hc-icon-picker" | "hc-network-dialog" | "hc-reload-dialog" | "hc-about-dialog",
): void {
  if (document.querySelector(tag)) return;
  mount(document.createElement(tag));
}
