/**
 * Chart range presets. Each maps to the two query params
 * `GET /api/brands/me/engagement-series` already accepts, so switching range is
 * a refetch, never a client-side slice of a too-short series.
 *
 * The window is anchored on the brand's latest post, not on today, so "Week"
 * means the last 7 days of activity for a brand that has gone quiet.
 */
export type EngagementRange = "week" | "month" | "year";

export const ENGAGEMENT_RANGES: Record<
  EngagementRange,
  { label: string; days: number; bucketCount: number }
> = {
  week: { label: "Week", days: 7, bucketCount: 7 },
  month: { label: "Month", days: 30, bucketCount: 30 },
  year: { label: "Year", days: 365, bucketCount: 12 },
};

export const DEFAULT_ENGAGEMENT_RANGE: EngagementRange = "month";
