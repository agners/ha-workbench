/** Path and formatting helpers. Paths are always absolute server paths. */

export function basename(path: string): string {
  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || trimmed;
}

export function dirname(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  if (index <= 0) return "/";
  return trimmed.slice(0, index);
}

export function join(directory: string, name: string): string {
  return `${directory.replace(/\/+$/, "")}/${name}`;
}

export function extension(path: string): string {
  const name = basename(path);
  const index = name.lastIndexOf(".");
  return index > 0 ? name.slice(index + 1).toLowerCase() : "";
}

/** Return path relative to base, or the path itself when it is outside. */
export function relativeTo(base: string, path: string): string {
  if (path === base) return "";
  const prefix = base.endsWith("/") ? base : `${base}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

export function isInside(directory: string, path: string): boolean {
  return path === directory || path.startsWith(directory.replace(/\/+$/, "") + "/");
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif"]);

export function isImage(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extension(path));
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = -1;
  do {
    value /= 1024;
    unit += 1;
  } while (value >= 1024 && unit < units.length - 1);
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

export function formatDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/**
 * Score how well the characters of query match text in order.
 * Returns null when they do not; higher is better.
 */
export function fuzzyScore(query: string, text: string): number | null {
  if (!query) return 0;
  const needle = query.toLowerCase();
  const haystack = text.toLowerCase();
  const exact = haystack.indexOf(needle);
  if (exact >= 0) {
    // Substring matches win; prefer matches in the file name and at word starts
    const boundary = exact === 0 || /[/._\- ]/.test(haystack[exact - 1]);
    const inName = exact > haystack.lastIndexOf("/");
    return 1000 + (boundary ? 100 : 0) + (inName ? 200 : 0) - haystack.length * 0.1;
  }
  let score = 0;
  let position = 0;
  let previous = -2;
  for (const char of needle) {
    const index = haystack.indexOf(char, position);
    if (index < 0) return null;
    score += index === previous + 1 ? 10 : 1;
    if (index === 0 || /[/._\- ]/.test(haystack[index - 1])) score += 8;
    previous = index;
    position = index + 1;
  }
  return score - haystack.length * 0.1;
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, delay: number) {
  let timer = 0;
  return (...args: A) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
}

export function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  // randomUUID is unavailable in insecure contexts (plain http on a LAN address)
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API needs a secure context; fall back to execCommand
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}
