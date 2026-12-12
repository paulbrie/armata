"use client";

import { useMemo } from "react";
import { useDeepSubject } from "subjecto/react";
import { FileCode2 } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PopOutButton } from "@/components/layout/pop-out";
import { $networks } from "@/store/subjects";
import { loadModuleSources, showModuleFile } from "@/store/actions/networks";
import { exploreModule, highlightSource, type ExploredFile, type TokenKind } from "@/lib/armata/tnn/module-sources";
import type { ModuleSources } from "@/schemas/api/module-sources";

const TOKEN_CLASS: Record<TokenKind, string> = {
  // the comments carry the explanations: they stand out
  comment: "text-emerald-700 dark:text-emerald-400",
  string: "text-amber-700 dark:text-amber-300",
  keyword: "text-violet-700 dark:text-violet-300",
  code: "",
};

const kb = (bytes: number) => `${Math.round(bytes / 1024).toLocaleString("en-US")} KB`;

/**
 * #932: the files the player module (armata-tnn.mjs) is built from, to read its architecture: the list in reading
 * order (what the module exports first, then what each file uses), each with what its header comment says, and the
 * chosen file's TypeScript as written, comments and all, with what it imports and what imports it. Read only when
 * asked (the files are ~150 KB). One layout for all screens: the list above the file on a phone, beside it on a wide one.
 */
export function ModuleExplorerCard() {
  const [sources] = useDeepSubject($networks, "moduleSources");
  const [status] = useDeepSubject($networks, "moduleStatus");

  return (
    <Card data-testid="module-explorer">
      <CardHeader>
        <CardTitle>Inside armata-tnn.mjs</CardTitle>
        <CardAction>
          <PopOutButton />
        </CardAction>
        <CardDescription>
          The TypeScript files the module is built from, in reading order: the file that makes the player first, then what each file uses.
          The comments say what each part does and why. The bundler keeps only what the module uses from them.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {status === "idle" && (
          <Button variant="secondary" size="sm" onClick={() => void loadModuleSources()}>
            <FileCode2 aria-hidden />
            Read its source
          </Button>
        )}
        {status === "loading" && <p className="text-muted-foreground">Loading…</p>}
        {status === "error" && (
          <Button variant="outline" size="sm" onClick={() => void loadModuleSources()}>
            Try again
          </Button>
        )}
        {status === "ready" && sources && <Explorer sources={sources} />}
      </CardContent>
    </Card>
  );
}

function Explorer({ sources }: { sources: ModuleSources }) {
  const [picked] = useDeepSubject($networks, "moduleFile");
  const files = useMemo(() => exploreModule(sources), [sources]);
  const byPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files]);
  const shown = (picked ? byPath.get(picked) : undefined) ?? files[0];
  if (!shown) return <p className="text-muted-foreground">The build listed no files.</p>;

  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <nav aria-label="The module's files" className="flex min-w-0 flex-col gap-3">
        <ol className="flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-md border p-1 lg:max-h-[70vh]">
          {files.map((file, index) => (
            <li key={file.path}>
              <button
                type="button"
                onClick={() => showModuleFile(file.path)}
                aria-current={file.path === shown.path ? "true" : undefined}
                className={cn(
                  "flex w-full flex-col items-start gap-0.5 rounded px-2 py-1.5 text-left hover:bg-muted",
                  file.path === shown.path && "bg-muted",
                )}
              >
                <span className="flex w-full items-baseline gap-2">
                  <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{index + 1}</span>
                  <span className="truncate font-mono text-xs font-medium">{file.name}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{file.lines}</span>
                </span>
                <span className="truncate pl-7 font-mono text-[0.7rem] text-muted-foreground">{file.folder}</span>
                {file.summary && <span className="line-clamp-2 pl-7 text-xs text-muted-foreground">{file.summary}</span>}
              </button>
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted-foreground">
          {files.length} files, {files.reduce((sum, file) => sum + file.lines, 0).toLocaleString("en-US")} lines; the module is{" "}
          {kb(sources.bytes)} minified.
          {sources.libraries.map((library) => (
            <span key={library.name}>
              {" "}
              Also bundled: the{" "}
              <a href={`https://www.npmjs.com/package/${library.name}`} className="underline underline-offset-4" target="_blank" rel="noopener">
                {library.name}
              </a>{" "}
              library{library.version ? ` ${library.version}` : ""} (it checks the network file, the briefing and the views), not shown here.
            </span>
          ))}
        </p>
      </nav>
      <SourceFile key={shown.path} file={shown} byPath={byPath} />
    </div>
  );
}

function SourceFile({ file, byPath }: { file: ExploredFile; byPath: Map<string, ExploredFile> }) {
  const lines = useMemo(() => highlightSource(file.source), [file.source]);
  const width = String(lines.length).length;

  return (
    <article aria-label={file.path} className="flex min-w-0 flex-col gap-2">
      <header className="flex flex-col gap-1.5">
        <h3 className="font-mono text-sm font-medium break-all">{file.path}</h3>
        <FileLinks label="Imports" paths={file.imports} byPath={byPath} none="nothing of ours" />
        <FileLinks label="Used by" paths={file.importedBy} byPath={byPath} none="nothing: it is the module's entry" />
      </header>
      <pre className="max-h-[70vh] overflow-auto rounded-md border bg-muted p-3 text-xs leading-relaxed">
        <code>
          {lines.map((tokens, index) => (
            <span key={index} className="block">
              <span aria-hidden className="mr-4 inline-block text-right text-muted-foreground/60 select-none" style={{ width: `${width}ch` }}>
                {index + 1}
              </span>
              {tokens.map((token, at) => (
                <span key={at} className={TOKEN_CLASS[token.kind]}>
                  {token.text}
                </span>
              ))}
            </span>
          ))}
        </code>
      </pre>
    </article>
  );
}

function FileLinks({ label, paths, byPath, none }: { label: string; paths: string[]; byPath: Map<string, ExploredFile>; none: string }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
      <span>{label}:</span>
      {paths.length === 0 && <span>{none}</span>}
      {paths.map((path) => (
        <button
          key={path}
          type="button"
          onClick={() => showModuleFile(path)}
          title={path}
          className="rounded border px-1.5 py-0.5 font-mono text-foreground hover:bg-muted"
        >
          {byPath.get(path)?.name ?? path}
        </button>
      ))}
    </p>
  );
}
