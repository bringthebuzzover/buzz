/**
 * Compact insights row for one linked (or linkable) post.
 * Shared by the org campaign Linked posts card and the brand drop post list.
 *
 * No heading: the tiles sit under a caption that already carries the platform
 * icon and metrics, so "Instagram insights" / "TikTok insights" only repeated
 * what the row above already said. Dropping it also removes a line of height
 * from every card that has tiles.
 *
 * `stacked` is the phone placement: the tiles sit in a column beside the
 * thumbnail instead of under the caption, one per row at every phone width. The
 * fixed row count matters: the tile count decides how tall that column is, and
 * `PostCard` sizes the picture beside it to match. Same tiles, same order.
 */
import { insightMetricsFor, type InsightSource } from "./insightMetrics";
import { cn } from "../../theme/cn";

type Props = {
  post: InsightSource;
  /** Tiles beside the thumbnail on phones: narrower column, wider row gap, no top margin. */
  stacked?: boolean;
};

export default function PostInsights({ post, stacked = false }: Props) {
  const metrics = insightMetricsFor(post);
  if (!metrics || metrics.length === 0) return null;
  return (
    <div className={stacked ? "" : "mt-3"} data-testid="post-insights">
      <dl
        className={
          stacked
            ? // One tile per row at every phone width. The figures are now at most
              // five characters, so a single narrow column is enough, and a fixed
              // row count is what lets the picture beside it be sized to match:
              // three tiles stack to 146px, two to 92px. Two-up at wider phones
              // collapsed TikTok to one 38px row and left the picture 62px taller.
              "grid grid-cols-1 gap-y-4"
            : "grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]"
        }
      >
        {metrics.map((metric) => (
          <div key={metric.key} className="min-w-0">
            <dt className="text-xs text-quiet">{metric.label}</dt>
            <dd
              className={cn(
                "mt-0.5 text-sm tabular-nums text-primary",
                // Backstop only: figures are capped at five characters, so a
                // value should never need to break. Kept so a future longer
                // format wraps inside its own cell instead of drawing over the
                // tile beside it, since a number has no natural break point.
                stacked && "[overflow-wrap:anywhere]",
              )}
            >
              {metric.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
