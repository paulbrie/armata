import type { ModuleSourceFile, ModuleSources } from "@/schemas/api/module-sources";

/**
 * #932: the player module's source files as /networks shows them, to read its architecture top-down: from the entry
 * (what the module exports) through what each file imports, each with the comment that says what it is for, and its
 * text split into comments, strings and keywords (comments stand out: they carry the explanations). Pure.
 */

export interface ExploredFile extends ModuleSourceFile {
  /** the file's name ("player.ts") and its folder ("src/lib/armata/tnn") */
  name: string;
  folder: string;
  lines: number;
  /** the files of ours that import it */
  importedBy: string[];
  /** its header comment's first paragraph, in one line (none: null) */
  summary: string | null;
}

/** The files in reading order: the entry, then what it imports in the order it imports them, breadth first. */
export function exploreModule(sources: ModuleSources): ExploredFile[] {
  const byPath = new Map(sources.files.map((file) => [file.path, file]));
  const order: string[] = [];
  const seen = new Set<string>();
  const queue = byPath.has(sources.entry) ? [sources.entry] : [];
  for (const path of queue) {
    if (seen.has(path)) continue;
    seen.add(path);
    order.push(path);
    for (const imported of byPath.get(path)!.imports) if (byPath.has(imported) && !seen.has(imported)) queue.push(imported);
  }
  // one no import reaches (none should): last, as listed
  for (const file of sources.files) if (!seen.has(file.path)) order.push(file.path);
  return order.map((path) => {
    const file = byPath.get(path)!;
    const slash = path.lastIndexOf("/");
    return {
      ...file,
      name: path.slice(slash + 1),
      folder: slash < 0 ? "" : path.slice(0, slash),
      lines: file.source.split("\n").length - (file.source.endsWith("\n") ? 1 : 0),
      importedBy: order.filter((other) => byPath.get(other)!.imports.includes(path)),
      summary: fileSummary(file.source),
    };
  });
}

/**
 * The comment that says what a file is for: one at its top, or just after its imports, standing on its own (a blank
 * line after it). One right above a declaration is that declaration's, not the file's: null.
 */
export function fileSummary(source: string): string | null {
  const lines = source.split("\n");
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!.trim();
    if (line === "") at += 1;
    else if (/^import\b/.test(line) || /^export\s+(\*|\{|type\s+\{)/.test(line)) {
      // to the line that ends it (`… from "x";`, or `import "x";`): an import, or a re-export (`export { a } from "x";`)
      while (at < lines.length && !/["'];?\s*$/.test(lines[at]!)) at += 1;
      at += 1;
    } else break;
  }
  if (!lines[at]?.trim().startsWith("/*")) return null;
  let end = at;
  while (end < lines.length && !lines[end]!.includes("*/")) end += 1;
  if (end >= lines.length || (lines[end + 1] !== undefined && lines[end + 1]!.trim() !== "")) return null;
  const text = lines
    .slice(at, end + 1)
    .map((line) =>
      line
        .trim()
        .replace(/^\/\*\*?/, "")
        .replace(/\*\/$/, "")
        .replace(/^\*(?!\/)\s?/, "")
        .trim(),
    );
  const first = text.findIndex((line) => line !== "");
  if (first < 0) return null;
  const blank = text.indexOf("", first);
  return text
    .slice(first, blank < 0 ? undefined : blank)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export type TokenKind = "comment" | "string" | "keyword" | "code";
export interface Token {
  kind: TokenKind;
  text: string;
}

const KEYWORDS = new Set(
  (
    "import export from as default const let var function return if else for while do of in new class extends implements interface type " +
    "enum readonly private protected public static async await yield throw try catch finally switch case break continue typeof instanceof " +
    "keyof satisfies void null undefined true false this super declare abstract"
  ).split(" "),
);

/**
 * TypeScript's text as lines of tokens: comments (`//`, `/* … *\/`), strings ('…', "…", `…`, whole: a template's
 * `${…}` stays in it) and keywords; the rest as written. Enough to read by, not a parser: a regular expression
 * literal holding a quote may run on as a string.
 */
export function highlightSource(source: string): Token[][] {
  const tokens: Token[] = [];
  const push = (kind: TokenKind, text: string) => {
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) last.text += text;
    else tokens.push({ kind, text });
  };
  let at = 0;
  while (at < source.length) {
    const char = source[at]!;
    const next = source[at + 1];
    if (char === "/" && next === "/") {
      const end = source.indexOf("\n", at);
      const stop = end < 0 ? source.length : end;
      push("comment", source.slice(at, stop));
      at = stop;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", at + 2);
      const stop = end < 0 ? source.length : end + 2;
      push("comment", source.slice(at, stop));
      at = stop;
    } else if (char === '"' || char === "'" || char === "`") {
      let stop = at + 1;
      while (stop < source.length && source[stop] !== char && (char === "`" || source[stop] !== "\n")) stop += source[stop] === "\\" ? 2 : 1;
      stop = Math.min(stop + 1, source.length);
      push("string", source.slice(at, stop));
      at = stop;
    } else if (/[A-Za-z_$]/.test(char)) {
      let stop = at + 1;
      while (stop < source.length && /[\w$]/.test(source[stop]!)) stop += 1;
      const word = source.slice(at, stop);
      // a property named as a keyword (`.type`, `{ default: … }`) is not one
      push(KEYWORDS.has(word) && source[at - 1] !== "." && source[stop] !== ":" ? "keyword" : "code", word);
      at = stop;
    } else {
      push("code", char);
      at += 1;
    }
  }
  // split at line ends: a token over several lines (a block comment) is a piece on each
  const lines: Token[][] = [[]];
  for (const token of tokens) {
    const pieces = token.text.split("\n");
    pieces.forEach((piece, index) => {
      if (index > 0) lines.push([]);
      if (piece) lines[lines.length - 1]!.push({ kind: token.kind, text: piece });
    });
  }
  if (source.endsWith("\n")) lines.pop();
  return lines;
}
