/**
 * Aggregated-metrics view types consumed by the per-drop and aggregate brand
 * dashboard components. The values themselves come from the backend brand
 * endpoints (GET /api/brands/me/aggregate, /me/drops, /me/engagement-series).
 */

/** Aggregated metrics for a single drop (rolled up across all orgs). */
export type DropAggregateMetrics = {
  dropId: string;
  totalPosts: number;
  totalLikes: number;
  totalComments: number;
  /** likes + comments. */
  totalEngagement: number;
  /** Sum of Instagram insights reach across linked posts and reels. */
  totalReach: number;
};

/** Aggregated metrics across all of a brand's drops. */
export type BrandAggregateMetrics = {
  brandId: string;
  totalDrops: number;
  totalPosts: number;
  totalLikes: number;
  totalComments: number;
  totalEngagement: number;
  totalReach: number;
  /** Distinct orgs that participated across all the brand's drops. */
  totalOrgs: number;
  /** Distinct campuses (location strings) reached. */
  totalCampuses: number;
};

/** A single point in the brand engagement-over-time chart. */
export type EngagementTimeSeriesPoint = {
  /** Timestamp at which engagement was sampled. */
  timestamp: number;
  /** Cumulative engagement (likes + comments) up to this point. */
  engagement: number;
  /** Cumulative Instagram insights reach up to this point. */
  reach: number;
};
