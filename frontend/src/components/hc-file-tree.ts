/** File browser: a lazily loaded tree of the base path. */

import {
  mdiArrowUp,
  mdiChevronDown,
  mdiChevronRight,
  mdiCodeBraces,
  mdiCodeJson,
  mdiCollapseAllOutline,
  mdiConsole,
  mdiContentCopy,
  mdiContentDuplicate,
  mdiDatabaseOutline,
  mdiDeleteOutline,
  mdiDotsVertical,
  mdiDownload,
  mdiFileDocumentOutline,
  mdiFileImageOutline,
  mdiFileOutline,
  mdiFilePlusOutline,
  mdiFolder,
  mdiFolderOpen,
  mdiFolderPlusOutline,
  mdiKeyVariant,
  mdiLanguageMarkdown,
  mdiLanguagePython,
  mdiOpenInNew,
  mdiRefresh,
  mdiRenameOutline,
  mdiSourceBranch,
  mdiTarget,
  mdiTextBoxOutline,
  mdiCodeTags,
  mdiFolderUploadOutline,
  mdiUpload,
} from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { api, type Entry, type UploadItem } from "../api";
import { settings } from "../settings";
import { sharedStyles } from "../styles/shared";
import { showMenu, toast, type MenuItem } from "../ui";
import { basename, copyText, dirname, extension, formatDate, formatSize, isImage, isInside, join } from "../util";
import { WorkspaceController, workspace } from "../workspace";

interface Row {
  entry: Entry;
  depth: number;
}

const ICONS: Record<string, string> = {
  yaml: mdiCodeBraces,
  yml: mdiCodeBraces,
  json: mdiCodeJson,
  py: mdiLanguagePython,
  md: mdiLanguageMarkdown,
  log: mdiTextBoxOutline,
  txt: mdiFileDocumentOutline,
  db: mdiDatabaseOutline,
  sh: mdiConsole,
};

function iconFor(entry: Entry, open: boolean): string {
  if (entry.type === "dir") return open ? mdiFolderOpen : mdiFolder;
  if (entry.name === "secrets.yaml") return mdiKeyVariant;
  if (isImage(entry.name)) return mdiFileImageOutline;
  return ICONS[extension(entry.name)] ?? mdiFileOutline;
}

export function gitBadge(index: string, worktree: string): { letter: string; kind: string; title: string } {
  if (index === "?" || worktree === "?") return { letter: "U", kind: "untracked", title: "Untracked" };
  if (index === "U" || worktree === "U") return { letter: "!", kind: "conflict", title: "Conflict" };
  if (index === "D" || worktree === "D") return { letter: "D", kind: "deleted", title: "Deleted" };
  if (index === "A") return { letter: "A", kind: "added", title: "Added" };
  if (index === "R") return { letter: "R", kind: "added", title: "Renamed" };
  return { letter: "M", kind: "modified", title: worktree === "." ? "Staged" : "Modified" };
}

/** Read dropped files and folders, keeping paths relative to the drop. */
async function collectDropped(entries: FileSystemEntry[]): Promise<UploadItem[]> {
  const items: UploadItem[] = [];
  const visit = async (entry: FileSystemEntry): Promise<void> => {
    const name = entry.fullPath.replace(/^\/+/, "");
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      items.push({ file, name });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries returns the content in batches until it is empty
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (!batch.length) break;
      for (const child of batch) await visit(child);
    }
  };
  await Promise.all(entries.map(visit));
  return items;
}

@customElement("hc-file-tree")
export class HcFileTree extends LitElement {
  @state() private dropTarget: string | null = null;
  private dragged: string | null = null;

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
      .list {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding-bottom: 24px;
        outline: none;
      }
      .list.drop {
        background: rgba(var(--rgb-primary-color), 0.06);
      }
      .row {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 32px;
        padding-right: 12px;
        cursor: pointer;
        user-select: none;
        white-space: nowrap;
        --icon-size: 18px;
      }
      .row.detailed {
        height: 44px;
      }
      .row:hover {
        background: rgba(var(--rgb-primary-text-color), 0.04);
      }
      .row.selected {
        background: rgba(var(--rgb-primary-color), 0.12);
      }
      .list:focus-visible .row.selected {
        outline: 1px solid var(--primary-color);
        outline-offset: -1px;
      }
      .row.active .name {
        color: var(--primary-color);
        font-weight: 500;
      }
      .row.drop {
        background: rgba(var(--rgb-primary-color), 0.2);
      }
      .chevron {
        width: 18px;
        color: var(--secondary-text-color);
      }
      .icon {
        color: var(--secondary-text-color);
      }
      .row.dir .icon {
        color: var(--primary-color);
      }
      .text {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        line-height: 18px;
      }
      .details {
        font-size: 11px;
        color: var(--secondary-text-color);
      }
      .badge {
        width: 14px;
        font-size: 11px;
        font-weight: 700;
        text-align: center;
      }
      .modified {
        color: var(--warning-color);
      }
      .untracked,
      .added {
        color: var(--success-color);
      }
      .deleted,
      .conflict {
        color: var(--error-color);
      }
      .row.modified .name {
        color: color-mix(in srgb, var(--warning-color) 70%, var(--primary-text-color));
      }
      .row.untracked .name,
      .row.added .name {
        color: color-mix(in srgb, var(--success-color) 80%, var(--primary-text-color));
      }
      .dot {
        width: 6px;
        height: 6px;
        margin: 0 4px;
        border-radius: 50%;
        background: var(--warning-color);
        opacity: 0.8;
      }
      .link {
        font-size: 11px;
        color: var(--secondary-text-color);
      }
    `,
  ];

  private rows(): Row[] {
    const rows: Row[] = [];
    const showHidden = settings.value.showHidden;
    const walk = (directory: string, depth: number) => {
      for (const entry of workspace.listings.get(directory)?.entries ?? []) {
        if (!showHidden && entry.name.startsWith(".")) continue;
        rows.push({ entry, depth });
        if (entry.type === "dir" && workspace.expanded.has(entry.path)) walk(entry.path, depth + 1);
      }
    };
    walk(workspace.root, 0);
    return rows;
  }

  render() {
    const listing = workspace.listings.get(workspace.root);
    const rows = this.rows();
    const detailed = settings.value.showFileDetails;
    const atBase = workspace.root === workspace.config?.basepath;
    return html`
      <header>
        <span class="title ellipsis" title=${workspace.root}>
          ${atBase ? "Files" : basename(workspace.root) || "/"}
        </span>
        ${listing?.parent
          ? html`<button
              class="icon-button small"
              title="Go to parent folder"
              @click=${() => workspace.setRoot(listing.parent!)}
            >
              <hc-icon .path=${mdiArrowUp}></hc-icon>
            </button>`
          : nothing}
        <button
          class="icon-button small"
          title="New file"
          @click=${() => workspace.createEntry(this.targetDirectory(), "file")}
        >
          <hc-icon .path=${mdiFilePlusOutline}></hc-icon>
        </button>
        <button
          class="icon-button small"
          title="New folder"
          @click=${() => workspace.createEntry(this.targetDirectory(), "dir")}
        >
          <hc-icon .path=${mdiFolderPlusOutline}></hc-icon>
        </button>
        <button class="icon-button small" title="More" @click=${this.rootMenu}>
          <hc-icon .path=${mdiDotsVertical}></hc-icon>
        </button>
      </header>
      <div
        class="list ${this.dropTarget === workspace.root ? "drop" : ""}"
        tabindex="0"
        role="tree"
        @keydown=${this.onKey}
        @contextmenu=${(event: MouseEvent) => this.rootMenu(event)}
        @dragover=${(event: DragEvent) => this.onDragOver(event, workspace.root)}
        @dragleave=${() => (this.dropTarget = null)}
        @drop=${(event: DragEvent) => this.onDrop(event, workspace.root)}
      >
        ${rows.length === 0 && listing
          ? html`<div class="empty">This folder is empty</div>`
          : nothing}
        ${repeat(
          rows,
          (row) => row.entry.path,
          ({ entry, depth }) => {
            const open = workspace.expanded.has(entry.path);
            const git = workspace.gitFiles.get(entry.path);
            const badge = git ? gitBadge(git.index, git.worktree) : null;
            const target = entry.type === "dir" ? entry.path : dirname(entry.path);
            return html`
              <div
                class="row ${entry.type} ${badge?.kind ?? ""} ${detailed ? "detailed" : ""}
                  ${workspace.selected === entry.path ? "selected" : ""}
                  ${workspace.active === entry.path ? "active" : ""}
                  ${this.dropTarget === entry.path ? "drop" : ""}"
                role="treeitem"
                style="padding-left: ${8 + depth * 16}px"
                draggable="true"
                title=${detailed ? entry.path : `${entry.path}\n${formatSize(entry.size)} · ${formatDate(entry.modified)}`}
                @click=${() => this.activate(entry)}
                @contextmenu=${(event: MouseEvent) => this.entryMenu(event, entry)}
                @dragstart=${(event: DragEvent) => {
                  this.dragged = entry.path;
                  event.dataTransfer!.effectAllowed = "move";
                  event.dataTransfer!.setData("text/plain", workspace.display(entry.path));
                }}
                @dragend=${() => ((this.dragged = null), (this.dropTarget = null))}
                @dragover=${(event: DragEvent) =>
                  entry.type === "dir" && this.onDragOver(event, entry.path)}
                @drop=${(event: DragEvent) => this.onDrop(event, target)}
              >
                <hc-icon
                  class="chevron"
                  .path=${entry.type === "dir" ? (open ? mdiChevronDown : mdiChevronRight) : ""}
                ></hc-icon>
                <hc-icon class="icon" .path=${iconFor(entry, open)}></hc-icon>
                <span class="text">
                  <span class="name ellipsis">${entry.name}</span>
                  ${detailed
                    ? html`<span class="details ellipsis">
                        ${entry.type === "file" ? `${formatSize(entry.size)} · ` : ""}${formatDate(
                          entry.modified,
                        )}
                      </span>`
                    : nothing}
                </span>
                ${entry.link ? html`<span class="link" title="Symbolic link">link</span>` : nothing}
                ${badge
                  ? html`<span class="badge ${badge.kind}" title=${badge.title}>${badge.letter}</span>`
                  : entry.type === "dir" && workspace.gitDirs.has(entry.path)
                    ? html`<span class="dot" title="Contains changes"></span>`
                    : nothing}
              </div>
            `;
          },
        )}
      </div>
    `;
  }

  updated() {
    this.renderRoot.querySelector(".row.selected")?.scrollIntoView({ block: "nearest" });
  }

  /** Directory new entries are created in: the selected folder or its parent. */
  private targetDirectory(): string {
    const selected = workspace.selected;
    if (!selected || !isInside(workspace.root, selected)) return workspace.root;
    const parent = workspace.listings.get(dirname(selected));
    const entry = parent?.entries.find((item) => item.path === selected);
    if (entry?.type === "dir") return entry.path;
    return entry ? dirname(selected) : workspace.root;
  }

  private activate(entry: Entry) {
    workspace.selected = entry.path;
    if (entry.type === "dir") workspace.toggleDir(entry.path);
    else workspace.openFile(entry.path);
    workspace.changed();
  }

  private onKey(event: KeyboardEvent) {
    const rows = this.rows();
    const index = rows.findIndex((row) => row.entry.path === workspace.selected);
    const current = rows[index]?.entry;
    const select = (row?: Row) => {
      if (!row) return;
      workspace.selected = row.entry.path;
      workspace.changed();
    };
    switch (event.key) {
      case "ArrowDown":
        select(rows[Math.min(index + 1, rows.length - 1)]);
        break;
      case "ArrowUp":
        select(rows[Math.max(index - 1, 0)]);
        break;
      case "ArrowRight":
        if (current?.type === "dir" && !workspace.expanded.has(current.path)) {
          workspace.toggleDir(current.path);
        } else select(rows[index + 1]);
        break;
      case "ArrowLeft":
        if (current?.type === "dir" && workspace.expanded.has(current.path)) {
          workspace.toggleDir(current.path);
        } else if (current) {
          select(rows.find((row) => row.entry.path === dirname(current.path)));
        }
        break;
      case "Enter":
        if (current) this.activate(current);
        break;
      case "F2":
        if (current) workspace.rename(current);
        break;
      case "Delete":
        if (current) workspace.remove(current);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  private onDragOver(event: DragEvent, directory: string) {
    const external = event.dataTransfer?.types.includes("Files");
    if (!external && !this.dragged) return;
    if (this.dragged && (isInside(this.dragged, directory) || dirname(this.dragged) === directory)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer!.dropEffect = external ? "copy" : "move";
    this.dropTarget = directory;
  }

  private onDrop(event: DragEvent, directory: string) {
    event.preventDefault();
    event.stopPropagation();
    const target = this.dropTarget;
    this.dropTarget = null;
    const entries = [...(event.dataTransfer?.items ?? [])]
      .map((item) => item.webkitGetAsEntry?.())
      .filter((entry): entry is FileSystemEntry => !!entry);
    const files = [...(event.dataTransfer?.files ?? [])];
    if (entries.some((entry) => entry.isDirectory)) {
      // Entries must be read before the event handler returns
      collectDropped(entries).then((items) => workspace.uploadFiles(directory, items));
    } else if (files.length) {
      workspace.uploadFiles(directory, files);
    } else if (this.dragged && target) {
      workspace.move(this.dragged, join(target, basename(this.dragged)));
    }
    this.dragged = null;
  }

  private rootMenu(event: MouseEvent) {
    event.stopPropagation();
    const root = workspace.root;
    const items: MenuItem[] = [
      { label: "New file", icon: mdiFilePlusOutline, action: () => workspace.createEntry(root, "file") },
      { label: "New folder", icon: mdiFolderPlusOutline, action: () => workspace.createEntry(root, "dir") },
      { label: "Upload files", icon: mdiUpload, action: () => workspace.pickAndUpload(root) },
      { label: "Upload folder", icon: mdiFolderUploadOutline, action: () => workspace.pickAndUpload(root, true) },
      { label: "Download as zip", icon: mdiDownload, action: () => workspace.download(root) },
      { divider: true },
      { label: "Refresh", icon: mdiRefresh, action: () => workspace.refreshTree() },
      {
        label: "Collapse all",
        icon: mdiCollapseAllOutline,
        action: () => {
          workspace.expanded.clear();
          workspace.changed();
        },
      },
      {
        label: "Hidden files",
        checked: settings.value.showHidden,
        action: () => settings.update({ showHidden: !settings.value.showHidden }),
      },
      {
        label: "File details",
        checked: settings.value.showFileDetails,
        action: () => settings.update({ showFileDetails: !settings.value.showFileDetails }),
      },
    ];
    if (workspace.config && root !== workspace.config.basepath) {
      items.push({
        label: "Back to base folder",
        icon: mdiTarget,
        action: () => workspace.setRoot(workspace.config!.basepath),
      });
    }
    if (workspace.config?.git && workspace.git && !workspace.git.repository) {
      items.push({ divider: true });
      items.push({
        label: "Initialize Git repository",
        icon: mdiSourceBranch,
        action: () => workspace.gitAction("init", { path: root }, "Repository initialized"),
      });
    }
    showMenu(event.type === "contextmenu" ? event : (event.currentTarget as HTMLElement), items);
  }

  private entryMenu(event: MouseEvent, entry: Entry) {
    event.stopPropagation();
    workspace.selected = entry.path;
    workspace.changed();
    const directory = entry.type === "dir";
    const relative = workspace.display(entry.path);
    const items: MenuItem[] = [];
    if (directory) {
      items.push(
        { label: "New file", icon: mdiFilePlusOutline, action: () => workspace.createEntry(entry.path, "file") },
        { label: "New folder", icon: mdiFolderPlusOutline, action: () => workspace.createEntry(entry.path, "dir") },
        { label: "Upload files", icon: mdiUpload, action: () => workspace.pickAndUpload(entry.path) },
        {
          label: "Upload folder",
          icon: mdiFolderUploadOutline,
          action: () => workspace.pickAndUpload(entry.path, true),
        },
        { divider: true },
      );
    } else {
      items.push({
        label: "Open in new browser tab",
        icon: mdiOpenInNew,
        action: () => {
          const url = isImage(entry.path)
            ? api.rawUrl(entry.path)
            : `${location.pathname}?loadfile=${encodeURIComponent(entry.path)}`;
          window.open(url, "_blank", "noopener");
        },
      });
      if (extension(entry.path) === "svg") {
        items.push({
          label: "Edit as text",
          icon: mdiCodeTags,
          action: () => workspace.openFile(entry.path, undefined, { asText: true }),
        });
      }
    }
    items.push(
      { label: "Rename", icon: mdiRenameOutline, shortcut: "F2", action: () => workspace.rename(entry) },
      { label: "Duplicate", icon: mdiContentDuplicate, action: () => workspace.duplicate(entry) },
      {
        label: directory ? "Download as zip" : "Download",
        icon: mdiDownload,
        action: () => workspace.download(entry.path),
      },
      { divider: true },
      {
        label: "Copy path",
        icon: mdiContentCopy,
        action: async () => (await copyText(entry.path)) && toast("Path copied"),
      },
      {
        label: "Copy relative path",
        action: async () => (await copyText(relative)) && toast("Path copied"),
      },
      {
        label: "Insert path into editor",
        disabled: !workspace.activeTab || workspace.activeTab.kind !== "text",
        action: () => {
          const active = workspace.activeTab!;
          // Paths in !include are relative to the including file
          const base = dirname(active.path);
          workspace.editor?.insert(
            isInside(base, entry.path) ? entry.path.slice(base.length + 1) : relative,
          );
        },
      },
    );
    if (directory && !workspace.config?.enforce_basepath) {
      items.push({ label: "Open as tree root", icon: mdiTarget, action: () => workspace.setRoot(entry.path) });
    }
    if (workspace.git?.repository && !directory) {
      items.push({
        label: "Compare with last commit",
        icon: mdiSourceBranch,
        action: () => workspace.compareWithHead(entry.path),
      });
    }
    items.push(
      { divider: true },
      { label: "Delete", icon: mdiDeleteOutline, danger: true, shortcut: "Del", action: () => workspace.remove(entry) },
    );
    showMenu(event, items);
  }
}
