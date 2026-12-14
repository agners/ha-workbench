/** The complete Material Design Icons set, loaded on demand. */

export interface IconEntry {
  /** Name as used in Home Assistant, without the "mdi:" prefix */
  name: string;
  path: string;
}

let cache: Promise<IconEntry[]> | null = null;

export function loadAllIcons(): Promise<IconEntry[]> {
  // The query string makes the bundler treat this as a module of its own, so
  // the full set ends up in a lazy chunk instead of the main bundle.
  cache ??= import("@mdi/js/mdi.js?all").then((module: unknown) =>
    Object.entries(module as Record<string, string>)
      .filter(([key, path]) => key.startsWith("mdi") && typeof path === "string")
      .map(([key, path]) => ({
        name: key
          .slice(3)
          .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
          .replace(/([a-zA-Z])([0-9])/g, "$1-$2")
          .toLowerCase(),
        path,
      })),
  );
  return cache;
}
