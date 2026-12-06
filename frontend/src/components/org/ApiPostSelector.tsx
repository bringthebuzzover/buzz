/**
 * API-path post selector for an active campaign (Stage 7 strangler).
 *
 * Mirrors the demo `PostSelector` but is backed by the real API: lists the
 * org's posts (`useOrgPosts`), links/unlinks them to this campaign, and surfaces
 * auto-link suggestions with accept/dismiss. Enforces one-post-one-campaign by
 * disabling posts already linked to a different campaign.
 *
 * `readOnly` (links closed after the wrap grace period) hides all mutating affordances.
 */
import { useState } from "react";
import IgPreviousAccountBanner from "./IgPreviousAccountBanner";
import { useFeatureFlag } from "../../api/hooks/useFeatureFlags";
import {
  useAcceptSuggestion,
  useDismissSuggestion,
  useLinkPost,
  useOrgPosts,
  useOrgProfile,
  useRefreshOrgPosts,
  useSuggestions,
  useUnlinkPost,
  type PostItem,
  type Suggestion,
} from "../../api/hooks/useOrgHooks";
import { Button, ErrorBanner } from "../forms/controls";
import PostCard from "../posts/PostCard";
import { PostMeta } from "../posts/PostMeta";
import { Card, CardHeader } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Tabs } from "../ui/Tabs";
import { CompactEmptyState, Loader } from "../ui/EmptyState";
import { RemoteImage } from "../ui/RemoteImage";
import { TEXT } from "../../theme/tokens";
import { quietLinkClass } from "../ui/navItem";
import { cn } from "../../theme/cn";
import { normalizeTiktokConnectionStatus } from "../../types/orgTikTok";

type Props = {
  applicationId: string;
  readOnly?: boolean;
};

type PlatformTab = "instagram" | "tiktok";

const PLATFORM_TABS = [
  { id: "instagram" as const, label: "Instagram" },
  { id: "tiktok" as const, label: "TikTok" },
];

/** Pen row and card actions: 36px pills. */
const pillClass = "h-9 px-4";

export default function ApiPostSelector({ applicationId, readOnly = false }: Props) {
  const { enabled: tiktokEnabled } = useFeatureFlag("tiktok_identity");
  const { data: posts, isLoading } = useOrgPosts();
  const { data: profile } = useOrgProfile();
  const refreshPosts = useRefreshOrgPosts();
  const { data: suggestions } = useSuggestions(applicationId);
  const link = useLinkPost(applicationId);
  const unlink = useUnlinkPost(applicationId);
  const accept = useAcceptSuggestion(applicationId);
  const dismiss = useDismissSuggestion(applicationId);

  // Instagram and TikTok are listed separately: the two platforms report
  // different metrics, so mixing them in one list invites comparing a TikTok
  // view count with Instagram reach.
  const [platformTab, setPlatformTab] = useState<PlatformTab>("instagram");
  const activeTab: PlatformTab = tiktokEnabled ? platformTab : "instagram";
  const instagramPosts = (posts ?? []).filter((p: PostItem) => p.platform === "instagram");
  const tiktokPosts = (posts ?? []).filter((p: PostItem) => p.platform === "tiktok");
  const platformPosts = activeTab === "instagram" ? instagramPosts : tiktokPosts;
  const tiktokEmptyMessage = {
    unlinked: "Connect TikTok on your profile to sync your videos here.",
    connected: "No TikTok videos have been synced yet.",
    reconnect_required: "Reconnect TikTok on your profile to sync your videos here.",
    disabled: "TikTok isn't connected yet.",
  }[normalizeTiktokConnectionStatus(profile?.tiktokConnectionStatus)];

  const busy =
    link.isPending ||
    unlink.isPending ||
    accept.isPending ||
    dismiss.isPending ||
    refreshPosts.isPending;
  // Surface link/unlink/accept/dismiss failures (F8) — don't silently re-enable
  // the buttons leaving the user thinking the action worked.
  const mutationError = (link.error ||
    unlink.error ||
    accept.error ||
    dismiss.error) as Error | null;

  return (
    <div className="flex flex-col gap-10">
      {mutationError ? (
        <ErrorBanner>
          {mutationError.message || "Something went wrong. Please try again."}
        </ErrorBanner>
      ) : null}
      {!readOnly && suggestions && suggestions.length > 0 ? (
        <Card kind="panel" pad="card">
          <CardHeader
            className="mb-5"
            title="Suggested posts"
            description="We spotted these posts that look like they belong to this campaign."
          />
          <ul className="flex flex-col gap-3">
            {suggestions.map((s: Suggestion) => (
              <li
                key={s.postId}
                className="flex flex-wrap items-center gap-4 rounded-buzzField border border-buzz-yellowLine bg-accent-wash p-4"
              >
                <RemoteImage
                  src={s.thumbnailUrl}
                  label={s.caption || "Post"}
                  alt=""
                  fallback="placeholder"
                  className="h-14 w-14 shrink-0 rounded-buzzCard object-cover"
                />
                <div className="min-w-0 flex-1 basis-40">
                  <p className={cn(TEXT.body, "line-clamp-2 font-medium text-primary")}>
                    {s.caption || "(no caption)"}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-quiet">
                    <PostMeta
                      platform={s.platform}
                      showPlatformLabel
                      likes={s.likes}
                      comments={s.comments}
                      metricsStale={s.metricsStale}
                      staleTestId="suggestion-stale-marker"
                    />
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className={pillClass}
                    disabled={busy}
                    onClick={() => dismiss.mutate(s.postId)}
                  >
                    Dismiss
                  </Button>
                  <Button
                    type="button"
                    className={pillClass}
                    disabled={busy}
                    onClick={() => accept.mutate(s.postId)}
                  >
                    Confirm
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <IgPreviousAccountBanner />
      <Card kind="panel" pad="card">
        <CardHeader
          className="mb-5"
          title="Linked posts"
          description="One post can only belong to one campaign."
          actions={
            <button
              type="button"
              disabled={busy}
              onClick={() => refreshPosts.mutate()}
              title="Reload the posts BUZZ already synced — does not fetch from Instagram"
              className={quietLinkClass}
            >
              {refreshPosts.isPending ? "Reloading…" : "Show latest synced posts →"}
            </button>
          }
        />

        {tiktokEnabled ? (
          <Tabs
            label="Post platform"
            tabs={PLATFORM_TABS}
            value={activeTab}
            onChange={setPlatformTab}
            className="mb-5"
          />
        ) : null}

        {isLoading ? (
          <Loader label="Loading your posts…" className="py-8" />
        ) : platformPosts.length === 0 ? (
          <CompactEmptyState>
            {tiktokEnabled && activeTab === "tiktok"
              ? tiktokEmptyMessage
              : "No Instagram posts found for your account yet."}
          </CompactEmptyState>
        ) : (
          <ul className="flex flex-col gap-3" data-testid={`post-list-${activeTab}`}>
            {platformPosts.map((post: PostItem) => {
              const linkedHere = post.linkedApplicationId === applicationId;
              const conflict = post.linkedApplicationId != null && !linkedHere;
              return (
                <PostCard
                  key={post.id}
                  post={post}
                  thumb={post.thumbnailUrl ?? post.mediaUrl}
                  caption={post.caption || "(no caption)"}
                  meta={
                    <PostMeta
                      platform={post.platform}
                      likes={post.likes}
                      comments={post.comments}
                      postedAt={post.postedAt}
                      metricsStale={post.metricsStale}
                      staleTestId="post-stale-marker"
                    />
                  }
                  aside={
                    readOnly ? (
                      linkedHere ? (
                        <Chip dot className="shrink-0 text-primary">
                          Linked
                        </Chip>
                      ) : null
                    ) : conflict ? (
                      <Chip>Linked to another campaign</Chip>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        className={pillClass}
                        disabled={busy}
                        onClick={() =>
                          linkedHere ? unlink.mutate(post.id) : link.mutate(post.id)
                        }
                      >
                        {linkedHere ? "Unlink" : "Link"}
                      </Button>
                    )
                  }
                />
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
