/**
 * Pen `Post / Card`: thumbnail (or the image-off placeholder), caption, a
 * metric line, then the insight tiles. `aside` holds the row action.
 * Shared by the org post picker and the brand drop post list.
 *
 * Layout notes: the caption is clamped to two lines so an essay-length caption
 * cannot push the action button out of view, and the thumbnail is a fixed box so
 * cards keep a predictable rhythm regardless of media aspect ratio.
 *
 * Below `sm` the insight tiles (Views / Shares / Reach) move up beside the
 * thumbnail, so the numbers a brand scans first sit next to the picture instead
 * of under two lines of caption. The caption and the like/time line stay full
 * width below the pair, in their original order. The thumbnail keeps its 4:5
 * box at every width — scaled down on phones, never stretched to fill the row.
 */
import type { ReactNode } from "react";
import PostInsights from "./PostInsights";
import { insightMetricsFor, type InsightSource } from "./insightMetrics";
import { displayableImageSrc, RemoteImage } from "../ui/RemoteImage";
import { PAD, SURFACE, TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";

export default function PostCard({
  post,
  thumb,
  caption,
  meta,
  aside,
  hideEmptyThumb = false,
}: {
  post: InsightSource;
  thumb: string | null | undefined;
  caption: ReactNode;
  meta?: ReactNode;
  aside?: ReactNode;
  /** Skip the image-off box when this post has no picture. */
  hideEmptyThumb?: boolean;
}) {
  const showThumb = !hideEmptyThumb || displayableImageSrc(thumb) != null;
  // `insightMetricsFor` returns an empty array (not null) when nothing has
  // synced, so length is the real test. Rendering the wrapper anyway leaves an
  // empty flex column beside the thumbnail, which reads as a stray gap.
  const metricCount = insightMetricsFor(post)?.length ?? 0;
  const hasInsights = metricCount > 0;
  const stackedInsights = hasInsights ? <PostInsights post={post} stacked /> : null;
  return (
    <li
      className={cn(
        SURFACE.tile,
        PAD.default,
        "group flex flex-col gap-4 transition-colors hover:border-line sm:flex-row sm:items-start",
      )}
    >
      {showThumb ? (
        <div className="flex items-start gap-3 sm:block">
          <RemoteImage
            src={thumb}
            label="Post"
            alt=""
            fallback="placeholder"
            className={cn(
              // 4:5 at every width, as before.
              "aspect-[4/5] shrink-0 rounded-buzzCard border border-line object-cover",
              // The stat column is one tile wide at every phone width, so its
              // height is fixed by tile count and the picture must be sized to
              // match it: three tiles stack to ~145px, which at 4:5 needs 116px of
              // width; two tiles stack to ~93px, needing 74px. That keeps the two
              // halves level instead of the picture being stranded short (or
              // taller, if the tiles went two-up).
              "w-20",
              metricCount >= 3
                ? "max-sm:w-[7.25rem]"
                : metricCount === 2
                  ? "max-sm:w-[4.625rem]"
                  : "w-20",
              // Desktop keeps the original fixed 96x120 box.
              "sm:aspect-auto sm:h-[120px] sm:w-24",
            )}
          />
          {hasInsights ? (
            <div className="min-w-0 flex-1 self-center sm:hidden">{stackedInsights}</div>
          ) : null}
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className={cn(TEXT.body, "line-clamp-2 font-medium text-primary")}>
          {caption}
        </div>
        {meta != null ? (
          <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-quiet">
            {meta}
          </p>
        ) : null}
        {/* With a thumbnail the tiles already sit beside it on phones, so this
            copy is desktop-only; without one there is nothing to pair them with. */}
        {hasInsights ? (
          <div className={showThumb ? "hidden sm:block" : undefined}>
            <PostInsights post={post} />
          </div>
        ) : null}
      </div>
      {aside != null ? (
        <div className="flex shrink-0 justify-end">{aside}</div>
      ) : null}
    </li>
  );
}
