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
import { Camera, Music2 } from "lucide-react";
import IgPreviousAccountBanner from "./IgPreviousAccountBanner";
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
import { formatInsightCount } from "../posts/insightMetrics";
import { relativePostTime } from "../../utils/relativePostTime";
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

function PlatformIcon({ platform }: { platform: string }) {
  const Icon = platform === "instagram" ? Camera : Music2;
  return <Icon size={12} aria-hidden className="shrink-0" />;
}

/** Platform name for a suggestion row. Unknown platforms stay unnamed. */
function platformLabel(platform: string): string | null {
  if (platform === "instagram") return "Instagram";
  if (platform === "tiktok") return "TikTok";
  return null;
}

export default function ApiPostSelector({ applicationId, readOnly = false }: Props) {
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
  const instagramPosts = (posts ?? []).filter((p: PostItem) => p.platform === "instagram");
  const tiktokPosts = (posts ?? []).filter((p: PostItem) => p.platform === "tiktok");
  const platformPosts = platformTab === "instagram" ? instagramPosts : tiktokPosts;
  const tiktokEmptyMessage = {
    unlinked: "Connect TikTok on your profile to sync your videos here.",
    connected: "No TikTok videos from the last 30 days were found yet.",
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
                    <PlatformIcon platform={s.platform} />
                    {platformLabel(s.platform) ? (
                      <span className="font-medium text-muted">
                        {platformLabel(s.platform)}
                      </span>
                    ) : null}
                    <span aria-hidden>·</span>
                    <span>
                      {`${formatInsightCount(s.likes)} likes · ${formatInsightCount(
                        s.comments,
                      )} comments`}
                    </span>
                    {s.metricsStale ? (
                      <>
                        <span aria-hidden>·</span>
                        <span data-testid="suggestion-stale-marker">
                          Final figures (account no longer connected)
                        </span>
                      </>
                    ) : null}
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

        <Tabs
          label="Post platform"
          tabs={PLATFORM_TABS}
          value={platformTab}
          onChange={setPlatformTab}
          className="mb-5"
        />

        {isLoading ? (
          <Loader label="Loading your posts…" className="py-8" />
        ) : platformPosts.length === 0 ? (
          <CompactEmptyState>
            {platformTab === "tiktok"
              ? tiktokEmptyMessage
              : "No Instagram posts found for your account yet."}
          </CompactEmptyState>
        ) : (
          <ul className="flex flex-col gap-3" data-testid={`post-list-${platformTab}`}>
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
                    <>
                      <PlatformIcon platform={post.platform} />
                      <span>{`${formatInsightCount(post.likes)} likes · ${formatInsightCount(post.comments)} comments`}</span>
                      <span aria-hidden>·</span>
                      <span>{relativePostTime(post.postedAt)}</span>
                      {post.metricsStale ? (
                        <>
                          <span aria-hidden>·</span>
                          <span data-testid="post-stale-marker">
                            Final figures (account no longer connected)
                          </span>
                        </>
                      ) : null}
                    </>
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
