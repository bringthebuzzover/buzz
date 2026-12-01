import { renderToString } from "react-dom/server";
import PostInsights from "./PostInsights";
import { INSIGHT_MISSING } from "./insightMetrics";

describe("PostInsights", () => {
  it("renders only the feed metrics that have values", () => {
    const view = renderToString(
      <PostInsights
        post={{
          platform: "instagram",
          mediaProductType: "FEED",
          reach: 1240,
          views: null,
          saved: 0,
          shares: 18,
          totalInteractions: 88,
          profileVisits: 12,
          profileActivity: null,
          follows: 2,
        }}
      />,
    );
    // No platform heading: the row above already identifies the platform.
    expect(view).not.toContain("Instagram insights");
    expect(view).toContain("Reach");
    expect(view).toContain("1,240");
    // Views had no stored value: dropped, not shown as a dash.
    expect(view).not.toContain("Views");
    expect(view).toContain("Saves");
    expect(view).toContain(">0<");
    expect(view).not.toContain("Avg watch time");
    expect(view).not.toContain("undefined");
    expect(view).not.toContain("NaN");
  });

  it("uses the same tile layout for TikTok with no heading", () => {
    const view = renderToString(
      <PostInsights
        post={{ platform: "tiktok", mediaProductType: "FEED", views: 41000, shares: 12 }}
      />,
    );
    expect(view).not.toContain("TikTok insights");
    expect(view).toContain("41,000");
    expect(view).toContain("Shares");
    expect(view).not.toContain("Reach");
    expect(view).toContain("Views");
  });

  it("drops the duplicate and ambiguous Instagram rows", () => {
    const view = renderToString(
      <PostInsights
        post={{
          platform: "instagram",
          mediaProductType: "FEED",
          reach: 900,
          totalInteractions: 120,
          profileActivity: 3,
          profileVisits: 7,
        }}
      />,
    );
    expect(view).not.toContain("Total interactions");
    expect(view).not.toContain("Profile activity");
    expect(view).toContain("Profile visits");
  });
});
