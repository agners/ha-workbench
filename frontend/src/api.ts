/** Client for the backend API. All URLs are relative to the page. */

export interface Config {
  version: string;
  basepath: string;
  enforce_basepath: boolean;
  separator: string;
  git: boolean;
  hass: boolean;
  exec: boolean;
  auth: boolean;
  client_ip: string;
  max_file_size: number;
}

export interface Entry {
  name: string;
  path: string;
  type: "dir" | "file";
  size: number;
  modified: number;
  link: boolean;
  writable: boolean;
}

export interface Listing {
  path: string;
  parent: string | null;
  entries: Entry[];
}

export interface FileContent {
  path: string;
  name: string;
  size: number;
  content: string;
  version: string;
  modified: number;
  writable: boolean;
}

export interface WriteResult {
  path: string;
  version: string;
  modified: number;
  size: number;
}

export interface GitFile {
  path: string;
  relative: string;
  index: string;
  worktree: string;
  original: string | null;
}

export interface GitStatus {
  repository: boolean;
  root?: string;
  branch?: string | null;
  detached?: boolean;
  upstream?: string | null;
  ahead?: number;
  behind?: number;
  files?: GitFile[];
  branches?: string[];
  remotes?: string[];
  stashes?: number;
}

export interface GitCommit {
  hash: string;
  short: string;
  author: string;
  date: string;
  subject: string;
}

export interface HassEntity {
  entity_id: string;
  name: string;
  state: string | null;
  icon: string | null;
  device_class: string | null;
  unit: string | null;
}

export interface HassService {
  service: string;
  name: string;
  description: string;
  fields: Record<string, { description: string; required: boolean; example: unknown }>;
  target: boolean;
}

export interface HassData {
  version: string;
  location_name: string;
  config_dir: string;
  state: string;
  entities: HassEntity[];
  services: HassService[];
  events: string[];
}

export interface SearchMatch {
  line: number;
  column: number;
  length: number;
  text: string;
  offset: number;
}

export interface SearchResult {
  path: string;
  relative: string;
  matches: SearchMatch[];
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

type Params = Record<string, string | number | boolean | null | undefined>;

export function apiUrl(path: string, params?: Params): string {
  const url = new URL(`api/${path}`, document.baseURI);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

export function wsUrl(path: string, params?: Params): string {
  return apiUrl(path, params).replace(/^http/, "ws");
}

async function handle<T>(response: Response): Promise<T> {
  let data: any = null;
  const text = await response.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    if (response.status === 401 && !isOwnError(data)) {
      throw new ApiError(401, "The session expired. Reload the page to continue.");
    }
    if (response.status === 401) {
      window.dispatchEvent(new CustomEvent("hc-auth-required"));
    }
    throw new ApiError(
      response.status,
      data?.error || text || response.statusText || `HTTP ${response.status}`,
      data ?? {},
    );
  }
  return data as T;
}

/** Workbench answers errors with a JSON object; a proxy in front does not. */
function isOwnError(data: unknown): boolean {
  return typeof (data as { error?: unknown } | null)?.error === "string";
}

const SESSION_WAIT = 90_000;
const SESSION_POLL = 2_000;
let sessionRecovery: Promise<boolean> | null = null;

/**
 * Wait until the proxy in front lets requests through again.
 *
 * Home Assistant renews the ingress session from a timer in its own page,
 * which stalls while the tab is in the background. It creates a new session
 * shortly after the tab is active again.
 */
function recoverSession(): Promise<boolean> {
  sessionRecovery ??= (async () => {
    window.dispatchEvent(new CustomEvent("hc-session", { detail: "lost" }));
    const deadline = Date.now() + SESSION_WAIT;
    let restored = false;
    while (!restored && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, SESSION_POLL));
      try {
        const probe = await fetch(apiUrl("auth/status"), { credentials: "same-origin" });
        restored = probe.status !== 401;
      } catch {
        // Keep trying until the deadline
      }
    }
    window.dispatchEvent(
      new CustomEvent("hc-session", { detail: restored ? "restored" : "expired" }),
    );
    return restored;
  })().finally(() => {
    sessionRecovery = null;
  });
  return sessionRecovery;
}

async function send(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, { credentials: "same-origin", ...init });
  } catch {
    throw new ApiError(0, "The Workbench server is not reachable");
  }
}

async function request<T>(input: string, init?: RequestInit): Promise<T> {
  let response = await send(input, init);
  if (response.status === 401) {
    const data = await response
      .clone()
      .json()
      .catch(() => null);
    // The proxy rejected the request before it reached Workbench: safe to repeat
    if (!isOwnError(data) && (await recoverSession())) {
      response = await send(input, init);
    }
  }
  return handle<T>(response);
}

export function get<T>(path: string, params?: Params): Promise<T> {
  return request<T>(apiUrl(path, params));
}

export function post<T>(path: string, body: unknown = {}, params?: Params): Promise<T> {
  return request<T>(apiUrl(path, params), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** A file to upload; name may be a relative path to keep a folder structure. */
export interface UploadItem {
  file: File;
  name: string;
}

export function upload(
  directory: string,
  items: UploadItem[],
  overwrite = false,
): Promise<{ uploaded: string[] }> {
  const form = new FormData();
  for (const item of items) form.append("file", item.file, item.name);
  return request(apiUrl("files/upload", { path: directory, overwrite }), {
    method: "POST",
    body: form,
  });
}

export const api = {
  authStatus: () => get<{ auth_required: boolean; authenticated: boolean }>("auth/status"),
  login: (username: string, password: string) => post("auth/login", { username, password }),
  logout: () => post("auth/logout"),
  config: () => get<Config>("config"),

  list: (path?: string) => get<Listing>("files/list", { path }),
  read: (path: string) => get<FileContent>("files/read", { path }),
  write: (path: string, content: string, version?: string) =>
    post<WriteResult>("files/write", { path, content, version }),
  create: (path: string, type: "file" | "dir") => post<Entry>("files/create", { path, type }),
  move: (path: string, destination: string) => post<Entry>("files/move", { path, destination }),
  copy: (path: string, destination: string) => post<Entry>("files/copy", { path, destination }),
  remove: (path: string) => post("files/delete", { path }),
  find: (path?: string) =>
    get<{ path: string; files: string[]; truncated: boolean }>("files/find", { path }),
  search: (params: Params) =>
    get<{ results: SearchResult[]; truncated: boolean }>("files/search", params),
  downloadUrl: (path: string) => apiUrl("files/download", { path }),
  rawUrl: (path: string) => apiUrl("files/raw", { path }),

  gitStatus: (path?: string) => get<GitStatus>("git/status", { path }),
  gitDiff: (path?: string, staged = false) => get<{ diff: string }>("git/diff", { path, staged }),
  gitShow: (path: string) =>
    get<{ content: string | null; tracked: boolean }>("git/show", { path }),
  gitLog: (path?: string) => get<{ commits: GitCommit[] }>("git/log", { path }),
  git: (action: string, body: Record<string, unknown> = {}) =>
    post<{ ok: boolean; output: string }>(`git/${action}`, body),

  hass: () => get<HassData>("hass/bootstrap"),
  callService: (domain: string, service: string, data?: Record<string, unknown>) =>
    post("hass/service", { domain, service, data }),
  checkConfig: () =>
    post<{ valid: boolean; errors: string | null; warnings: string | null }>("hass/check_config"),
  template: (template: string) =>
    post<{ ok: boolean; result?: string; error?: string }>("hass/template", { template }),

  netstat: () =>
    get<{ allowed_networks: string[]; banned_ips: string[]; client_ip: string }>("netstat"),
  allowedNetwork: (network: string, method: "add" | "remove") =>
    post("allowed_networks", { network, method }),
  bannedIp: (ip: string, method: "ban" | "unban") => post("banned_ips", { ip, method }),
};
