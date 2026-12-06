/**
 * TanStack Query hooks for org-side API endpoints.
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../client";
import { useAuth } from "../../contexts/AuthContext";
import type { components } from "../generated/schema";
import {
  normalizeTiktokConnectionStatus,
  type TiktokConnectionStatus,
} from "../../types/orgTikTok";

type OrgProfileWire = Omit<
  components["schemas"]["OrgProfileResponse"],
  "tiktokConnectionStatus"
> & {
  /** Loose until every deploy emits the OpenAPI enum. */
  tiktokConnectionStatus?:
    | components["schemas"]["TiktokConnectionStatus"]
    | string
    | null;
};

export type OrgProfile = Omit<OrgProfileWire, "tiktokConnectionStatus"> & {
  tiktokConnectionStatus: TiktokConnectionStatus;
};

function normalizeOrgProfile(data: OrgProfileWire): OrgProfile {
  return {
    ...data,
    tiktokConnectionStatus: normalizeTiktokConnectionStatus(
      data.tiktokConnectionStatus,
    ),
  };
}
export type OrgIgChangeRequest =
  components["schemas"]["OrgIgChangeRequestResponse"];
export type OrgIgChangeRequestState =
  components["schemas"]["OrgIgChangeRequestState"];
export type OrgShippingChangeRequest =
  components["schemas"]["OrgShippingChangeRequestResponse"];
export type OrgShippingChangeRequestState =
  components["schemas"]["OrgShippingChangeRequestState"];
/** Editable PATCH body for `PATCH /api/orgs/me` (omit unchanged fields). */
export type OrgProfileUpdate = components["schemas"]["OrgProfileUpdate"];
export type PostItem = components["schemas"]["PostResponse"];
export type CampaignItem = components["schemas"]["CampaignListItem"];
export type CampaignDetail = components["schemas"]["CampaignDetailResponse"];
export type CampaignAggregate = components["schemas"]["CampaignAggregateResponse"];
export type Suggestion = components["schemas"]["SuggestionResponse"];

// ── Hooks ────────────────────────────────────────────────────────────────

export function useOrgProfile() {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["org-profile"],
    queryFn: async () => {
      const { data } = await apiFetch<OrgProfileWire>("/api/orgs/me");
      return normalizeOrgProfile(data);
    },
    enabled: status === "authenticated",
  });
}

export function useOrgIgChangeRequestState() {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["org-ig-change"],
    queryFn: async () => {
      const { data } = await apiFetch<OrgIgChangeRequestState>(
        "/api/orgs/me/ig-change-request",
      );
      return data;
    },
    enabled: status === "authenticated",
  });
}

export function useSubmitIgChangeRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      requestedHandle: string;
      reason: string;
    }) => {
      const { data } = await apiFetch<OrgIgChangeRequest>(
        "/api/orgs/me/ig-change-requests",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["org-ig-change"] });
      void queryClient.invalidateQueries({ queryKey: ["org-profile"] });
    },
  });
}

export function useOrgShippingChangeRequestState() {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["org-shipping-change"],
    queryFn: async () => {
      const { data } = await apiFetch<OrgShippingChangeRequestState>(
        "/api/orgs/me/shipping-change-request",
      );
      return data;
    },
    enabled: status === "authenticated",
  });
}

export function useSubmitOrgShippingChangeRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: components["schemas"]["OrgShippingChangeRequestCreate"]) => {
      const { data } = await apiFetch<OrgShippingChangeRequest>(
        "/api/orgs/me/shipping-change-requests",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["org-shipping-change"] });
      await queryClient.invalidateQueries({ queryKey: ["org-profile"] });
    },
  });
}

export function useUpdateOrgProfile(
  onSaved?: (profile: OrgProfile, payload: OrgProfileUpdate) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: OrgProfileUpdate) => {
      const { data } = await apiFetch<OrgProfileWire>("/api/orgs/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return normalizeOrgProfile(data);
    },
    onSuccess: (data, payload) => {
      const profile = queryClient.setQueryData(
        ["org-profile"],
        normalizeOrgProfile(data),
      );
      onSaved?.(profile, payload);
    },
  });
}

export function useOrgPosts() {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["org-posts"],
    queryFn: async () => {
      const { data } = await apiFetch<PostItem[]>("/api/orgs/me/posts");
      return data;
    },
    enabled: status === "authenticated",
  });
}

/** Reloads the stored post list from Buzz (does not pull from Meta/Instagram). */
export function useRefreshOrgPosts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data } = await apiFetch<PostItem[]>("/api/orgs/me/posts/refresh", {
        method: "POST",
      });
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["org-posts"], data);
    },
  });
}

export function useCampaigns() {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["campaigns"],
    queryFn: async () => {
      const { data } = await apiFetch<CampaignItem[]>("/api/campaigns");
      return data;
    },
    enabled: status === "authenticated",
  });
}

export function useCampaignDetail(applicationId: string | undefined) {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["campaign-detail", applicationId],
    queryFn: async () => {
      const { data } = await apiFetch<CampaignDetail>(
        `/api/campaigns/${applicationId}`,
      );
      return data;
    },
    enabled: status === "authenticated" && !!applicationId,
  });
}

export function useCampaignAggregate(applicationId: string | undefined) {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["campaign-aggregate", applicationId],
    queryFn: async () => {
      const { data } = await apiFetch<CampaignAggregate>(
        `/api/campaigns/${applicationId}/aggregate`,
      );
      return data;
    },
    enabled: status === "authenticated" && !!applicationId,
  });
}

export function useSuggestions(applicationId: string | undefined) {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["suggestions", applicationId],
    queryFn: async () => {
      const { data } = await apiFetch<Suggestion[]>(
        `/api/campaigns/${applicationId}/suggestions`,
      );
      return data;
    },
    enabled: status === "authenticated" && !!applicationId,
  });
}

export function useLinkPost(applicationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => {
      const { data } = await apiFetch<PostItem>(
        `/api/campaigns/${applicationId}/link-post`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ postId }),
        },
      );
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaign-aggregate", applicationId] });
      queryClient.invalidateQueries({ queryKey: ["suggestions", applicationId] });
      queryClient.invalidateQueries({ queryKey: ["org-posts"] });
    },
  });
}

export function useUnlinkPost(applicationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => {
      await apiFetch<void>(`/api/campaigns/${applicationId}/link-post`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaign-aggregate", applicationId] });
      queryClient.invalidateQueries({ queryKey: ["suggestions", applicationId] });
      queryClient.invalidateQueries({ queryKey: ["org-posts"] });
    },
  });
}

export function useAcceptSuggestion(applicationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => {
      await apiFetch(
        `/api/campaigns/${applicationId}/suggestions/${postId}/accept`,
        { method: "POST" },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaign-aggregate", applicationId] });
      queryClient.invalidateQueries({ queryKey: ["suggestions", applicationId] });
      queryClient.invalidateQueries({ queryKey: ["org-posts"] });
    },
  });
}

export function useDismissSuggestion(applicationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => {
      await apiFetch(
        `/api/campaigns/${applicationId}/suggestions/${postId}/dismiss`,
        { method: "POST" },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["suggestions", applicationId] });
    },
  });
}

/** A change to the caller's own seat: refresh My Campaigns and that campaign. */
function useSeatMutation<T>(
  applicationId: string,
  send: (input: T) => Promise<unknown>,
  affectedDropId?: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: T) => {
      await send(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      await queryClient.invalidateQueries({ queryKey: ["campaign-detail", applicationId] });
      if (affectedDropId) {
        await queryClient.invalidateQueries({ queryKey: ["org-drop-feed"] });
        await queryClient.invalidateQueries({ queryKey: ["drop-detail", affectedDropId] });
      }
    },
  });
}

/** Leave a drop: free before anything ships; after that only BUZZ can end the seat. */
export const useWithdrawCampaign = (applicationId: string, dropId?: string) =>
  useSeatMutation<void>(applicationId, () =>
    apiFetch(`/api/campaigns/${applicationId}/withdraw`, { method: "POST" }),
    dropId,
  );

/** "I received the package" (or undo): the org confirms its package arrived. */
export const useSetCampaignDelivered = (applicationId: string) =>
  useSeatMutation<boolean>(applicationId, (delivered) =>
    apiFetch(`/api/campaigns/${applicationId}/delivered`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delivered }),
    }),
  );
