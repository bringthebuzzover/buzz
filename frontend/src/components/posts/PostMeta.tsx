/**
 * Shared metadata line for post cards and suggestion rows: platform badge
 * (icon + optional name), likes/comments, optional relative time, and the
 * stale-figures marker when an account is no longer connected.
 */
import { Camera, Music2 } from "lucide-react";
import { formatInsightCount } from "./insightMetrics";
import { relativePostTime } from "../../utils/relativePostTime";

export function PlatformIcon({ platform }: { platform: string }) {
  if (platform === "instagram") {
    return <Camera size={12} aria-hidden className="shrink-0" />;
  }
  if (platform === "tiktok") {
    return <Music2 size={12} aria-hidden className="shrink-0" />;
  }
  return null;
}

/** Human-readable platform name. Unknown platforms stay unnamed. */
export function platformLabel(platform: string): string | null {
  if (platform === "instagram") return "Instagram";
  if (platform === "tiktok") return "TikTok";
  return null;
}

export function PostMeta({
  platform,
  showPlatformLabel = false,
  likes,
  comments,
  postedAt,
  metricsStale = false,
  staleTestId,
}: {
  platform: string;
  showPlatformLabel?: boolean;
  likes: number;
  comments: number;
  postedAt?: number | null;
  metricsStale?: boolean;
  staleTestId?: string;
}) {
  const label = showPlatformLabel ? platformLabel(platform) : null;
  const postedTime = postedAt != null ? relativePostTime(postedAt) : "";

  return (
    <>
      {/*
       * Two units, not five fragments: the row may wrap between "[icon] 0 likes ·
       * 0 comments" and "24h ago" but never inside the counts, and never
       * leaving the platform icon orphaned on its own line.
       */}
      <span className="inline-flex items-center gap-x-1 sm:gap-x-1.5 max-sm:basis-full">
        <PlatformIcon platform={platform} />
        {label ? (
          <>
            <span className="font-medium text-muted">{label}</span>
            <span aria-hidden>·</span>
          </>
        ) : null}
        <span data-post-meta-figures>
          {`${formatInsightCount(likes)} likes · ${formatInsightCount(
            comments,
          )} comments`}
        </span>
      </span>
      {postedTime ? (
        <span
          className="inline-flex items-center gap-x-1.5 max-sm:basis-full"
          data-post-meta-time
        >
          <span aria-hidden className="max-sm:hidden">
            {"·"}
          </span>
          <span>{postedTime}</span>
        </span>
      ) : null}
      {metricsStale ? (
        <span className="inline-flex items-center gap-x-1.5 max-sm:basis-full">
          <span aria-hidden className="max-sm:hidden">
            {"· "}
          </span>
          <span data-testid={staleTestId}>
            Final figures (account no longer connected)
          </span>
        </span>
      ) : null}
    </>
  );
}
