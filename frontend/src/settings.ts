/** User preferences, stored in the browser. */

export interface Settings {
  theme: "auto" | "light" | "dark";
  fontSize: number;
  tabSize: number;
  useTabs: boolean;
  wordWrap: boolean;
  lineNumbers: boolean;
  foldGutter: boolean;
  showInvisibles: boolean;
  highlightActiveLine: boolean;
  highlightSelectionMatches: boolean;
  indentGuides: boolean;
  closeBrackets: boolean;
  keymap: "default" | "vim" | "emacs";
  lint: boolean;
  checkOnSave: boolean;
  autocomplete: boolean;
  trimTrailingWhitespace: boolean;
  insertFinalNewline: boolean;
  confirmSave: boolean;
  showFileDetails: boolean;
  showHidden: boolean;
  restoreSession: boolean;
  gitName: string;
  gitEmail: string;
  sidebarWidth: number;
  bottomHeight: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "auto",
  fontSize: 14,
  tabSize: 2,
  useTabs: false,
  wordWrap: false,
  lineNumbers: true,
  foldGutter: true,
  showInvisibles: false,
  highlightActiveLine: true,
  highlightSelectionMatches: true,
  indentGuides: true,
  closeBrackets: true,
  keymap: "default",
  lint: true,
  checkOnSave: true,
  autocomplete: true,
  trimTrailingWhitespace: false,
  insertFinalNewline: true,
  confirmSave: false,
  showFileDetails: false,
  showHidden: false,
  restoreSession: true,
  gitName: "",
  gitEmail: "",
  sidebarWidth: 300,
  bottomHeight: 260,
};

const PREFIX = "ha-workbench:";

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable (private mode, blocked in an iframe)
  }
}

type Listener = (settings: Settings) => void;

class SettingsStore {
  value: Settings = { ...DEFAULT_SETTINGS, ...loadJson<Partial<Settings>>("settings", {}) };
  private listeners = new Set<Listener>();

  update(patch: Partial<Settings>): void {
    this.value = { ...this.value, ...patch };
    saveJson("settings", this.value);
    for (const listener of this.listeners) listener(this.value);
  }

  reset(): void {
    this.update({ ...DEFAULT_SETTINGS });
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const settings = new SettingsStore();
