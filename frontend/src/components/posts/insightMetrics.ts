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
  return formatCompactCount(value);
}

/** Units in order. The last one only matters for absurd numbers, never BUZZ data. */
const COMPACT_UNITS = ["k", "M", "B", "T"] as const;

/**
 * Compact figure for a tile or a count line: never wider than 5 characters.
 *
 * Under 1,000 the exact number is short enough already ("640", "999"). Above
 * that one decimal is kept while the scaled value is under 100 and dropped at
 * 100 and over, which is what bounds the string:
 *
 *     1.2k   12.3k   123k   1.2M   12.3M   123M
 *
 * Full numbers were breaking layouts: "1,234,567" is nine characters of
 * unbreakable text and could not fit a two-up tile on a narrow phone. A brand
 * reads the order of magnitude here and opens the post for the exact figure.
 */
export function formatCompactCount(value: number): string {
  // Counts are non-negative everywhere they come from (integer columns defaulted
  // to 0, importers filter negatives). Clamping keeps the five-character promise
  // for bad data too: "-12.4k" would be six.
  const rounded = Math.max(0, Math.round(value));
  if (!Number.isFinite(rounded)) return INSIGHT_MISSING;
  if (rounded < 1000) return String(rounded);

  let scaled = rounded / 1000;
  let unit = 0;
  // Step up a unit while the number would not fit three digits. The threshold is
  // 999.5, not 1000, because figures from 99.95 up are rounded to a whole
  // number: 999,949 would otherwise round to "1000k".
  while (scaled >= 999.5 && unit < COMPACT_UNITS.length - 1) {
    scaled /= 1000;
    unit += 1;
  }

  const shown = scaled < 99.95 ? (Math.round(scaled * 10) / 10).toFixed(1) : String(Math.round(scaled));
  return `${shown}${COMPACT_UNITS[unit]}`;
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
