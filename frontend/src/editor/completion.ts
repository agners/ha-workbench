/** Home Assistant aware completion for YAML files. */

import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { loadAllIcons } from "../all-icons";
import type { HassData } from "../api";

export interface CompletionData {
  hass: HassData | null;
  secrets: string[];
  /** Paths of YAML files relative to the base path, for !include */
  files: string[];
}

const ENTITY_KEYS = /^\s*(?:-\s+)?(entity_id|entity|entities|target|device_tracker|zone)\s*:/;
const SERVICE_KEYS = /^\s*(?:-\s+)?(action|service)\s*:/;
const HA_TAGS = [
  ["!include", "Include another file"],
  ["!include_dir_list", "Each file becomes a list item"],
  ["!include_dir_named", "Each file becomes a key"],
  ["!include_dir_merge_list", "Merge all lists of a directory"],
  ["!include_dir_merge_named", "Merge all mappings of a directory"],
  ["!secret", "Value from secrets.yaml"],
  ["!env_var", "Value of an environment variable"],
  ["!input", "Blueprint input"],
];

/** Find the key of the mapping entry the cursor belongs to. */
function contextKey(context: CompletionContext): string {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  if (/^\s*(?:-\s+)?[\w-]+\s*:/.test(before)) return before;
  // A list item or continuation: look upwards for the parent key
  const indent = before.search(/\S|$/);
  for (let number = line.number - 1; number >= Math.max(1, line.number - 20); number -= 1) {
    const text = context.state.doc.line(number).text;
    if (!text.trim()) continue;
    const current = text.search(/\S/);
    if (current < indent || (current === indent && !text.trim().startsWith("-"))) {
      return /:\s*$/.test(text) ? text : "";
    }
  }
  return "";
}

export function hassCompletion(getData: () => CompletionData) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const data = getData();
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);

    const secret = /!secret\s+([\w-]*)$/.exec(before);
    if (secret) {
      return {
        from: context.pos - secret[1].length,
        options: data.secrets.map((label) => ({ label, type: "constant", detail: "secret" })),
        validFor: /^[\w-]*$/,
      };
    }

    const include = /!include\s+(\S*)$/.exec(before);
    if (include) {
      return {
        from: context.pos - include[1].length,
        options: data.files.map((label) => ({ label, type: "text" })),
        validFor: /^\S*$/,
      };
    }

    const tag = /(?:^|[\s:])(![\w]*)$/.exec(before);
    if (tag) {
      return {
        from: context.pos - tag[1].length,
        options: HA_TAGS.map(([label, detail]) => ({ label, detail, type: "keyword" })),
        validFor: /^![\w]*$/,
      };
    }

    const icon = /mdi:([\w-]*)$/.exec(before);
    if (icon) {
      const names = (await loadAllIcons()).map((entry) => entry.name);
      return {
        from: context.pos - icon[1].length,
        options: names.map((label) => ({ label, type: "constant" })),
        validFor: /^[\w-]*$/,
      };
    }

    if (!data.hass) return null;
    const word = context.matchBefore(/[a-z_][a-z0-9_]*(?:\.[a-z0-9_]*)?/);
    const key = contextKey(context);
    const wantsService = SERVICE_KEYS.test(key);
    const wantsEntity = ENTITY_KEYS.test(key);
    const hasDot = !!word && word.text.includes(".");
    if (!context.explicit && !(wantsService || wantsEntity || hasDot)) return null;
    if (!word && !context.explicit) return null;
    // Do not pop up while typing a mapping key
    if (!context.explicit && !hasDot && !/[:\-]\s+\S*$/.test(before)) return null;

    const options: Completion[] = [];
    if (!wantsService) {
      for (const entity of data.hass.entities) {
        options.push({
          label: entity.entity_id,
          detail: entity.name === entity.entity_id ? undefined : entity.name,
          info: entity.state === null ? undefined : `State: ${entity.state}${entity.unit ? ` ${entity.unit}` : ""}`,
          type: "variable",
          boost: wantsEntity ? 1 : 0,
        });
      }
    }
    if (!wantsEntity) {
      for (const service of data.hass.services) {
        options.push({
          label: service.service,
          detail: service.name,
          info: service.description || undefined,
          type: "function",
          boost: wantsService ? 1 : -1,
        });
      }
    }
    if (hasDot && !context.explicit) {
      const domain = word!.text.split(".")[0] + ".";
      if (!options.some((option) => option.label.startsWith(domain))) return null;
    }
    return { from: word ? word.from : context.pos, options, validFor: /^[a-z0-9_.]*$/ };
  };
}
