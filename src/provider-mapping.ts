import type { Api, Model } from "@earendil-works/pi-ai";
import type { ApertureProvider } from "./api/types";
import type { DedicatedProviderConfig } from "./shared/config/loader";

/**
 * Match local Pi providers against Aperture gateway providers.
 *
 * The `/api/providers` endpoint already filters providers by grant scope
 * (enabled/disabled, role grants), so we match exclusively by provider id
 * against what the gateway exposes. No base-URL matching is performed; the
 * admin-only `/aperture/config` endpoint and its base URLs are no longer
 * consulted here.
 */
export function mapProxyProviders(
  localModels: readonly Model<Api>[],
  gatewayProviders: ApertureProvider[],
  existingProviders: { id: string; shouldCheckGatewayModels?: boolean }[],
) {
  const names = new Map(
    gatewayProviders.map((provider) => [provider.id, provider.name]),
  );
  const gatewayProviderIds = new Set(
    gatewayProviders.map((provider) => provider.id),
  );
  const hasBedrockGatewayProvider = gatewayProviders.some(
    (provider) => provider.compatibility.bedrock_converse,
  );
  const existing = new Map(
    existingProviders.map((provider) => [provider.id, provider]),
  );

  return Array.from(
    localModels.reduce((providers, model) => {
      if (model.provider === "aperture") return providers;
      const matchesBedrockGateway =
        model.api === "bedrock-converse-stream" && hasBedrockGatewayProvider;
      if (!gatewayProviderIds.has(model.provider) && !matchesBedrockGateway)
        return providers;
      providers.add(model.provider);
      return providers;
    }, new Set<string>()),
  )
    .sort((a, b) => a.localeCompare(b))
    .map((id) => ({
      id,
      name:
        names.get(id) ??
        (id === "amazon-bedrock" && hasBedrockGatewayProvider
          ? gatewayProviders.find(
              (provider) => provider.compatibility.bedrock_converse,
            )?.name
          : undefined),
      shouldCheckGatewayModels:
        existing.get(id)?.shouldCheckGatewayModels ?? true,
    }));
}

export function mapDedicatedProviders(
  gatewayProviders: ApertureProvider[],
  existingProviders: DedicatedProviderConfig[],
): DedicatedProviderConfig[] {
  const existing = new Map(
    existingProviders.map((provider) => [provider.id, provider]),
  );

  return gatewayProviders.map((provider) => ({
    id: provider.id,
    name: provider.name,
    enabled: existing.get(provider.id)?.enabled ?? true,
  }));
}
