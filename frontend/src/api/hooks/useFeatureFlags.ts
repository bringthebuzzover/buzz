/**
 * Feature flags, as resolved by the API.
 *
 * The server is the only authority. The SPA reads the values the API publishes
 * on `GET /api/config` and renders accordingly; it never evaluates a flag on
 * its own. That is what keeps the two sides in step: a commit pins the flag for
 * both the SPA and the API, and a half-finished deploy (new frontend, old API)
 * still renders what the running API actually supports.
 *
 * Usage:
 *
 *   const { enabled, isLoading } = useFeatureFlag("tiktok_identity");
 *
 * Rules:
 * - Treat a missing key, a failed request, or a loading state as OFF. A feature
 *   that is briefly hidden is recoverable; a feature that is briefly visible and
 *   then refuses to work is not.
 * - Hiding UI is never the gate. The API enforces the same flag, so a stale or
 *   tampered client cannot enable a feature the server has turned off.
 */
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../client";
import type { components } from "../generated/schema";

export type PublicConfigResponse = components["schemas"]["PublicConfigResponse"];

/** Flags the SPA knows about. Keys match the API's wire names exactly. */
export type FeatureFlag = "tiktok_identity";

const OFF: Record<FeatureFlag, boolean> = {
  tiktok_identity: false,
};

/**
 * Public config, including resolved feature flags.
 *
 * Short `staleTime` on purpose: a deploy should take effect on the next page
 * load, not after a long cache window.
 */
export function usePublicConfig() {
  return useQuery({
    queryKey: ["public-config"],
    queryFn: async () => {
      const { data } = await apiFetch<PublicConfigResponse>("/api/config");
      return data;
    },
    staleTime: 60_000,
    retry: 1,
  });
}

export function useFeatureFlags() {
  const { data, isLoading } = usePublicConfig();
  const remote = data?.features ?? {};
  const flags = { ...OFF, ...remote } as Record<FeatureFlag, boolean>;
  return { flags, isLoading };
}

export function useFeatureFlag(flag: FeatureFlag) {
  const { flags, isLoading } = useFeatureFlags();
  return { enabled: flags[flag] ?? false, isLoading };
}
