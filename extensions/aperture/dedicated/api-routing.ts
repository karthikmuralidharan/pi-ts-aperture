import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import {
  calculateCost,
  createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import { getApiProvider } from "@earendil-works/pi-ai/compat";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";
import type { ProviderCompatibility } from "../../../src/api/types";
import type {
  AssistantMessageEventStream,
  Context,
  SimpleStreamOptions,
} from "../../../src/shared/types";
import { loadOpenAIResponsesShared } from "./pi-ai-internal";

/**
 * Aperture's OpenAI-compatible /v1 surface rejects ANY client-sent
 * Authorization header on this tailnet deployment (even placeholder bearer
 * tokens) and instead attributes the request via Tailscale network
 * identity when the header is fully absent. pi-ai's built-in
 * openai-responses provider always attaches `Authorization: Bearer <key>`
 * once any apiKey is configured, so it can never satisfy that contract.
 * This performs the request with a raw, header-less fetch instead, reusing
 * pi-ai's own message/stream conversion helpers for correctness.
 */
async function* sseEvents(
  response: Response,
): AsyncGenerator<ResponseStreamEvent> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let boundary = buf.indexOf("\n\n");
    while (boundary >= 0) {
      const chunk = buf.slice(0, boundary);
      buf = buf.slice(boundary + 2);
      for (const line of chunk.split("\n")) {
        if (line.startsWith("data:")) {
          const data = line.slice(5).trim();
          if (data === "[DONE]") return;
          try {
            yield JSON.parse(data) as ResponseStreamEvent;
          } catch (parseError) {
            // Intentionally ignored: a malformed/partial SSE chunk should not
            // abort the whole stream.
            void parseError;
          }
        }
      }
      boundary = buf.indexOf("\n\n");
    }
  }
}

function streamApertureOpenAIResponsesNoAuth(
  model: Model<Api>,
  context: Context,
  options?: SimpleStreamOptions,
): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  (async () => {
    const output: AssistantMessage = {
      role: "assistant",
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: Date.now(),
    };
    try {
      const {
        convertResponsesMessages,
        convertResponsesTools,
        processResponsesStream,
      } = await loadOpenAIResponsesShared();
      const messages = convertResponsesMessages(model, context, new Set(), {});
      const params: Record<string, unknown> = {
        model: model.id,
        input: messages,
        stream: true,
        store: false,
      };
      if (context.tools && context.tools.length > 0) {
        params.tools = convertResponsesTools(context.tools);
      }
      if (model.reasoning) {
        const level = options?.reasoning;
        // SimpleStreamOptions' ThinkingLevel has no "off" member; reasoning is
        // simply absent (undefined) when thinking is off.
        if (level) {
          const highLevels = new Set(["xhigh", "max"]);
          const mapped =
            model.thinkingLevelMap?.[level] ??
            (highLevels.has(level) ? "high" : level);
          params.reasoning = { effort: mapped, summary: "auto" };
        }
      }
      if (options?.maxTokens) params.max_output_tokens = options.maxTokens;
      if (options?.temperature !== undefined)
        params.temperature = options.temperature;

      const resp = await fetch(`${model.baseUrl}/responses`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
        signal: options?.signal,
      });
      if (!resp.ok || !resp.body) {
        const text = await resp.text().catch(() => "");
        throw new Error(`Aperture OpenAI error (${resp.status}): ${text}`);
      }

      stream.push({ type: "start", partial: output });
      await processResponsesStream(sseEvents(resp), output, stream, model, {});
      if (output.stopReason === "aborted" || output.stopReason === "error") {
        throw new Error("An unknown error occurred");
      }
      calculateCost(model, output.usage);
      stream.push({ type: "done", reason: output.stopReason, message: output });
      stream.end();
    } catch (error) {
      output.stopReason = options?.signal?.aborted ? "aborted" : "error";
      output.errorMessage =
        error instanceof Error ? error.message : String(error);
      stream.push({ type: "error", reason: output.stopReason, error: output });
      stream.end();
    }
  })();
  return stream;
}

interface ModelRoute {
  api: Api;
}

export function getApiForCompatibility(
  compatibility: ProviderCompatibility | undefined,
): Api {
  if (!compatibility) return "openai-completions";
  // Prefer the Responses API over chat completions when a provider claims
  // both: on this Aperture deployment, provider-level compatibility flags
  // are optimistic and don't reflect per-model reality — the Bedrock-hosted
  // OpenAI models (e.g. openai.gpt-5.4) report openai_chat: true but
  // actually reject /v1/chat/completions ("does not support the
  // '/v1/chat/completions' API") and only work through /v1/responses. This
  // also matches Aperture's own Codex integration guide, which routes these
  // models through wire_api = "responses".
  if (compatibility.openai_responses) return "openai-responses";
  if (compatibility.openai_chat) return "openai-completions";
  if (compatibility.anthropic_messages) return "anthropic-messages";
  if (compatibility.gemini_generate_content) return "google-generative-ai";
  if (compatibility.google_generate_content) return "google-vertex";
  if (compatibility.bedrock_converse) return "bedrock-converse-stream";
  return "openai-completions";
}

export function getBaseUrlForApi(
  api: Api,
  gatewayUrl: string,
  baseUrl: string,
): string {
  switch (api) {
    case "anthropic-messages":
      return gatewayUrl;
    case "google-generative-ai":
      return `${gatewayUrl}/v1beta`;
    case "google-vertex":
      return `${gatewayUrl}/v1`;
    // Aperture's native Bedrock-compatible surface lives at /bedrock, not /v1.
    // The default branch below would otherwise point bedrock_converse models
    // at the generic OpenAI-shaped base URL and fail with a protocol error.
    case "bedrock-converse-stream":
      return `${gatewayUrl}/bedrock`;
    default:
      return baseUrl;
  }
}

export function buildStreamSimple(routeByModelId: Map<string, ModelRoute>) {
  return (
    model: Model<Api>,
    context: Context,
    options?: SimpleStreamOptions,
  ): AssistantMessageEventStream => {
    const route = routeByModelId.get(model.id);
    const api = route?.api ?? "openai-completions";

    // pi-ai's built-in openai-responses provider always attaches an
    // Authorization header once any apiKey is configured; Aperture's /v1
    // surface rejects any present Authorization header on this deployment.
    // Route this compatibility mode through a header-less transport instead.
    if (api === "openai-responses") {
      return streamApertureOpenAIResponsesNoAuth(
        { ...model, api },
        context,
        options,
      );
    }

    const provider = getApiProvider(api);
    if (!provider) {
      throw new Error(`Unsupported Aperture provider API: ${api}`);
    }

    return provider.streamSimple({ ...model, api }, context, options);
  };
}
