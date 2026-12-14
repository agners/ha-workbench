/** Map file names to CodeMirror language support, loaded on demand. */

import { jinja } from "@codemirror/lang-jinja";
import { yaml } from "@codemirror/lang-yaml";
import { LanguageDescription, type LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { basename, extension } from "../util";

export interface LanguageInfo {
  /** Display name, also used as the key of a manual override */
  name: string;
  load: () => Promise<LanguageSupport | null>;
}

const PLAIN: LanguageInfo = { name: "Plain text", load: async () => null };

// Home Assistant YAML routinely embeds Jinja templates
const YAML: LanguageInfo = { name: "YAML", load: async () => jinja({ base: yaml() }) };
const JINJA: LanguageInfo = { name: "Jinja", load: async () => jinja() };

function described(name: string): LanguageInfo {
  const description = languages.find((language) => language.name === name);
  return description ? { name, load: () => description.load() } : PLAIN;
}

const BY_EXTENSION: Record<string, LanguageInfo> = {
  yaml: YAML,
  yml: YAML,
  jinja: JINJA,
  jinja2: JINJA,
  j2: JINJA,
  conf: described("Properties files"),
  cfg: described("Properties files"),
  env: described("Properties files"),
  service: described("Properties files"),
  log: PLAIN,
  txt: PLAIN,
};

/** Languages offered for manual selection. */
export const LANGUAGE_CHOICES: LanguageInfo[] = [
  PLAIN,
  YAML,
  JINJA,
  ...[
    "JSON",
    "Python",
    "JavaScript",
    "TypeScript",
    "Shell",
    "Markdown",
    "HTML",
    "CSS",
    "XML",
    "TOML",
    "Properties files",
    "Dockerfile",
    "SQL",
    "Diff",
    "C++",
    "Go",
    "Rust",
    "Lua",
    "nginx",
  ].map(described),
];

export function languageByName(name: string): LanguageInfo {
  return LANGUAGE_CHOICES.find((language) => language.name === name) ?? PLAIN;
}

export function detectLanguage(path: string, content: string): LanguageInfo {
  const name = basename(path);
  const known = BY_EXTENSION[extension(path)];
  if (known) return known;
  const description = LanguageDescription.matchFilename(languages, name);
  if (description) return { name: description.name, load: () => description.load() };
  // Files in .storage have no extension but are JSON
  const start = content.trimStart().slice(0, 1);
  if (start === "{" || start === "[") return described("JSON");
  if (content.startsWith("#!")) {
    const shebang = content.slice(0, content.indexOf("\n"));
    if (/python/.test(shebang)) return described("Python");
    if (/\b(ba|z|da)?sh\b/.test(shebang)) return described("Shell");
  }
  return PLAIN;
}
