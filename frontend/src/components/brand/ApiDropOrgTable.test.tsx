/**
 * An erased org stays on the participant list as an anonymized frozen row.
 * A live org still shows its linked post and insights.
 */
import { renderToString } from "react-dom/server";
import ApiDropOrgTable from "./ApiDropOrgTable";
import type { BrandDropApplicant, BrandDropPost } from "../../api/hooks/useBrandHooks";
import { INSIGHT_MISSING } from "../posts/insightMetrics";

const erased: BrandDropApplicant = {
  id: "app-1",
  dropId: "drop-1",
  orgId: "org-1",
  orgName: "Deleted organization",
  university: "",
  metricsFrozenAt: Date.UTC(2026, 9, 28),
  instagramHandle: "",
  category: null,
  followerCount: 100,
  memberCount: 40,
  pitch: null,
  decision: "accepted",
  decisionAt: Date.now(),
  decisionSentAt: Date.now(),
  appliedAt: Date.now(),
  allocatedUnits: null,
  deliveryAddress: null,
  accountErased: true,
  shipments: [],
  attributedComments: 0,
  attributedEngagement: 0,
  attributedLikes: 0,
  attributedPostCount: 0,
  posts: [],
};

const linkedPost: BrandDropPost = {
  id: "post-1",
  url: "https://instagram.com/p/example",
  mediaUrl: null,
  thumbnailUrl: null,
  caption: "Morning workout fuel",
  mediaType: "IMAGE",
  mediaProductType: "FEED",
  postedAt: 1,
  likes: 410,
  comments: 22,
  metricsStale: false,
  platform: "instagram",
  reach: 900,
  views: null,
  saved: 7,
  shares: 0,
  totalInteractions: 30,
  profileVisits: 4,
  profileActivity: 1,
  follows: null,
  igReelsAvgWatchTime: null,
  igReelsVideoViewTotalTime: null,
  reelsSkipRate: null,
};

describe("ApiDropOrgTable", () => {
  it("shows each live seat's progress and keeps ended seats that took part", () => {
    const live = { ...erased, accountErased: false };
    const view = renderToString(
      <ApiDropOrgTable
        applicants={[
          { ...live, id: "a", orgName: "Shipped Club", progress: "shipped" },
          { ...live, id: "b", orgName: "Posting Club", progress: "posted" },
          {
            ...live,
            id: "c",
            orgName: "Left Club",
            decision: "withdrew",
            shipments: [{ id: "s", trackingNumber: "1Z", carrier: "ups", trackUrl: null }],
          },
          { ...live, id: "d", orgName: "Gone Early", decision: "withdrew" },
          { ...live, id: "e", orgName: "Pulled Club", decision: "removed", attributedPostCount: 1 },
          { ...live, id: "f", orgName: "Drafted Club", decisionSentAt: null },
        ]}
      />,
    );
    expect(view).toContain("Shipped</span>");
    expect(view).toContain("Posted</span>");
    expect(view).toContain("Left Club");
    expect(view).toContain("Withdrew");
    expect(view).toContain("Removed by BUZZ");
    expect(view).not.toContain("Gone Early"); // withdrew before taking part
    expect(view).not.toContain("Drafted Club"); // acceptance not sent yet
  });

  it("shows an erased org as a frozen anonymized participant", () => {
    const view = renderToString(
      <ApiDropOrgTable applicants={[erased]} />,
    );
    expect(view).toContain("Deleted organization");
    expect(view).toContain("Metrics frozen");
    expect(view).not.toContain("Cornell University");
    expect(view).not.toContain("Ship to");
    expect(view).not.toContain("Account deleted");
  });

  it("keeps a missing address as Address pending in the warn tone", () => {
    const view = renderToString(
      <ApiDropOrgTable
        applicants={[{ ...erased, accountErased: false, orgName: "Campus Club" }]}
      />,
    );
    expect(view).not.toContain("Current address for future shipments");
    expect(view).toMatch(
      /<span data-testid="address-pending" class="[^"]*text-accent[^"]*">Address pending<\/span>/,
    );
  });

  it("shows only the Instagram insights that have values", () => {
    const view = renderToString(
      <ApiDropOrgTable
        applicants={[{ ...erased, accountErased: false, orgName: "Campus Club", attributedPostCount: 1, attributedLikes: 410, attributedComments: 22, attributedEngagement: 432, posts: [linkedPost] }]}
      />,
    );
    expect(view).toContain("Morning workout fuel");
    expect(view).toContain("1 post · 410 likes · 22 comments · 432 engagement");
    expect(view).toContain("410 likes");
    expect(view).toContain("22 comments");
    expect(view).toContain("Reach");
    expect(view).toContain("900");
    // Metrics Graph never stored are omitted, not rendered as dashes.
    expect(view).not.toContain(INSIGHT_MISSING);
    expect(view).toContain("Shares");
    // This fixture stores no views, so the tile is dropped, not dashed.
    expect(view).not.toContain("Views");
    // Insights we no longer show, even when the post stores them.
    expect(view).not.toContain("Saves");
    expect(view).not.toContain("Profile visits");
    expect(view).not.toContain("Avg watch time");
    expect(view).not.toContain("undefined");
    expect(view).not.toContain("NaN");
    expect(view).not.toContain("<img");
    expect(view).not.toContain("image-fallback");
  });

  it("renders an Instagram thumbnail without sending the page referrer", () => {
    const view = renderToString(
      <ApiDropOrgTable
        applicants={[
          {
            ...erased,
            accountErased: false,
            orgName: "Epsilon Nu Tau",
            posts: [
              {
                ...linkedPost,
                thumbnailUrl: "https://scontent.cdninstagram.com/v/thumb.jpg",
              },
            ],
          },
        ]}
      />,
    );
    expect(view).toContain('src="https://scontent.cdninstagram.com/v/thumb.jpg"');
    expect(view.toLowerCase()).toContain('referrerpolicy="no-referrer"');
    expect(view).not.toContain("image-fallback");
  });

  it("names each platform in mixed post rows while preserving its metrics", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(
      <ApiDropOrgTable
        applicants={[{
          ...erased,
          accountErased: false,
          posts: [linkedPost, {
            ...linkedPost,
            id: "post-2",
            platform: "tiktok",
            url: "https://www.tiktok.com/@club/video/123",
            caption: "Campus video",
            views: 1200,
            shares: 8,
          }],
        }]}
      />,
    );
    const rows = container.querySelectorAll("li");
    expect(rows).toHaveLength(2);
    ["Instagram", "TikTok"].forEach((platform, index) => {
      // Plain visible text is also available to assistive technology.
      const label = Array.from(rows[index].querySelectorAll("span"))
        .find((span) => span.textContent === platform);
      expect(label).toBeDefined();
      expect(label?.closest('[aria-hidden="true"]')).toBeNull();
      expect(rows[index].textContent).toContain("410 likes · 22 comments");
    });
    expect(rows[0].textContent).toContain("Reach");
    expect(rows[1].textContent).not.toContain("Reach");
    expect(rows[1].textContent).toContain("1,200");
    expect(rows[1].textContent).toContain("Shares8");
    expect(rows[1].querySelector("a")?.getAttribute("href"))
      .toBe("https://www.tiktok.com/@club/video/123");
    expect(container.textContent).toContain("Manage shipments");
  });

  it("labels a post from a replaced account as final", () => {
    const view = renderToString(
      <ApiDropOrgTable
        applicants={[
          {
            ...erased,
            accountErased: false,
            orgName: "Campus Club",
            posts: [{ ...linkedPost, metricsStale: true, caption: "Old account post" }],
          },
        ]}
      />,
    );
    expect(view).toContain("Final figures (account no longer connected)");
  });

  it("renders read-only tracking and hides Address pending when canEditShipments is false", () => {
    const view = renderToString(
      <ApiDropOrgTable
        canEditShipments={false}
        description="1 of 20 spots"
        applicants={[
          {
            ...erased,
            accountErased: false,
            orgName: "Campus Club",
            deliveryAddress: null,
            shipments: [{ id: "s-1", trackingNumber: "1ZRO1", carrier: "ups", trackUrl: null }],
          },
        ]}
      />,
    );
    expect(view).toContain("1 of 20 spots");
    expect(view).toContain("1ZRO1");
    expect(view).toContain("See tracking details.");
    expect(view).not.toContain("Address pending");
    expect(view).not.toContain("Manage shipments");
  });
});
