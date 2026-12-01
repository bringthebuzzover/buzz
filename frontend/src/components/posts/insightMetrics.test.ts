import {
  formatInsightCount,
  formatSkipRate,
  formatWatchMs,
  INSIGHT_MISSING,
  insightMetricsFor,
} from "./insightMetrics";

describe("formatInsightCount", () => {
  it("renders an em dash for missing values and zero as zero", () => {
    expect(formatInsightCount(null)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(undefined)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(Number.NaN)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(0)).toBe("0");
    expect(formatInsightCount(12400)).toBe("12,400");
  });
});

describe("formatWatchMs", () => {
  it("converts stored milliseconds into a duration", () => {
    expect(formatWatchMs(null)).toBe(INSIGHT_MISSING);
    expect(formatWatchMs(0)).toBe("0s");
    expect(formatWatchMs(1200)).toBe("1.2s");
    expect(formatWatchMs(48000)).toBe("48s");
    expect(formatWatchMs(125000)).toBe("2m 5s");
  });
});

describe("formatSkipRate", () => {
  it("renders Graph's percentage without scaling it again", () => {
    expect(formatSkipRate(null)).toBe(INSIGHT_MISSING);
    expect(formatSkipRate(undefined)).toBe(INSIGHT_MISSING);
    expect(formatSkipRate(Number.NaN)).toBe(INSIGHT_MISSING);
    expect(formatSkipRate(0)).toBe("0%");
    expect(formatSkipRate(0.4)).toBe("0.4%");
    expect(formatSkipRate(18.5)).toBe("18.5%");
    expect(formatSkipRate(37)).toBe("37%");
    // The live bug: 62.8 percentage points were shown as 6280%.
    expect(formatSkipRate(62.8)).toBe("62.8%");
    expect(formatSkipRate(100)).toBe("100%");
  });

  it("never renders a skip rate above 100%", () => {
    expect(formatSkipRate(100.04)).toBe("100%");
    expect(formatSkipRate(100.06)).toBe("100%");
    expect(formatSkipRate(6280)).toBe("100%");
    expect(formatSkipRate(-4)).toBe("0%");
  });
});

describe("insightMetricsFor", () => {
  it("lists only the feed metrics we have values for", () => {
    const labels = insightMetricsFor({
      platform: "instagram",
      mediaProductType: "FEED",
      reach: 10,
      views: null,
      saved: 0,
      shares: 4,
      profileVisits: 3,
      follows: 1,
    })?.map((metric) => metric.label);
    // Total interactions and Profile activity are intentionally gone: the
    // first duplicates figures already on the row, the second is ambiguous.
    // Missing values are dropped rather than shown as an em dash.
    expect(labels).toEqual(["Reach", "Saves", "Shares", "Profile visits", "Follows"]);
  });

  it("renders no insights at all when nothing has synced", () => {
    expect(
      insightMetricsFor({
        platform: "instagram",
        mediaProductType: "FEED",
        reach: null,
        views: null,
        saved: null,
        shares: null,
      }),
    ).toEqual([]);
  });

  it("lists reel insights and hides profile metrics", () => {
    const metrics = insightMetricsFor({
      platform: "instagram",
      mediaProductType: "REELS",
      reach: 500,
      igReelsAvgWatchTime: 1200,
      reelsSkipRate: 62.8,
    });
    expect(metrics?.map((metric) => metric.label)).toEqual([
      "Reach",
      "Avg watch time",
      "Skip rate",
    ]);
    expect(metrics?.find((metric) => metric.key === "igReelsAvgWatchTime")?.value).toBe(
      "1.2s",
    );
    expect(metrics?.find((metric) => metric.key === "reelsSkipRate")?.value).toBe("62.8%");
    // Views had no stored value, so it is not listed at all.
    expect(metrics?.some((metric) => metric.key === "views")).toBe(false);
  });

  it("lists TikTok metrics without a reach tile", () => {
    // TikTok reports plays, not unique accounts, so a Reach tile would lie.
    const labels = insightMetricsFor({
      platform: "tiktok",
      mediaProductType: "FEED",
      views: 41000,
      shares: 12,
    })?.map((metric) => metric.label);
    expect(labels).toEqual(["Views", "Shares"]);
    expect(labels).not.toContain("Reach");
  });

  it("skips unknown platforms", () => {
    expect(insightMetricsFor({ platform: "linkedin", reach: 10 })).toBeNull();
  });
});
