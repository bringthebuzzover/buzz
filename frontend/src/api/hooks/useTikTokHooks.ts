/**
 * TikTok bind / disconnect hooks.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch, ApiError } from "../client";
import type { components } from "../generated/schema";

type TiktokBindStartWire = components["schemas"]["TiktokBindStartResponse"] & {
  /** Legacy snake_case until all API deploys match OpenAPI. */
  authorize_url?: string;
};

export function useTikTokBindStart() {
  return useMutation({
    mutationFn: async () => {
      const { data } = await apiFetch<TiktokBindStartWire>(
        "/api/auth/tiktok/bind-start",
        { method: "POST" },
      );
      const url = data.authorizeUrl ?? data.authorize_url;
      if (!url) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Bind start response missing authorize URL.",
          500,
        );
      }
      return { authorizeUrl: url };
    },
  });
}

export function useTikTokDisconnect() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data } = await apiFetch<
        components["schemas"]["TiktokDisconnectResponse"]
      >("/api/orgs/me/tiktok/disconnect", { method: "POST" });
      return { revoked: Boolean(data.revoked) };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["org-profile"] });
    },
  });
}

export function useTikTokRefreshProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data } = await apiFetch<
        components["schemas"]["OrgTiktokProfileResponse"]
      >("/api/orgs/me/tiktok/refresh-profile", { method: "POST" });
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["org-profile"] });
    },
  });
}

/**
 * Undo a connect the org declined to confirm. Bound to the `openId` the
 * callback reported, so it cannot remove a different account.
 */
export function useTikTokDiscardUnconfirmed() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (openId: string) => {
      const { data } = await apiFetch<
        components["schemas"]["TiktokDisconnectResponse"]
      >("/api/orgs/me/tiktok/discard-unconfirmed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ openId }),
      });
      return { revoked: Boolean(data.revoked) };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["org-profile"] });
    },
  });
}