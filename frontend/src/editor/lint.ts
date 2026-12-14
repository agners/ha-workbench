/** Linting: YAML with the Home Assistant specific tags, and JSON. */

import type { Diagnostic } from "@codemirror/lint";
import type { Text } from "@codemirror/state";
import { parseAllDocuments, type ScalarTag } from "yaml";

const HA_TAGS = [
  "!include",
  "!include_dir_list",
  "!include_dir_named",
  "!include_dir_merge_list",
  "!include_dir_merge_named",
  "!secret",
  "!env_var",
  "!input",
];

const customTags: ScalarTag[] = HA_TAGS.map((tag) => ({
  tag,
  resolve: (value: string) => value,
}));

export interface Problem {
  from: number;
  to: number;
  severity: "error" | "warning";
  message: string;
}

/** Check YAML source and return problems with character offsets. */
export function checkYaml(source: string): Problem[] {
  const problems: Problem[] = [];
  const add = (item: { pos: [number, number]; message: string; code: string }, warning: boolean) => {
    // Tags of other tools (ESPHome's !lambda, ...) are not an error
    if (item.code === "TAG_RESOLVE_FAILED") return;
    const from = Math.min(item.pos[0], source.length);
    const to = Math.max(from, Math.min(item.pos[1], source.length));
    problems.push({
      from,
      to,
      severity: warning || item.code === "DUPLICATE_KEY" ? "warning" : "error",
      // The library appends a code frame, which the editor shows inline anyway
      message: item.message.split(" at line ")[0],
    });
  };
  let documents;
  try {
    // Home Assistant reads YAML 1.1 (PyYAML), which enables merge keys
    documents = parseAllDocuments(source, {
      version: "1.1",
      customTags,
      prettyErrors: true,
      uniqueKeys: true,
    });
  } catch (error) {
    return [{ from: 0, to: 0, severity: "error", message: String(error) }];
  }
  for (const document of documents) {
    for (const error of document.errors) add(error, false);
    for (const warning of document.warnings) add(warning, true);
  }
  return problems;
}

export function yamlLintSource(doc: Text): Diagnostic[] {
  return checkYaml(doc.toString()).map((problem) => ({ ...problem, source: "YAML" }));
}

export function jsonLintSource(doc: Text): Diagnostic[] {
  const source = doc.toString();
  if (!source.trim()) return [];
  try {
    JSON.parse(source);
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    let from = 0;
    const position = /position (\d+)/.exec(message);
    const lineColumn = /line (\d+) column (\d+)/.exec(message);
    if (position) from = Number(position[1]);
    else if (lineColumn) {
      const line = doc.line(Math.min(Number(lineColumn[1]), doc.lines));
      from = line.from + Number(lineColumn[2]) - 1;
    }
    from = Math.min(from, doc.length);
    return [
      { from, to: Math.min(from + 1, doc.length), severity: "error", message, source: "JSON" },
    ];
  }
}
