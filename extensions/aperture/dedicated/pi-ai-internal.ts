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
 * pi's extension host (jiti) only aliases a curated subset of
 * @earendil-works/pi-ai for extensions: the root, /compat, /oauth, and
 * /providers/all (see pi-coding-agent's core/extensions/loader.js
 * VIRTUAL_MODULES / getAliases()). `api/openai-responses-shared` — where
 * convertResponsesMessages/convertResponsesTools/processResponsesStream
 * live — isn't in that list, so a normal `import ... from
 * "@earendil-works/pi-ai/api/openai-responses-shared"` resolves against
 * the /compat alias's already-resolved file and produces a broken path
 * like ".../pi-ai/dist/compat.js/api/openai-responses-shared".
 *
 * Load it directly from pi's own installed copy instead, bypassing that
 * alias table entirely via a computed file:// import (jiti's alias
 * matching is a fixed lookup by literal bare specifier string, so it never
 * sees or intercepts this computed URL).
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
