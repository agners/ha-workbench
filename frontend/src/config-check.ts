/** Turn the result of Home Assistant's configuration check into problems. */

export interface ConfigProblem {
  severity: "error" | "warning";
  message: string;
  /** File as reported: relative to the configuration folder, or absolute */
  file?: string;
  line?: number;
  column?: number;
}

// Messages are joined by newlines, and a YAML error spans several lines
const STARTS = /^(Invalid config|Error loading|Setup of package|File not found|Integration error|Component error|Platform error|Error importing|Unexpected error)\b/;
const YAML_MARK = /in "([^"]+)", line (\d+), column (\d+)/g;
const AT_FILE = / at (?:file )?(.+?), line (\d+)/;

function parseOne(text: string, severity: ConfigProblem["severity"]): ConfigProblem {
  const loading = /^Error loading (.+?): /.exec(text);
  if (loading) {
    // The last mark is where the parser gave up
    const marks = [...text.matchAll(YAML_MARK)];
    const mark = marks[marks.length - 1];
    const lines = text.split("\n").filter((line) => !/^\s+in "/.test(line));
    return {
      severity,
      message: lines.map((line) => line.trim()).join(" "),
      file: mark?.[1] ?? loading[1],
      line: mark ? Number(mark[2]) : undefined,
      column: mark ? Number(mark[3]) : undefined,
    };
  }
  const at = AT_FILE.exec(text);
  if (!at) return { severity, message: text };
  return {
    severity,
    message: text.replace(at[0], ""),
    file: at[1],
    line: Number(at[2]),
  };
}

export function parseCheckOutput(
  text: string | null | undefined,
  severity: ConfigProblem["severity"],
): ConfigProblem[] {
  const messages: string[] = [];
  for (const line of (text ?? "").split("\n")) {
    if (!line.trim()) continue;
    const previous = messages[messages.length - 1];
    const continues =
      previous !== undefined &&
      (/^\s/.test(line) || (previous.startsWith("Error loading") && !STARTS.test(line)));
    if (continues) messages[messages.length - 1] = `${previous}\n${line}`;
    else messages.push(line);
  }
  return messages.map((message) => parseOne(message, severity));
}

/**
 * Map a reported file to a path below the base folder. Home Assistant may see
 * its configuration folder under another path than this server does.
 */
export function resolveReportedFile(file: string, basepath: string, configDir?: string): string {
  const base = basepath.replace(/\/+$/, "");
  if (!file.startsWith("/")) return `${base}/${file}`;
  const dir = configDir?.replace(/\/+$/, "");
  if (dir && dir !== base && file.startsWith(`${dir}/`)) return base + file.slice(dir.length);
  return file;
}
