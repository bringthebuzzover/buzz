/**
 * Labels and display values for the media insights already stored on a post.
 *
 * Only three Instagram figures are shown — Views, Shares, Reach — because those
 * are the ones a brand actually compares across platforms; reach is the only
 * audience figure, views and shares are the delivery figures. Saves, watch time,
 * skip rate, profile visits and follows stay in the database but are not
 * displayed. TikTok has no unique-reach metric (views are plays), so it shows
 * Views and Shares only. Null means the value was not stored and the tile is
 * dropped rather than shown as a dash. Zero is a real count.
 */

export const INSIGHT_MISSING = "\u2014";

export type InsightSource = {
  platform?: string | null;
  reach?: number | null;
  views?: number | null;
  shares?: number | null;
};

export type InsightMetric = {
  key: string;
  label: string;
  value: string;
};

export function formatInsightCount(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return INSIGHT_MISSING;
  return Math.round(value).toLocaleString("en-US");
}

export function insightMetricsFor(post: InsightSource): InsightMetric[] | null {
  const all =
    post.platform == null || post.platform === "instagram"
      ? instagramMetrics(post)
      : post.platform === "tiktok"
        ? tiktokMetrics(post)
        : null;
  if (all === null) return null;
  // Only show numbers we actually have. A row of em dashes is noise, and it
  // made the Instagram card several lines taller than the TikTok one for no
  // information gain. A post with nothing stored renders no insights block.
  return all.filter((metric) => metric.value !== INSIGHT_MISSING);
}

/**
 * Instagram: exactly three tiles, in this order — Views, Shares, Reach.
 * Reach is the only unique-audience figure; views and shares are delivery.
 * Saves, watch time, skip rate, profile visits and follows are stored but not
 * shown: they cluttered the card without changing a brand's decision.
 */
function instagramMetrics(post: InsightSource): InsightMetric[] {
  return [
    { key: "views", label: "Views", value: formatInsightCount(post.views) },
    { key: "shares", label: "Shares", value: formatInsightCount(post.shares) },
    { key: "reach", label: "Reach", value: formatInsightCount(post.reach) },
  ];
}

/**
 * TikTok: the same tile layout, with the metrics TikTok actually reports.
 * Deliberately no "Reach" — TikTok has no unique-accounts metric, and views are
 * plays, so a reach tile would be a different thing wearing the same label.
 */
function tiktokMetrics(post: InsightSource): InsightMetric[] {
  return [
    { key: "views", label: "Views", value: formatInsightCount(post.views) },
    { key: "shares", label: "Shares", value: formatInsightCount(post.shares) },
  ];
}
