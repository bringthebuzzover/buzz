import {
  formatCompactCount,
  formatInsightCount,
  INSIGHT_MISSING,
  insightMetricsFor,
} from "./insightMetrics";

describe("formatInsightCount", () => {
  it("renders an em dash for missing values and zero as zero", () => {
    expect(formatInsightCount(null)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(undefined)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(Number.NaN)).toBe(INSIGHT_MISSING);
    expect(formatInsightCount(0)).toBe("0");
  });

  it("compacts thousands and millions so a tile can never overflow", () => {
    // Five characters at most, whatever the figure: the tiles sit two-up beside
    // a thumbnail on a phone and an unbreakable nine-character number overlapped
    // its neighbour.
    expect(formatInsightCount(640)).toBe("640");
    expect(formatInsightCount(3300)).toBe("3.3k");
    expect(formatInsightCount(12400)).toBe("12.4k");
    expect(formatInsightCount(123000)).toBe("123k");
    expect(formatInsightCount(1234567)).toBe("1.2M");
    for (const value of [999, 1000, 12400, 999999, 1234567, 123456789]) {
      expect(formatCompactCount(value).length).toBeLessThanOrEqual(5);
    }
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

describe("formatCompactCount", () => {
  it("keeps exact numbers below a thousand", () => {
    expect(formatCompactCount(0)).toBe("0");
    expect(formatCompactCount(7)).toBe("7");
    expect(formatCompactCount(999)).toBe("999");
  });

  it("uses one decimal while the scaled figure is under a hundred", () => {
    expect(formatCompactCount(1200)).toBe("1.2k");
    expect(formatCompactCount(3300)).toBe("3.3k");
    expect(formatCompactCount(12400)).toBe("12.4k");
    expect(formatCompactCount(15400)).toBe("15.4k");
  });

  it("drops the decimal at a hundred so three digits plus the unit fit", () => {
    expect(formatCompactCount(123000)).toBe("123k");
    expect(formatCompactCount(210000)).toBe("210k");
  });

  it("steps up a unit instead of printing a thousand of the smaller one", () => {
    expect(formatCompactCount(999999)).toBe("1.0M");
    expect(formatCompactCount(1000000)).toBe("1.0M");
    expect(formatCompactCount(1234567)).toBe("1.2M");
    expect(formatCompactCount(12345678)).toBe("12.3M");
    expect(formatCompactCount(123456789)).toBe("123M");
    expect(formatCompactCount(1234567890)).toBe("1.2B");
  });

  it("rounds the way a person would say the number", () => {
    expect(formatCompactCount(1049)).toBe("1.0k");
    expect(formatCompactCount(1050)).toBe("1.1k");
    expect(formatCompactCount(9949)).toBe("9.9k");
    expect(formatCompactCount(9950)).toBe("10.0k");
  });

  it("stays within five characters across the whole realistic range", () => {
    const values = [
      0, 9, 99, 999, 1000, 1049, 9999, 10000, 99999, 100000, 999949, 999999,
      1_000_000, 9_999_999, 9_999_999_999, 1_234_567_890_123,
    ];
    for (const value of values) {
      expect(formatCompactCount(value).length).toBeLessThanOrEqual(5);
    }
  });
});
