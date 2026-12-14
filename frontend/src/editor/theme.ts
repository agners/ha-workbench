/** Editor look matching the code editor of the Home Assistant frontend. */

import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--primary-text-color)",
    backgroundColor: "var(--code-editor-background-color)",
    fontSize: "var(--editor-font-size, 14px)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--ha-font-family-code)",
    lineHeight: "1.5",
    overflow: "auto",
  },
  ".cm-content": { caretColor: "var(--primary-color)", padding: "8px 0 40vh" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--primary-color)", borderLeftWidth: "2px" },
  ".cm-selectionBackground": { backgroundColor: "rgba(var(--rgb-primary-color), 0.16)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "rgba(var(--rgb-primary-color), 0.28)",
  },
  ".cm-activeLine": { backgroundColor: "rgba(var(--rgb-secondary-text-color), 0.08)" },
  ".cm-activeLineGutter": {
    backgroundColor: "rgba(var(--rgb-secondary-text-color), 0.08)",
    color: "var(--primary-text-color)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--code-editor-background-color)",
    color: "var(--secondary-text-color)",
    border: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 16px", minWidth: "40px" },
  ".cm-foldGutter .cm-gutterElement": { padding: "0 4px", cursor: "pointer" },
  ".cm-foldPlaceholder": {
    backgroundColor: "rgba(var(--rgb-primary-color), 0.12)",
    border: "none",
    color: "var(--primary-color)",
    padding: "0 6px",
    borderRadius: "4px",
  },
  ".cm-selectionMatch": { backgroundColor: "rgba(var(--rgb-primary-color), 0.14)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "rgba(var(--rgb-primary-color), 0.2)",
    outline: "1px solid rgba(var(--rgb-primary-color), 0.5)",
  },
  ".cm-searchMatch": {
    backgroundColor: "rgba(var(--rgb-accent-color), 0.25)",
    outline: "1px solid rgba(var(--rgb-accent-color), 0.5)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "rgba(var(--rgb-accent-color), 0.55)",
  },
  ".cm-highlightSpace": {
    backgroundImage:
      "radial-gradient(circle at 50% 55%, rgba(var(--rgb-secondary-text-color), 0.5) 20%, transparent 5%)",
  },
  ".cm-highlightTab": { opacity: "0.5" },
  ".cm-trailingSpace": { backgroundColor: "rgba(var(--rgb-error-color), 0.2)" },

  ".cm-panels": {
    backgroundColor: "var(--card-background-color)",
    color: "var(--primary-text-color)",
    fontFamily: "var(--ha-font-family-body)",
  },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--divider-color)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--divider-color)" },
  ".cm-panel.cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "4px 8px",
    padding: "8px 40px 8px 16px",
    fontSize: "13px",
  },
  ".cm-panel.cm-search br": { flexBasis: "100%", height: "0", content: '""' },
  ".cm-panel.cm-search label": { display: "inline-flex", alignItems: "center", gap: "4px" },
  ".cm-panel.cm-search [name=close]": {
    top: "8px",
    right: "12px",
    width: "28px",
    height: "28px",
    borderRadius: "50%",
    fontSize: "20px",
    color: "var(--secondary-text-color)",
    cursor: "pointer",
  },
  ".cm-textfield": {
    height: "32px",
    minWidth: "180px",
    margin: "0",
    padding: "4px 8px",
    border: "none",
    borderBottom: "1px solid var(--input-idle-line-color)",
    borderRadius: "4px 4px 0 0",
    background: "var(--input-fill-color)",
    color: "var(--primary-text-color)",
    fontSize: "13px",
    fontFamily: "var(--ha-font-family-body)",
    "&:focus": { outline: "none", borderBottom: "2px solid var(--primary-color)" },
  },
  ".cm-button": {
    height: "32px",
    margin: "0",
    padding: "0 12px",
    border: "none",
    borderRadius: "var(--ha-border-radius-pill)",
    background: "rgba(var(--rgb-primary-color), 0.12)",
    backgroundImage: "none",
    color: "var(--primary-color)",
    fontFamily: "var(--ha-font-family-body)",
    fontSize: "13px",
    fontWeight: "500",
    cursor: "pointer",
    "&:hover": { background: "rgba(var(--rgb-primary-color), 0.2)" },
    "&:active": { backgroundImage: "none" },
  },
  ".cm-panel.cm-gotoLine, .cm-panel.cm-dialog": { padding: "8px 16px" },

  ".cm-tooltip": {
    color: "var(--primary-text-color)",
    backgroundColor: "var(--card-background-color)",
    border: "1px solid var(--divider-color)",
    borderRadius: "var(--ha-border-radius-md)",
    boxShadow: "var(--menu-shadow)",
    overflow: "hidden",
  },
  ".cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--ha-font-family-code)",
    maxHeight: "16em",
    minWidth: "280px",
  },
  ".cm-tooltip-autocomplete > ul > li": { padding: "4px 12px", lineHeight: "1.5" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": {
    background: "var(--primary-color)",
    color: "var(--text-primary-color)",
  },
  ".cm-completionIcon": { display: "none" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700" },
  ".cm-completionDetail": {
    marginLeft: "12px",
    fontFamily: "var(--ha-font-family-body)",
    fontStyle: "normal",
    color: "var(--secondary-text-color)",
  },
  "li[aria-selected] .cm-completionDetail": { color: "var(--text-primary-color)", opacity: "0.85" },
  ".cm-tooltip.cm-completionInfo": {
    padding: "8px 12px",
    maxWidth: "360px",
    fontFamily: "var(--ha-font-family-body)",
    fontSize: "13px",
  },

  ".cm-lint-marker": { width: "14px", height: "14px" },
  ".cm-gutter-lint": { width: "18px" },
  ".cm-diagnostic": {
    padding: "6px 12px",
    fontFamily: "var(--ha-font-family-body)",
    fontSize: "13px",
  },
  ".cm-diagnostic-error": { borderLeft: "3px solid var(--error-color)" },
  ".cm-diagnostic-warning": { borderLeft: "3px solid var(--warning-color)" },
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy var(--error-color)",
    textDecorationSkipInk: "none",
  },
  ".cm-lintRange-warning": {
    backgroundImage: "none",
    textDecoration: "underline wavy var(--warning-color)",
    textDecorationSkipInk: "none",
  },

  ".yaml-bool, .yaml-null": { color: "var(--codemirror-atom, #d9730d)" },
  ".yaml-number": { color: "var(--codemirror-number, #ca7841)" },
  ".yaml-string": { color: "var(--codemirror-string, #07a)" },

  // Vim and Emacs status lines
  ".cm-vim-panel, .cm-emacs-panel": {
    padding: "4px 16px",
    fontFamily: "var(--ha-font-family-code)",
    minHeight: "1.6em",
  },
  ".cm-vim-panel input": { color: "inherit", fontFamily: "inherit", fontSize: "inherit" },
  "&.cm-focused .cm-fat-cursor": { background: "var(--primary-color)", color: "#fff" },
  "&:not(.cm-focused) .cm-fat-cursor": { outline: "1px solid var(--primary-color)" },
});

const highlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--codemirror-keyword, #6262ff)" },
  {
    tag: [tags.name, tags.deleted, tags.character, tags.propertyName, tags.macroName],
    color: "var(--codemirror-property, #905)",
  },
  {
    tag: [tags.function(tags.variableName), tags.labelName],
    color: "var(--codemirror-variable, #07a)",
  },
  {
    tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)],
    color: "var(--codemirror-qualifier, #690)",
  },
  { tag: [tags.definition(tags.name), tags.separator], color: "var(--codemirror-def, #6b8fc9)" },
  {
    tag: [
      tags.typeName,
      tags.className,
      tags.number,
      tags.changed,
      tags.annotation,
      tags.modifier,
      tags.self,
      tags.namespace,
    ],
    color: "var(--codemirror-number, #ca7841)",
  },
  {
    tag: [tags.operator, tags.operatorKeyword, tags.url, tags.escape, tags.regexp, tags.special(tags.string)],
    color: "var(--codemirror-operator, #b08a3e)",
  },
  { tag: tags.comment, color: "var(--codemirror-comment, #777)", fontStyle: "italic" },
  { tag: tags.meta, color: "var(--codemirror-meta, var(--primary-text-color))" },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.link, color: "var(--primary-color)", textDecoration: "underline" },
  { tag: tags.heading, fontWeight: "bold" },
  { tag: [tags.atom, tags.bool], color: "var(--codemirror-atom, #d9730d)" },
  { tag: tags.special(tags.variableName), color: "var(--codemirror-variable-2, #690)" },
  { tag: tags.processingInstruction, color: "var(--secondary-text-color)" },
  { tag: tags.string, color: "var(--codemirror-string, #07a)" },
  { tag: tags.inserted, color: "var(--codemirror-string2, #07a)" },
  { tag: tags.invalid, color: "var(--error-color)" },
  {
    tag: [tags.squareBracket, tags.brace, tags.punctuation],
    color: "var(--codemirror-def, #6b8fc9)",
  },
]);

export const editorHighlighting = syntaxHighlighting(highlightStyle);
