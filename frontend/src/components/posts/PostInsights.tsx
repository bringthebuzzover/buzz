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
 * thumbnail instead of under the caption, so the grid stays two-up and gets a
 * taller row gap. Same three tiles, same order, only the column is narrower.
 */
import { insightMetricsFor, type InsightSource } from "./insightMetrics";

type Props = {
  post: InsightSource;
  /** Tiles beside the thumbnail on phones: two-up, wider row gap, no top margin. */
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
            ? // `auto-fit` with a 4.25rem floor: two tiles up wherever the
              // column is wide enough (375px+), one per row only on the
              // narrowest phones where a 6-digit figure would otherwise run
              // into the next tile. The floor is deliberate: two columns need
              // 2x68 + 8px gap, which a 320px card cannot give but a 375px one
              // can by a few pixels.
              "grid grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))] gap-x-2 gap-y-4"
            : "grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]"
        }
      >
        {metrics.map((metric) => (
          <div key={metric.key} className="min-w-0">
            <dt className="text-xs text-quiet">{metric.label}</dt>
            <dd className="mt-0.5 text-sm tabular-nums text-primary">{metric.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
