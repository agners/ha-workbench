/** Source control: changes, staging, commits, branches and remotes. */

import {
  mdiArrowDown,
  mdiArrowUp,
  mdiCheck,
  mdiDotsVertical,
  mdiHistory,
  mdiMinus,
  mdiPlus,
  mdiRefresh,
  mdiSourceBranch,
  mdiUndoVariant,
} from "@mdi/js";
import { LitElement, css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { api, type GitCommit, type GitFile } from "../api";
import { settings } from "../settings";
import { sharedStyles } from "../styles/shared";
import { alertDialog, confirmDialog, promptDialog, showMenu, toastError } from "../ui";
import { basename, dirname } from "../util";
import { WorkspaceController, workspace } from "../workspace";
import { gitBadge } from "./hc-file-tree";

@customElement("hc-git-panel")
export class HcGitPanel extends LitElement {
  @state() private message = "";
  @state() private busy = false;
  @state() private commits: GitCommit[] | null = null;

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
      .branch {
        display: flex;
        align-items: center;
        gap: 4px;
        margin: 0 12px 8px;
      }
      .branch .button {
        min-width: 0;
        flex-shrink: 1;
      }
      .sync {
        margin-left: auto;
        display: flex;
        align-items: center;
        gap: 2px;
        font-size: 12px;
        color: var(--secondary-text-color);
        --icon-size: 14px;
      }
      .commit {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 0 12px 12px;
      }
      .commit textarea {
        font-family: inherit;
        font-size: 14px;
        min-height: 64px;
      }
      .scroll {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding-bottom: 24px;
      }
      .section {
        display: flex;
        align-items: center;
        height: 32px;
        padding: 0 4px 0 16px;
        font-size: 12px;
        font-weight: 500;
        color: var(--secondary-text-color);
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .section span {
        flex: 1;
      }
      .file {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 32px;
        padding: 0 4px 0 16px;
        cursor: pointer;
      }
      .file:hover {
        background: rgba(var(--rgb-primary-text-color), 0.04);
      }
      .file .actions {
        display: none;
      }
      .file:hover .actions {
        display: flex;
      }
      .name {
        flex: none;
        max-width: 60%;
      }
      .dir {
        flex: 1;
        font-size: 12px;
        color: var(--secondary-text-color);
      }
      .badge {
        width: 20px;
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
      .deleted.name {
        text-decoration: line-through;
      }
      .log {
        padding: 6px 16px;
        border-top: 1px solid var(--divider-color);
      }
      .log .meta {
        font-size: 12px;
        color: var(--secondary-text-color);
      }
    `,
  ];

  render() {
    const git = workspace.git;
    if (!git) return html`<header><span class="title">Git</span></header>`;
    if (!git.repository) {
      return html`
        <header><span class="title">Git</span></header>
        <div class="empty">
          <p>This folder is not a Git repository yet.</p>
          <button
            class="button filled"
            @click=${() => workspace.gitAction("init", { path: workspace.root }, "Repository initialized")}
          >
            Initialize repository
          </button>
        </div>
      `;
    }
    const files = git.files ?? [];
    const staged = files.filter((file) => file.index !== "." && file.index !== "?");
    const changed = files.filter((file) => file.worktree !== "." || file.index === "?");
    return html`
      <header>
        <span class="title">Git</span>
        <button class="icon-button small" title="Refresh" @click=${() => workspace.refreshGit()}>
          <hc-icon .path=${mdiRefresh}></hc-icon>
        </button>
        <button class="icon-button small" title="More" @click=${this.moreMenu}>
          <hc-icon .path=${mdiDotsVertical}></hc-icon>
        </button>
      </header>
      <div class="branch">
        <button class="button small tonal" title="Switch branch" @click=${this.branchMenu}>
          <hc-icon .path=${mdiSourceBranch}></hc-icon>
          <span class="ellipsis">${git.detached ? "Detached HEAD" : git.branch}</span>
        </button>
        ${git.upstream
          ? html`<span class="sync" title="Commits to push / to pull from ${git.upstream}">
              <hc-icon .path=${mdiArrowUp}></hc-icon>${git.ahead}
              <hc-icon .path=${mdiArrowDown}></hc-icon>${git.behind}
            </span>`
          : nothing}
      </div>
      <div class="commit">
        <textarea
          placeholder="Commit message"
          .value=${this.message}
          @input=${(event: InputEvent) => (this.message = (event.target as HTMLTextAreaElement).value)}
          @keydown=${(event: KeyboardEvent) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) this.commit(staged.length === 0);
          }}
        ></textarea>
        <button
          class="button filled"
          ?disabled=${this.busy || !this.message.trim() || files.length === 0}
          title=${staged.length ? "Commit the staged changes" : "Stage and commit all changes"}
          @click=${() => this.commit(staged.length === 0)}
        >
          <hc-icon .path=${mdiCheck}></hc-icon>
          ${staged.length ? "Commit staged" : "Commit all"}
        </button>
      </div>
      <div class="scroll">
        ${staged.length
          ? html`
              <div class="section">
                <span>Staged (${staged.length})</span>
                <button
                  class="icon-button small"
                  title="Unstage all"
                  @click=${() => workspace.gitAction("unstage")}
                >
                  <hc-icon .path=${mdiMinus}></hc-icon>
                </button>
              </div>
              ${staged.map((file) => this.renderFile(file, true))}
            `
          : nothing}
        <div class="section">
          <span>Changes (${changed.length})</span>
          ${changed.length
            ? html`<button
                class="icon-button small"
                title="Stage all"
                @click=${() => workspace.gitAction("stage")}
              >
                <hc-icon .path=${mdiPlus}></hc-icon>
              </button>`
            : nothing}
        </div>
        ${changed.length
          ? changed.map((file) => this.renderFile(file, false))
          : html`<div class="empty">No changes</div>`}
        ${this.commits
          ? html`
              <div class="section"><span>History</span></div>
              ${this.commits.length === 0 ? html`<div class="empty">No commits yet</div>` : nothing}
              ${this.commits.map(
                (commit) => html`
                  <div class="log">
                    <div class="ellipsis" title=${commit.subject}>${commit.subject}</div>
                    <div class="meta ellipsis">
                      <span class="mono">${commit.short}</span> · ${commit.author} ·
                      ${new Date(commit.date).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </div>
                  </div>
                `,
              )}
            `
          : nothing}
      </div>
    `;
  }

  private renderFile(file: GitFile, staged: boolean) {
    const badge = staged ? gitBadge(file.index, ".") : gitBadge(file.index === "?" ? "?" : ".", file.worktree);
    const deleted = badge.kind === "deleted";
    const directory = dirname(file.relative);
    return html`
      <div
        class="file"
        title="${file.relative} · ${badge.title}"
        @click=${() => (deleted ? this.showDiff(file, staged) : workspace.openFile(file.path))}
      >
        <span class="name ellipsis ${badge.kind}">${basename(file.relative)}</span>
        <span class="dir ellipsis">${directory === "/" || directory === "." ? "" : directory}</span>
        <span class="actions">
          <button
            class="icon-button small"
            title="Show changes"
            @click=${(event: Event) => (event.stopPropagation(), this.showDiff(file, staged))}
          >
            <hc-icon .path=${mdiHistory}></hc-icon>
          </button>
          ${!staged && file.index !== "?"
            ? html`<button
                class="icon-button small"
                title="Discard changes"
                @click=${(event: Event) => (event.stopPropagation(), this.discard(file))}
              >
                <hc-icon .path=${mdiUndoVariant}></hc-icon>
              </button>`
            : nothing}
          <button
            class="icon-button small"
            title=${staged ? "Unstage" : "Stage"}
            @click=${(event: Event) => {
              event.stopPropagation();
              workspace.gitAction(staged ? "unstage" : "stage", { files: [file.path] });
            }}
          >
            <hc-icon .path=${staged ? mdiMinus : mdiPlus}></hc-icon>
          </button>
        </span>
        <span class="badge ${badge.kind}">${badge.letter}</span>
      </div>
    `;
  }

  private async showDiff(file: GitFile, staged: boolean) {
    if (!staged && file.worktree !== "D") {
      workspace.compareWithHead(file.path);
      return;
    }
    try {
      const { diff } = await api.gitDiff(file.path, staged);
      alertDialog(file.relative, html`<pre style="margin: 0; overflow: auto">${diff || "No textual changes"}</pre>`);
    } catch (error) {
      toastError(error);
    }
  }

  private async discard(file: GitFile) {
    const confirmed = await confirmDialog({
      title: `Discard changes in ${basename(file.relative)}?`,
      text: "The file is restored to the last committed version. This cannot be undone.",
      confirmText: "Discard",
      destructive: true,
    });
    if (confirmed === true) await workspace.gitAction("discard", { files: [file.path] });
  }

  private async commit(all: boolean) {
    const message = this.message.trim();
    if (!message || this.busy) return;
    this.busy = true;
    const result = await workspace.gitAction(
      "commit",
      { message, all, name: settings.value.gitName, email: settings.value.gitEmail },
      "Changes committed",
    );
    this.busy = false;
    if (result) {
      this.message = "";
      if (this.commits) this.loadLog();
    }
  }

  private async loadLog() {
    try {
      this.commits = (await api.gitLog(workspace.git?.root)).commits;
    } catch (error) {
      toastError(error);
    }
  }

  private branchMenu(event: Event) {
    const git = workspace.git!;
    showMenu(event.currentTarget as HTMLElement, [
      { heading: "Switch branch" },
      ...(git.branches ?? []).map((branch) => ({
        label: branch,
        checked: branch === git.branch,
        action: () => {
          if (branch !== git.branch) workspace.gitAction("checkout", { branch }, `Switched to ${branch}`);
        },
      })),
      { divider: true },
      {
        label: "New branch…",
        icon: mdiPlus,
        action: async () => {
          const branch = await promptDialog({
            title: "New branch",
            label: "Branch name",
            confirmText: "Create",
            validate: (value) => (/\s|^-/.test(value) ? "Invalid branch name" : null),
          });
          if (branch) workspace.gitAction("branch", { branch }, `Created ${branch}`);
        },
      },
    ]);
  }

  private moreMenu(event: Event) {
    const git = workspace.git!;
    const noRemote = !git.remotes?.length;
    const run = async (action: string, label: string, body: Record<string, unknown> = {}) => {
      const result = await workspace.gitAction(action, body);
      if (result) alertDialog(label, result.output || "Done");
    };
    showMenu(event.currentTarget as HTMLElement, [
      { label: "Push", icon: mdiArrowUp, disabled: noRemote, action: () => run("push", "Push") },
      { label: "Pull", icon: mdiArrowDown, disabled: noRemote, action: () => run("pull", "Pull") },
      { divider: true },
      {
        label: "Stash changes",
        disabled: !git.files?.length,
        action: () => workspace.gitAction("stash", {}, "Changes stashed"),
      },
      {
        label: `Apply stash${git.stashes ? ` (${git.stashes})` : ""}`,
        disabled: !git.stashes,
        action: () => workspace.gitAction("stash_pop", {}, "Stash applied"),
      },
      { divider: true },
      {
        label: this.commits ? "Hide history" : "Show history",
        icon: mdiHistory,
        action: () => (this.commits ? (this.commits = null) : this.loadLog()),
      },
    ]);
  }
}
