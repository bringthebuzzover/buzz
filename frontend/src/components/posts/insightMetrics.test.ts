import { formatInsightCount, INSIGHT_MISSING, insightMetricsFor } from "./insightMetrics";

describe("formatInsightCount", () => {
  it("renders an em dash for missing values and zero as zero", () => {
    expect(formatInsightCount(null)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(undefined)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(Number.NaN)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(0)).toBe("0");
    expect(formatInsightCount(12400)).toBe("12,400");
  });
});

describe("insightMetricsFor", () => {
  const FULL = {
    platform: "instagram",
    reach: 4100,
    views: 12400,
    shares: 12,
  };

  it("lists Views, Shares, Reach in that order for Instagram", () => {
    expect(insightMetricsFor(FULL)?.map((metric) => metric.label)).toEqual([
      "Views",
      "Shares",
      "Reach",
    ]);
  });

  it("keeps the order and drops only the tiles with no stored value", () => {
    const metrics = insightMetricsFor({ platform: "instagram", reach: 900, shares: 0 });
    // Views had no stored value: dropped, and the survivors keep their order.
    expect(metrics?.map((metric) => metric.label)).toEqual(["Shares", "Reach"]);
    expect(metrics?.find((metric) => metric.key === "shares")?.value).toBe("0");
  });

  it("shows nothing but Views and Shares for TikTok", () => {
    // TikTok reports plays, not unique accounts, so a Reach tile would lie.
    const labels = insightMetricsFor({
      platform: "tiktok",
      reach: 999,
      views: 41000,
      shares: 12,
    })?.map((metric) => metric.label);
    expect(labels).toEqual(["Views", "Shares"]);
  });

  it("renders no insights at all when nothing has synced", () => {
    expect(insightMetricsFor({ platform: "instagram" })).toEqual([]);
    expect(insightMetricsFor({ platform: "tiktok" })).toEqual([]);
  });

  it("skips unknown platforms", () => {
    expect(insightMetricsFor({ platform: "linkedin", reach: 10 })).toBeNull();
  });
});
