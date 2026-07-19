import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type * as OpenAIResponsesSharedModule from "@earendil-works/pi-ai/api/openai-responses-shared";

let cached: Promise<typeof OpenAIResponsesSharedModule> | undefined;

function resolvePiAiInternalPath(...segments: string[]): string {
  // pi's own CLI entry (process.argv[1]) resolves to <pi-coding-agent>/dist/cli.js;
  // @earendil-works/pi-ai is installed as its sibling dependency one level up.
  // Computed at runtime so this isn't tied to one Homebrew/npm install path.
  const cliEntry = realpathSync(process.argv[1] ?? "");
  const packageRoot = join(dirname(cliEntry), "..");
  return join(
    packageRoot,
    "node_modules",
    "@earendil-works",
    "pi-ai",
    "dist",
    ...segments,
  );
}

/**
 * pi's extension host (jiti) only aliases a small, curated subset of
 * @earendil-works/pi-ai for extensions — see pi-coding-agent's
 * core/extensions/loader.js (getAliases() / VIRTUAL_MODULES) for whichever
 * entrypoints the installed pi-coding-agent version actually exposes; this
 * list has changed between versions. `api/openai-responses-shared` — where
 * convertResponsesMessages/convertResponsesTools/processResponsesStream
 * live — has never been one of them, so a normal `import ... from
 * "@earendil-works/pi-ai/api/openai-responses-shared"` (or even
 * `import.meta.resolve` of that same specifier, which jiti intercepts the
 * same way) resolves against whichever aliased entrypoint prefix-matches
 * "@earendil-works/pi-ai" and produces a broken path like
 * ".../pi-ai/dist/compat.js/api/openai-responses-shared".
 *
 * Load it directly from pi's own installed copy instead, bypassing that
 * alias table entirely via a computed file:// import (jiti's alias
 * matching is a fixed lookup by literal bare specifier string, so it never
 * sees or intercepts this computed URL).
 *
 * Only supports pi's standard Node/npm distribution (a real `dist/cli.js`
 * next to a real `node_modules` tree). pi-coding-agent's own loader also
 * supports a compiled-Bun-binary distribution where pi-ai is statically
 * bundled and there is no such file on disk at all — this loader doesn't
 * (and structurally can't) support that mode; it fails with a "Cannot find
 * module" error rather than pi's own clearer virtual-module wiring.
 */
export function loadOpenAIResponsesShared(): Promise<
  typeof OpenAIResponsesSharedModule
> {
  if (!cached) {
    const fileUrl = pathToFileURL(
      resolvePiAiInternalPath("api", "openai-responses-shared.js"),
    ).href;
    cached = import(fileUrl) as Promise<typeof OpenAIResponsesSharedModule>;
  }
  return cached;
}
