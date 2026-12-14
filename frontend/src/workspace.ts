/** Application state and the actions operating on it. */

import type { ReactiveController, ReactiveControllerHost } from "lit";
import {
  ApiError,
  api,
  upload,
  type Config,
  type Entry,
  type GitFile,
  type GitStatus,
  type HassData,
  type Listing,
  type UploadItem,
} from "./api";
import { parseCheckOutput, resolveReportedFile } from "./config-check";
import { loadJson, saveJson, settings } from "./settings";
import { confirmDialog, promptDialog, toast, toastError } from "./ui";
import { basename, debounce, dirname, isImage, isInside, join, relativeTo } from "./util";

export type Eol = "\n" | "\r\n";

export interface Tab {
  path: string;
  name: string;
  kind: "text" | "image";
  /** Content as last read from or written to disk, with \n line endings */
  saved: string;
  version: string;
  dirty: boolean;
  writable: boolean;
  eol: Eol;
  /** Manually selected language, overriding detection */
  language?: string;
}

/** A problem found by Home Assistant's own configuration check. */
export interface CheckProblem {
  severity: "error" | "warning";
  message: string;
  /** Absolute path below the base folder, when the check named a file */
  path?: string;
  line?: number;
  column?: number;
}

export interface ConfigCheck {
  running: boolean;
  /** Null until the first check finished */
  valid: boolean | null;
  problems: CheckProblem[];
  failure?: string;
}

export interface Problem {
  source?: string;
  from: number;
  to: number;
  line: number;
  column: number;
  severity: string;
  message: string;
}

export interface Position {
  line: number;
  column?: number;
  length?: number;
}

/** Implemented by the editor component. */
export interface EditorBridge {
  content(path: string): string | null;
  prepareSave(path: string): void;
  markSaved(path: string, content: string): void;
  replaceContent(path: string, content: string): void;
  rename(from: string, to: string): void;
  drop(path: string): void;
  insert(text: string): void;
  goto(position: Position): void;
  selection(): string;
  focus(): void;
  run(command: string): void;
  refreshLint(): void;
}

export type SidebarView = "files" | "search" | "git" | "hass";
export type BottomView = "problems" | "terminal";
export type HassView = "insert" | "events" | "template";

interface Session {
  root?: string;
  tabs?: string[];
  active?: string | null;
  expanded?: string[];
  sidebar?: SidebarView | null;
  bottom?: BottomView | null;
}

const MAX_RECENT = 15;

class Workspace extends EventTarget {
  config: Config | null = null;
  root = "";
  listings = new Map<string, Listing>();
  expanded = new Set<string>();
  selected: string | null = null;

  tabs: Tab[] = [];
  active: string | null = null;
  recent: string[] = loadJson<string[]>("recent", []);

  git: GitStatus | null = null;
  gitFiles = new Map<string, GitFile>();
  gitDirs = new Set<string>();

  hass: HassData | null = null;
  hassError: string | null = null;
  hassLoading = false;
  secrets: string[] = [];
  yamlFiles: string[] = [];

  sidebar: SidebarView | null = "files";
  bottom: BottomView | null = null;
  hassView: HassView = "insert";
  problems: Problem[] = [];
  configCheck: ConfigCheck = { running: false, valid: null, problems: [] };
  cursor = { line: 1, column: 1, selected: 0 };
  language = "";

  editor: EditorBridge | null = null;
  private pendingGoto: { path: string; position: Position } | null = null;
  private scheduled = false;

  /** Notify subscribers, coalescing multiple changes in one task. */
  changed(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.dispatchEvent(new Event("change"));
    });
  }

  get activeTab(): Tab | null {
    return this.tabs.find((tab) => tab.path === this.active) ?? null;
  }

  get hasDirty(): boolean {
    return this.tabs.some((tab) => tab.dirty);
  }

  /** Path shown to the user: relative to the base path where possible. */
  display(path: string): string {
    if (!this.config) return path;
    return relativeTo(this.config.basepath, path) || basename(path);
  }

  // --- Startup ---------------------------------------------------------------

  async init(): Promise<void> {
    this.config = await api.config();
    const session = settings.value.restoreSession ? loadJson<Session>("session", {}) : {};
    this.root = this.config.basepath;
    if (session.root && (!this.config.enforce_basepath || isInside(this.root, session.root))) {
      this.root = session.root;
    }
    if (session.sidebar !== undefined) this.sidebar = session.sidebar;
    if (session.bottom !== undefined) this.bottom = session.bottom;
    // Older sessions may name a view that has moved to the sidebar
    if (this.bottom !== "problems" && this.bottom !== "terminal") this.bottom = null;
    if (this.bottom === "terminal" && !this.config.exec) this.bottom = null;
    try {
      await this.loadDir(this.root);
    } catch {
      this.root = this.config.basepath;
      await this.loadDir(this.root);
    }
    for (const path of session.expanded ?? []) {
      this.expanded.add(path);
      this.loadDir(path).catch(() => this.expanded.delete(path));
    }
    this.changed();
    this.refreshGit();
    this.loadHass();
    this.loadCompletionData();

    // ?loadfile= is the link format of the original hass-configurator
    const requested = new URLSearchParams(location.search).get("loadfile");
    for (const path of session.tabs ?? []) {
      await this.openFile(path, undefined, { quiet: true, activate: false });
    }
    if (requested) await this.openFile(requested);
    else if (session.active && this.tabs.some((tab) => tab.path === session.active)) {
      this.activate(session.active);
    } else if (this.tabs.length) this.activate(this.tabs[this.tabs.length - 1].path);
  }

  private persist = debounce(() => {
    saveJson("session", {
      root: this.root,
      tabs: this.tabs.map((tab) => tab.path),
      active: this.active,
      expanded: [...this.expanded],
      sidebar: this.sidebar,
      bottom: this.bottom,
    } satisfies Session);
  }, 300);

  setSidebar(view: SidebarView | null): void {
    this.sidebar = view;
    this.persist();
    this.changed();
  }

  /** Open the Home Assistant panel of the sidebar on one of its tabs. */
  showHass(view: HassView): void {
    this.hassView = view;
    this.setSidebar("hass");
  }

  setBottom(view: BottomView | null): void {
    this.bottom = view;
    this.persist();
    this.changed();
  }

  // --- File tree -------------------------------------------------------------

  async loadDir(path: string): Promise<Listing> {
    const listing = await api.list(path);
    this.listings.set(listing.path, listing);
    this.changed();
    return listing;
  }

  async toggleDir(path: string): Promise<void> {
    if (this.expanded.has(path)) {
      this.expanded.delete(path);
    } else {
      this.expanded.add(path);
      if (!this.listings.has(path)) {
        try {
          await this.loadDir(path);
        } catch (error) {
          this.expanded.delete(path);
          toastError(error);
        }
      }
    }
    this.persist();
    this.changed();
  }

  async setRoot(path: string): Promise<void> {
    try {
      await this.loadDir(path);
      this.root = path;
      this.persist();
      this.refreshGit();
    } catch (error) {
      toastError(error);
    }
  }

  async refreshTree(): Promise<void> {
    const paths = [this.root, ...this.expanded];
    await Promise.all(
      paths.map((path) =>
        this.loadDir(path).catch(() => {
          this.listings.delete(path);
          this.expanded.delete(path);
        }),
      ),
    );
    this.refreshGit();
    this.changed();
  }

  private async refreshParent(path: string): Promise<void> {
    const parent = dirname(path);
    if (parent === this.root || this.expanded.has(parent)) {
      await this.loadDir(parent).catch(() => undefined);
    }
    this.refreshGit();
  }

  /** Expand all folders down to a path so it becomes visible. */
  async reveal(path: string): Promise<void> {
    this.selected = path;
    let directory = dirname(path);
    const missing: string[] = [];
    while (isInside(this.root, directory) && directory !== this.root) {
      missing.push(directory);
      directory = dirname(directory);
    }
    for (const item of missing.reverse()) {
      this.expanded.add(item);
      if (!this.listings.has(item)) await this.loadDir(item).catch(() => undefined);
    }
    this.changed();
  }

  // --- Tabs ------------------------------------------------------------------

  async openFile(
    path: string,
    position?: Position,
    options: { quiet?: boolean; activate?: boolean; asText?: boolean } = {},
  ): Promise<void> {
    // On a phone the drawer covers the editor: get it out of the way.
    if (!options.quiet && window.innerWidth < 800) this.setSidebar(null);
    const existing = this.tabs.find((tab) => tab.path === path);
    if (existing && options.asText && existing.kind === "image") {
      await this.closeTab(path, true);
    } else if (existing) {
      this.activate(existing.path, position);
      return;
    }
    let tab: Tab;
    if (isImage(path) && !options.asText) {
      tab = {
        path,
        name: basename(path),
        kind: "image",
        saved: "",
        version: "",
        dirty: false,
        writable: false,
        eol: "\n",
      };
    } else {
      try {
        const file = await api.read(path);
        const eol: Eol = file.content.includes("\r\n") ? "\r\n" : "\n";
        tab = {
          path: file.path,
          name: file.name,
          kind: "text",
          saved: file.content.replace(/\r\n?/g, "\n"),
          version: file.version,
          dirty: false,
          writable: file.writable,
          eol,
        };
      } catch (error) {
        if (options.quiet) return;
        if (error instanceof ApiError && (error.status === 415 || error.status === 413)) {
          toast(`${basename(path)}: ${error.message}`, {
            action: { label: "Download", run: () => this.download(path) },
          });
        } else {
          toastError(error, basename(path));
        }
        return;
      }
    }
    // The file may have been opened twice concurrently
    if (this.tabs.some((item) => item.path === tab.path)) return;
    this.tabs = [...this.tabs, tab];
    this.recent = [tab.path, ...this.recent.filter((item) => item !== tab.path)].slice(
      0,
      MAX_RECENT,
    );
    saveJson("recent", this.recent);
    if (options.activate === false) {
      this.persist();
      this.changed();
    } else {
      this.activate(tab.path, position);
    }
  }

  activate(path: string, position?: Position): void {
    this.active = path;
    this.selected = path;
    this.problems = [];
    if (position) this.pendingGoto = { path, position };
    this.persist();
    this.changed();
  }

  /** Called by the editor once the document of a tab is displayed. */
  takePendingGoto(path: string): Position | null {
    if (this.pendingGoto?.path !== path) return null;
    const { position } = this.pendingGoto;
    this.pendingGoto = null;
    return position;
  }

  setDirty(path: string, dirty: boolean): void {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab || tab.dirty === dirty) return;
    tab.dirty = dirty;
    this.tabs = [...this.tabs];
    this.changed();
  }

  async closeTab(path: string, force = false): Promise<boolean> {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab) return true;
    if (tab.dirty && !force) {
      const answer = await confirmDialog({
        title: `Save changes to ${tab.name}?`,
        text: "Your changes will be lost if you do not save them.",
        confirmText: "Save",
        alternative: "Don't save",
      });
      if (answer === false) return false;
      if (answer === true && !(await this.save(path))) return false;
    }
    const index = this.tabs.indexOf(tab);
    this.tabs = this.tabs.filter((item) => item !== tab);
    this.editor?.drop(path);
    if (this.active === path) {
      const next = this.tabs[index] ?? this.tabs[index - 1] ?? null;
      this.active = next?.path ?? null;
      this.problems = [];
    }
    this.persist();
    this.changed();
    return true;
  }

  async closeTabs(paths: string[]): Promise<void> {
    for (const path of paths) {
      if (!(await this.closeTab(path))) return;
    }
  }

  moveTab(path: string, before: string | null): void {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab || path === before) return;
    const rest = this.tabs.filter((item) => item !== tab);
    const index = before ? rest.findIndex((item) => item.path === before) : -1;
    rest.splice(index < 0 ? rest.length : index, 0, tab);
    this.tabs = rest;
    this.persist();
    this.changed();
  }

  // --- Saving ----------------------------------------------------------------

  async save(path: string | null = this.active): Promise<boolean> {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab || tab.kind !== "text" || !this.editor) return false;
    if (settings.value.confirmSave) {
      const confirmed = await confirmDialog({
        title: "Save file?",
        text: this.display(tab.path),
        confirmText: "Save",
      });
      if (confirmed !== true) return false;
    }
    this.editor.prepareSave(tab.path);
    const content = this.editor.content(tab.path) ?? tab.saved;
    const data = tab.eol === "\n" ? content : content.replace(/\n/g, tab.eol);
    try {
      let result;
      try {
        result = await api.write(tab.path, data, tab.version || undefined);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) throw error;
        const answer = await confirmDialog({
          title: "File changed on disk",
          text: `${tab.name} has been modified outside of the editor since you opened it.`,
          confirmText: "Overwrite",
          destructive: true,
          alternative: "Compare",
        });
        if (answer === "alternative") this.compareWithDisk(tab.path);
        if (answer !== true) return false;
        result = await api.write(tab.path, data);
      }
      tab.version = result.version;
      tab.saved = content;
      tab.dirty = false;
      tab.writable = true;
      this.tabs = [...this.tabs];
      this.editor.markSaved(tab.path, content);
      this.changed();
      this.refreshParent(tab.path);
      if (basename(tab.path) === "secrets.yaml") this.loadCompletionData();
      if (settings.value.checkOnSave && /\.ya?ml$/i.test(tab.path)) this.scheduleConfigCheck();
      toast(`Saved ${tab.name}`, { duration: 1500 });
      return true;
    } catch (error) {
      toastError(error, `Unable to save ${tab.name}`);
      return false;
    }
  }

  // --- Home Assistant configuration check -------------------------------------

  private checkQueued = false;
  private scheduleConfigCheck = debounce(() => {
    if (this.config?.hass) this.checkConfig().catch(() => undefined);
  }, 400);

  /**
   * Let Home Assistant validate the saved configuration. A request made while
   * a check runs is answered by one more run afterwards.
   */
  async checkConfig(): Promise<ConfigCheck> {
    if (this.configCheck.running) {
      this.checkQueued = true;
      return this.configCheck;
    }
    this.configCheck = { ...this.configCheck, running: true };
    this.changed();
    try {
      const result = await api.checkConfig();
      const base = this.config?.basepath ?? "";
      const problems = [
        ...parseCheckOutput(result.errors, "error"),
        ...parseCheckOutput(result.warnings, "warning"),
      ].map(({ file, ...problem }): CheckProblem => ({
        ...problem,
        path: file ? resolveReportedFile(file, base, this.hass?.config_dir) : undefined,
      }));
      this.configCheck = { running: false, valid: result.valid, problems };
    } catch (error) {
      this.configCheck = {
        running: false,
        valid: null,
        problems: [],
        failure: error instanceof Error ? error.message : String(error),
      };
    }
    this.changed();
    this.editor?.refreshLint();
    if (this.checkQueued) {
      this.checkQueued = false;
      return this.checkConfig();
    }
    return this.configCheck;
  }

  async saveAll(): Promise<void> {
    for (const tab of this.tabs.filter((item) => item.dirty)) await this.save(tab.path);
  }

  async revert(path: string | null = this.active): Promise<void> {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab || tab.kind !== "text") return;
    if (tab.dirty) {
      const confirmed = await confirmDialog({
        title: `Reload ${tab.name}?`,
        text: "Unsaved changes will be discarded.",
        confirmText: "Reload",
        destructive: true,
      });
      if (confirmed !== true) return;
    }
    await this.reloadFromDisk(tab);
  }

  private async reloadFromDisk(tab: Tab): Promise<void> {
    try {
      const file = await api.read(tab.path);
      tab.saved = file.content.replace(/\r\n?/g, "\n");
      tab.version = file.version;
      tab.eol = file.content.includes("\r\n") ? "\r\n" : "\n";
      tab.dirty = false;
      tab.writable = file.writable;
      this.tabs = [...this.tabs];
      this.editor?.replaceContent(tab.path, tab.saved);
      this.changed();
    } catch (error) {
      toastError(error, tab.name);
    }
  }

  /** Pick up changes made by other programs to the file being edited. */
  async checkExternalChange(): Promise<void> {
    const tab = this.activeTab;
    if (!tab || tab.kind !== "text" || !tab.version) return;
    let file;
    try {
      file = await api.read(tab.path);
    } catch {
      return;
    }
    if (file.version === tab.version || this.activeTab !== tab) return;
    if (!tab.dirty) {
      await this.reloadFromDisk(tab);
      toast(`${tab.name} changed on disk and was reloaded`, { duration: 2500 });
    } else {
      // Avoid nagging again until the next change
      tab.version = file.version;
      toast(`${tab.name} changed on disk`, {
        duration: 8000,
        action: { label: "Compare", run: () => this.compareWithDisk(tab.path) },
      });
    }
  }

  async compareWithDisk(path: string): Promise<void> {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab) return;
    try {
      const file = await api.read(path);
      const { openDiff } = await import("./components/diff-dialog");
      openDiff({
        title: tab.name,
        original: file.content.replace(/\r\n?/g, "\n"),
        modified: this.editor?.content(path) ?? tab.saved,
        originalLabel: "On disk",
        modifiedLabel: "Editor",
        path,
      });
    } catch (error) {
      toastError(error);
    }
  }

  async compareWithHead(path: string): Promise<void> {
    try {
      const [head, { openDiff }] = await Promise.all([
        api.gitShow(path),
        import("./components/diff-dialog"),
      ]);
      const tab = this.tabs.find((item) => item.path === path);
      let current = tab ? (this.editor?.content(path) ?? tab.saved) : null;
      if (current === null) {
        current = await api
          .read(path)
          .then((file) => file.content.replace(/\r\n?/g, "\n"))
          .catch(() => "");
      }
      openDiff({
        title: basename(path),
        original: head.content ?? "",
        modified: current,
        originalLabel: head.tracked ? "Last commit" : "Not in last commit",
        modifiedLabel: tab?.dirty ? "Editor (unsaved)" : "Working copy",
        path,
      });
    } catch (error) {
      toastError(error);
    }
  }

  // --- File operations -------------------------------------------------------

  private validateName = (value: string): string | null => {
    if (value.includes("\0")) return "Invalid name";
    if (value === "." || value === "..") return "Invalid name";
    return null;
  };

  async createEntry(directory: string, type: "file" | "dir"): Promise<void> {
    const name = await promptDialog({
      title: type === "file" ? "New file" : "New folder",
      label: `Name, created in ${this.display(directory) || "/"}`,
      confirmText: "Create",
      placeholder: type === "file" ? "example.yaml" : "",
      validate: this.validateName,
    });
    if (!name) return;
    try {
      // "a/b.yaml" creates the folders on the way
      const parts = name.split("/").filter(Boolean);
      let current = directory;
      for (const part of parts.slice(0, -1)) {
        current = join(current, part);
        await api.create(current, "dir").catch((error) => {
          if (!(error instanceof ApiError) || error.status !== 409) throw error;
        });
      }
      const created = await api.create(join(current, parts[parts.length - 1]), type);
      this.expanded.add(directory);
      await this.refreshTree();
      await this.reveal(created.path);
      if (type === "file") await this.openFile(created.path);
    } catch (error) {
      toastError(error);
    }
  }

  private retarget(from: string, to: string): void {
    for (const tab of this.tabs) {
      if (!isInside(from, tab.path)) continue;
      const next = to + tab.path.slice(from.length);
      this.editor?.rename(tab.path, next);
      if (this.active === tab.path) this.active = next;
      tab.path = next;
      tab.name = basename(next);
    }
    this.tabs = [...this.tabs];
    this.recent = this.recent.map((item) =>
      isInside(from, item) ? to + item.slice(from.length) : item,
    );
    for (const path of [...this.expanded]) {
      if (isInside(from, path)) {
        this.expanded.delete(path);
        this.listings.delete(path);
        this.expanded.add(to + path.slice(from.length));
      }
    }
    this.persist();
  }

  async rename(entry: Pick<Entry, "path" | "name">): Promise<void> {
    const name = await promptDialog({
      title: `Rename ${entry.name}`,
      label: "New name",
      value: entry.name,
      confirmText: "Rename",
      selectBaseName: true,
      validate: this.validateName,
    });
    if (!name || name === entry.name) return;
    await this.move(entry.path, join(dirname(entry.path), name));
  }

  async move(path: string, destination: string): Promise<void> {
    if (path === destination) return;
    try {
      const moved = await api.move(path, destination);
      this.retarget(path, moved.path);
      await this.refreshTree();
      this.selected = moved.path;
      this.changed();
    } catch (error) {
      toastError(error);
    }
  }

  async duplicate(entry: Pick<Entry, "path" | "name">): Promise<void> {
    const dot = entry.name.lastIndexOf(".");
    const suggestion =
      dot > 0 ? `${entry.name.slice(0, dot)}_copy${entry.name.slice(dot)}` : `${entry.name}_copy`;
    const name = await promptDialog({
      title: `Duplicate ${entry.name}`,
      label: "Name of the copy",
      value: suggestion,
      confirmText: "Duplicate",
      selectBaseName: true,
      validate: this.validateName,
    });
    if (!name) return;
    try {
      const copy = await api.copy(entry.path, join(dirname(entry.path), name));
      await this.refreshTree();
      this.selected = copy.path;
      this.changed();
    } catch (error) {
      toastError(error);
    }
  }

  async remove(entry: Pick<Entry, "path" | "name" | "type">): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Delete ${entry.name}?`,
      text:
        entry.type === "dir"
          ? "The folder and everything in it will be permanently deleted."
          : "The file will be permanently deleted.",
      confirmText: "Delete",
      destructive: true,
    });
    if (confirmed !== true) return;
    try {
      await api.remove(entry.path);
      for (const tab of this.tabs.filter((item) => isInside(entry.path, item.path))) {
        await this.closeTab(tab.path, true);
      }
      this.recent = this.recent.filter((item) => !isInside(entry.path, item));
      saveJson("recent", this.recent);
      for (const path of [...this.expanded]) {
        if (isInside(entry.path, path)) {
          this.expanded.delete(path);
          this.listings.delete(path);
        }
      }
      await this.refreshTree();
    } catch (error) {
      toastError(error);
    }
  }

  async uploadFiles(directory: string, files: (File | UploadItem)[]): Promise<void> {
    if (!files.length) return;
    const items = files.map((file) =>
      file instanceof File ? { file, name: file.webkitRelativePath || file.name } : file,
    );
    try {
      try {
        await upload(directory, items);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) throw error;
        const confirmed = await confirmDialog({
          title: "Replace existing files?",
          text: error.message,
          confirmText: "Replace",
          destructive: true,
        });
        if (confirmed !== true) return;
        await upload(directory, items, true);
      }
      toast(items.length === 1 ? `Uploaded ${items[0].name}` : `Uploaded ${items.length} files`);
      this.expanded.add(directory);
      await this.refreshTree();
    } catch (error) {
      toastError(error, "Upload failed");
    }
  }

  pickAndUpload(directory: string, folder = false): void {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.webkitdirectory = folder;
    input.addEventListener("change", () => this.uploadFiles(directory, [...(input.files ?? [])]));
    input.click();
  }

  download(path: string): void {
    const link = document.createElement("a");
    link.href = api.downloadUrl(path);
    link.download = "";
    document.body.append(link);
    link.click();
    link.remove();
  }

  // --- Git -------------------------------------------------------------------

  refreshGit = debounce(async () => {
    if (!this.config?.git) return;
    try {
      this.git = await api.gitStatus(this.root);
    } catch {
      this.git = { repository: false };
    }
    this.gitFiles = new Map((this.git.files ?? []).map((file) => [file.path, file]));
    this.gitDirs = new Set();
    for (const file of this.git.files ?? []) {
      let directory = dirname(file.path);
      while (directory.length > 1 && !this.gitDirs.has(directory)) {
        this.gitDirs.add(directory);
        directory = dirname(directory);
      }
    }
    this.changed();
  }, 250);

  async gitAction(action: string, body: Record<string, unknown> = {}, success?: string) {
    try {
      const result = await api.git(action, { path: this.git?.root ?? this.root, ...body });
      if (success) toast(success);
      return result;
    } catch (error) {
      toastError(error, "Git");
      return null;
    } finally {
      this.refreshGit();
      if (["checkout", "discard", "pull", "stash", "stash_pop"].includes(action)) {
        this.refreshTree();
        this.checkExternalChange();
      }
    }
  }

  // --- Home Assistant --------------------------------------------------------

  async loadHass(): Promise<void> {
    if (!this.config?.hass) return;
    this.hassLoading = true;
    this.changed();
    try {
      this.hass = await api.hass();
      this.hassError = null;
    } catch (error) {
      this.hassError = error instanceof Error ? error.message : String(error);
    }
    this.hassLoading = false;
    this.changed();
  }

  /** Load secret names and YAML file paths used by the editor completion. */
  async loadCompletionData(): Promise<void> {
    if (!this.config) return;
    const base = this.config.basepath;
    api
      .read(join(base, "secrets.yaml"))
      .then((file) => {
        this.secrets = [...file.content.matchAll(/^([A-Za-z0-9_-]+)\s*:/gm)].map(
          (match) => match[1],
        );
      })
      .catch(() => undefined);
    api
      .find(base)
      .then((result) => {
        this.yamlFiles = result.files.filter((file) => /\.ya?ml$/.test(file));
      })
      .catch(() => undefined);
  }
}

export const workspace = new Workspace();

/** Re-render a component whenever the workspace changes. */
export class WorkspaceController implements ReactiveController {
  private listener = () => this.host.requestUpdate();

  constructor(private host: ReactiveControllerHost) {
    host.addController(this);
  }

  hostConnected(): void {
    workspace.addEventListener("change", this.listener);
  }

  hostDisconnected(): void {
    workspace.removeEventListener("change", this.listener);
  }
}
