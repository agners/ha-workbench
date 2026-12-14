/** Commands available from the palette, menus and keyboard shortcuts. */

import { checkConfig, restart } from "./hass-actions";
import { settings } from "./settings";
import { uuid } from "./util";
import { workspace } from "./workspace";
import { openDialog } from "./components/dialogs";

export interface Command {
  id: string;
  label: string;
  shortcut?: string;
  when?: () => boolean;
  run: () => void;
}

const hasText = () => workspace.activeTab?.kind === "text";
const hasHass = () => !!workspace.config?.hass;
const editor = (command: string) => () => workspace.editor?.run(command);

export function isMac(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}

export function commands(): Command[] {
  const list: Command[] = [
    { id: "save", label: "File: Save", shortcut: "Mod+S", when: hasText, run: () => workspace.save() },
    { id: "saveAll", label: "File: Save all", when: () => workspace.hasDirty, run: () => workspace.saveAll() },
    { id: "revert", label: "File: Reload from disk", when: hasText, run: () => workspace.revert() },
    {
      id: "close",
      label: "File: Close tab",
      shortcut: "Alt+W",
      when: () => !!workspace.active,
      run: () => workspace.active && workspace.closeTab(workspace.active),
    },
    {
      id: "newFile",
      label: "File: New file",
      run: () => workspace.createEntry(workspace.root, "file"),
    },
    {
      id: "newFolder",
      label: "File: New folder",
      run: () => workspace.createEntry(workspace.root, "dir"),
    },
    { id: "upload", label: "File: Upload files", run: () => workspace.pickAndUpload(workspace.root) },
    {
      id: "download",
      label: "File: Download",
      when: () => !!workspace.active,
      run: () => workspace.active && workspace.download(workspace.active),
    },
    {
      id: "compareHead",
      label: "Git: Compare with last commit",
      when: () => hasText() && !!workspace.git?.repository,
      run: () => workspace.active && workspace.compareWithHead(workspace.active),
    },
    {
      id: "compareDisk",
      label: "File: Compare with version on disk",
      when: () => !!workspace.activeTab?.dirty,
      run: () => workspace.active && workspace.compareWithDisk(workspace.active),
    },
    { id: "find", label: "Edit: Find and replace", shortcut: "Mod+F", when: hasText, run: editor("find") },
    { id: "gotoLine", label: "Edit: Go to line", shortcut: "Mod+G", when: hasText, run: editor("gotoLine") },
    { id: "comment", label: "Edit: Toggle comment", shortcut: "Mod+/", when: hasText, run: editor("toggleComment") },
    { id: "foldAll", label: "Edit: Fold all", when: hasText, run: editor("foldAll") },
    { id: "unfoldAll", label: "Edit: Unfold all", when: hasText, run: editor("unfoldAll") },
    {
      id: "uuid",
      label: "Edit: Insert generated UUID",
      when: hasText,
      run: () => workspace.editor?.insert(uuid()),
    },
    { id: "icons", label: "Edit: Insert icon", run: () => openDialog("hc-icon-picker") },
    {
      id: "wrap",
      label: "View: Toggle word wrap",
      run: () => settings.update({ wordWrap: !settings.value.wordWrap }),
    },
    {
      id: "whitespace",
      label: "View: Toggle whitespace",
      run: () => settings.update({ showInvisibles: !settings.value.showInvisibles }),
    },
    {
      id: "theme",
      label: "View: Toggle dark theme",
      run: () => {
        const dark = document.documentElement.dataset.theme === "dark";
        settings.update({ theme: dark ? "light" : "dark" });
      },
    },
    {
      id: "sidebar",
      label: "View: Toggle side panel",
      shortcut: "Mod+B",
      run: () => workspace.setSidebar(workspace.sidebar ? null : "files"),
    },
    {
      id: "bottom",
      label: "View: Toggle bottom panel",
      shortcut: "Mod+J",
      run: () => workspace.setBottom(workspace.bottom ? null : "problems"),
    },
    { id: "files", label: "View: Files", run: () => workspace.setSidebar("files") },
    { id: "search", label: "View: Search in files", shortcut: "Mod+Shift+F", run: () => workspace.setSidebar("search") },
    {
      id: "git",
      label: "View: Git",
      when: () => !!workspace.config?.git,
      run: () => workspace.setSidebar("git"),
    },
    { id: "problems", label: "View: Problems", run: () => workspace.setBottom("problems") },
    {
      id: "terminal",
      label: "View: Terminal",
      shortcut: "Ctrl+`",
      when: () => !!workspace.config?.exec,
      run: () => workspace.setBottom("terminal"),
    },
    { id: "hassPanel", label: "Home Assistant: Entities and actions", when: hasHass, run: () => workspace.showHass("insert") },
    { id: "events", label: "Home Assistant: Observe events", when: hasHass, run: () => workspace.showHass("events") },
    { id: "template", label: "Home Assistant: Template tester", when: hasHass, run: () => workspace.showHass("template") },
    { id: "check", label: "Home Assistant: Check configuration", when: hasHass, run: () => checkConfig() },
    { id: "reload", label: "Home Assistant: Reload configuration", when: hasHass, run: () => openDialog("hc-reload-dialog") },
    { id: "restart", label: "Home Assistant: Restart", when: hasHass, run: () => restart() },
    { id: "settings", label: "Settings", run: () => openDialog("hc-settings-dialog") },
    { id: "network", label: "Network access", run: () => openDialog("hc-network-dialog") },
    { id: "about", label: "About and keyboard shortcuts", run: () => openDialog("hc-about-dialog") },
  ];
  return list.filter((command) => !command.when || command.when());
}

export function formatShortcut(shortcut: string): string {
  return shortcut.replace("Mod", isMac() ? "⌘" : "Ctrl");
}
