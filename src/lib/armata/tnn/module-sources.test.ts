import { describe, expect, it } from "vitest";
import { exploreModule, fileSummary, highlightSource } from "./module-sources";
import type { ModuleSources } from "@/schemas/api/module-sources";

const sources: ModuleSources = {
  module: "m.mjs",
  entry: "src/a.ts",
  bytes: 100,
  files: [
    { path: "src/lib/c.ts", imports: [], source: "/** C, the leaf. */\n\nexport const c = 1;\n" },
    { path: "src/lib/b.ts", imports: ["src/lib/c.ts"], source: "export const b = 2;\n" },
    { path: "src/a.ts", imports: ["src/lib/b.ts", "src/lib/c.ts"], source: 'import { b } from "./lib/b";\n\n/**\n * A, the entry.\n */\n\nexport const a = b;' },
    { path: "src/stray.ts", imports: [], source: "" },
  ],
  libraries: [{ name: "zod", version: "4.0.0", files: 3, bytes: 1000 }],
};

describe("exploreModule (#932)", () => {
  it("reads from the entry through its imports, breadth first, with who imports each; one unreached last", () => {
    const files = exploreModule(sources);
    expect(files.map((file) => file.path)).toEqual(["src/a.ts", "src/lib/b.ts", "src/lib/c.ts", "src/stray.ts"]);
    expect(files[2]).toMatchObject({ name: "c.ts", folder: "src/lib", lines: 3, importedBy: ["src/a.ts", "src/lib/b.ts"], summary: "C, the leaf." });
    expect(files[0]).toMatchObject({ lines: 7, importedBy: [], summary: "A, the entry." });
    expect(files[1]!.summary).toBeNull();
  });
});

describe("fileSummary (#932)", () => {
  it("takes the comment at the top or after the imports, its first paragraph in one line", () => {
    const source = [
      'import {',
      '  a,',
      '} from "x";',
      'import type { B } from "y";',
      'export { c } from "z";',
      "",
      "/**",
      " * What this file is for,",
      " * in two lines.",
      " *",
      " * More, not in the summary.",
      " */",
      "",
      "export const d = 1;",
    ].join("\n");
    expect(fileSummary(source)).toBe("What this file is for, in two lines.");
  });

  it("leaves a declaration's own comment, and a file with none", () => {
    expect(fileSummary('import { z } from "zod";\n\n/** The schema. */\nexport const S = z.string();\n')).toBeNull();
    expect(fileSummary("export const a = 1;\n/** later */\n\n")).toBeNull();
    expect(fileSummary("")).toBeNull();
    expect(fileSummary("/** At the end of the file. */")).toBe("At the end of the file.");
  });
});

describe("highlightSource (#932)", () => {
  const kinds = (source: string) => highlightSource(source).map((line) => line.map((token) => [token.kind, token.text]));

  it("tells comments, strings and keywords from the rest, line by line", () => {
    expect(kinds('const a = "x"; // why\n/** one\n * two */\nreturn `t${a}`;\n')).toEqual([
      [
        ["keyword", "const"],
        ["code", " a = "],
        ["string", '"x"'],
        ["code", "; "],
        ["comment", "// why"],
      ],
      [["comment", "/** one"]],
      [["comment", " * two */"]],
      [
        ["keyword", "return"],
        ["code", " "],
        ["string", "`t${a}`"],
        ["code", ";"],
      ],
    ]);
  });

  it("keeps a property named as a keyword as code, and an escaped quote in its string", () => {
    expect(kinds("x.type = { default: 'it\\'s' };")).toEqual([
      [
        ["code", "x.type = { default: "],
        ["string", "'it\\'s'"],
        ["code", " };"],
      ],
    ]);
    expect(highlightSource("a\n\nb")).toHaveLength(3);
  });
});
