/**
 * Pen `Post / Card`: thumbnail (or the image-off placeholder), caption, a
 * metric line, then the insight tiles. `aside` holds the row action.
 * Shared by the org post picker and the brand drop post list.
 *
 * Layout notes: the caption is clamped to two lines so an essay-length caption
 * cannot push the action button out of view, and the thumbnail is a fixed box so
 * cards keep a predictable rhythm regardless of media aspect ratio.
 */
import type { ReactNode } from "react";
import PostInsights from "./PostInsights";
import type { InsightSource } from "./insightMetrics";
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
  return (
    <li
      className={cn(
        SURFACE.tile,
        PAD.default,
        "group flex flex-col gap-4 transition-colors hover:border-line sm:flex-row sm:items-start",
      )}
    >
      <div className="flex min-w-0 flex-1 items-stretch gap-3 sm:items-start sm:gap-4">
        {showThumb ? (
          <RemoteImage
            src={thumb}
            label="Post"
            alt=""
            fallback="placeholder"
            className="w-20 shrink-0 self-stretch min-h-[120px] rounded-buzzCard border border-line object-cover sm:h-[120px] sm:w-24 sm:self-auto"
          />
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
          <PostInsights post={post} />
        </div>
      </div>
      {aside}
    </li>
  );
}
