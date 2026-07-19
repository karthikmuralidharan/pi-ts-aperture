import { describe, expect, test } from "vitest";
import { getApiForCompatibility, getBaseUrlForApi } from "./api-routing";

describe("getApiForCompatibility", () => {
  test("prefers openai_responses over openai_chat when a provider reports both", () => {
    // Regression: on at least one Aperture deployment, the Bedrock-hosted
    // OpenAI models (e.g. openai.gpt-5.4) report openai_chat: true in
    // /api/providers but actually reject /v1/chat/completions ("does not
    // support the '/v1/chat/completions' API") and only work through
    // /v1/responses. Prefer responses whenever a provider claims support
    // for both, matching Aperture's own Codex integration guide (which
    // routes these models through wire_api = "responses").
    expect(
      getApiForCompatibility({ openai_chat: true, openai_responses: true }),
    ).toBe("openai-responses");
  });

  test("falls back to openai_chat when responses isn't supported", () => {
    expect(getApiForCompatibility({ openai_chat: true })).toBe(
      "openai-completions",
    );
  });

  test("falls back through anthropic_messages, gemini, google, bedrock_converse in order", () => {
    expect(getApiForCompatibility({ anthropic_messages: true })).toBe(
      "anthropic-messages",
    );
    expect(getApiForCompatibility({ gemini_generate_content: true })).toBe(
      "google-generative-ai",
    );
    expect(getApiForCompatibility({ google_generate_content: true })).toBe(
      "google-vertex",
    );
    expect(getApiForCompatibility({ bedrock_converse: true })).toBe(
      "bedrock-converse-stream",
    );
  });

  test("defaults to openai-completions when compatibility is unset or empty", () => {
    expect(getApiForCompatibility(undefined)).toBe("openai-completions");
    expect(getApiForCompatibility({})).toBe("openai-completions");
  });
});

describe("getBaseUrlForApi", () => {
  const gatewayUrl = "http://ai-gateway.tail692491.ts.net";
  const baseUrl = `${gatewayUrl}/v1`;

  test("routes bedrock-converse-stream through the /bedrock surface, not /v1", () => {
    // Regression: falling through to the generic `baseUrl` default here
    // pointed bedrock_converse models at Aperture's OpenAI-shaped /v1 base
    // and failed with a protocol error; Aperture's native
    // Bedrock-compatible surface lives at /bedrock.
    expect(
      getBaseUrlForApi("bedrock-converse-stream", gatewayUrl, baseUrl),
    ).toBe(`${gatewayUrl}/bedrock`);
  });

  test("keeps existing per-api base URL overrides", () => {
    expect(getBaseUrlForApi("anthropic-messages", gatewayUrl, baseUrl)).toBe(
      gatewayUrl,
    );
    expect(getBaseUrlForApi("google-generative-ai", gatewayUrl, baseUrl)).toBe(
      `${gatewayUrl}/v1beta`,
    );
    expect(getBaseUrlForApi("google-vertex", gatewayUrl, baseUrl)).toBe(
      `${gatewayUrl}/v1`,
    );
  });

  test("falls back to the generic baseUrl for other apis (e.g. openai-responses)", () => {
    expect(getBaseUrlForApi("openai-responses", gatewayUrl, baseUrl)).toBe(
      baseUrl,
    );
    expect(getBaseUrlForApi("openai-completions", gatewayUrl, baseUrl)).toBe(
      baseUrl,
    );
  });
});
