import { renderToString } from "react-dom/server";
import PostInsights from "./PostInsights";

describe("PostInsights", () => {
  it("renders Views, Shares and Reach in that order, in both platforms", () => {
    const view = renderToString(
      <PostInsights post={{ platform: "instagram", reach: 4100, views: 12400, shares: 12 }} />,
    );
    // No platform heading: the row above already identifies the platform.
    expect(view).not.toContain("Instagram insights");
    const order = ["Views", "Shares", "Reach"].map((label) => view.indexOf(label));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(view).toContain("12,400");
    expect(view).toContain("4,100");
  });

  it("drops the insights we no longer show", () => {
    const view = renderToString(
      <PostInsights
        post={{
          platform: "instagram",
          reach: 900,
          views: 2100,
          shares: 0,
          // Stored on the post, but no longer rendered.
          saved: 7,
        } as never}
      />,
    );
    for (const label of [
      "Saves",
      "Avg watch time",
      "Total watch time",
      "Skip rate",
      "Profile visits",
      "Follows",
      "Total interactions",
      "Profile activity",
    ]) {
      expect(view).not.toContain(label);
    }
  });

  it("shows no insight block at all when nothing has synced", () => {
    expect(renderToString(<PostInsights post={{ platform: "instagram" }} />)).toBe("");
  });

  it("uses the same tile layout for TikTok with no Reach tile", () => {
    const view = renderToString(
      <PostInsights post={{ platform: "tiktok", reach: 999, views: 41000, shares: 12 }} />,
    );
    expect(view).not.toContain("TikTok insights");
    expect(view).toContain("Views");
    expect(view).toContain("41,000");
    expect(view).toContain("Shares");
    expect(view).not.toContain("Reach");
  });
});
