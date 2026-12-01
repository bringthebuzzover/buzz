/**
 * Compact insights row for one linked (or linkable) post.
 * Shared by the org campaign Linked posts card and the brand drop post list.
 * Pen `Post / Card` insights: quiet label, then a KV grid that fills its width.
 *
 * Renders the same tile layout for Instagram and TikTok so the two post tabs
 * read alike; only the heading and the available metrics differ.
 */
import { insightMetricsFor, type InsightSource } from "./insightMetrics";

type Props = {
  post: InsightSource;
};

export default function PostInsights({ post }: Props) {
  const metrics = insightMetricsFor(post);
  if (!metrics || metrics.length === 0) return null;
  const heading = post.platform === "tiktok" ? "TikTok insights" : "Instagram insights";
  return (
    <div className="mt-4 flex flex-col gap-3" data-testid="post-insights">
      <p className="text-xs tracking-[0.03em] text-quiet">{heading}</p>
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-3">
        {metrics.map((metric) => (
          <div key={metric.key}>
            <dt className="text-xs text-quiet">{metric.label}</dt>
            <dd className="mt-1 text-sm tabular-nums text-primary">{metric.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
