/**
 * Linked posts card shows stored Instagram insights next to likes and comments.
 */
import { act } from "react";
import { renderToString } from "react-dom/server";
import { renderWithProviders } from "../../testUtils";
import ApiPostSelector from "./ApiPostSelector";
import type { PostItem } from "../../api/hooks/useOrgHooks";

const APPLICATION_ID = "app-1";

function post(overrides: Partial<PostItem> = {}): PostItem {
  return {
    id: "post-1",
    orgId: "org-1",
    platform: "instagram",
    externalId: "ig-1",
    url: "https://instagram.com/p/example",
    mediaUrl: null,
    thumbnailUrl: null,
    caption: "Campus drop reel",
    mediaType: "VIDEO",
    mediaProductType: "REELS",
    postedAt: 1,
    likes: 820,
    comments: 53,
    reach: 4100,
    views: 12400,
    saved: 40,
    shares: 12,
    reposts: null,
    totalInteractions: 90,
    profileVisits: null,
    profileActivity: null,
    follows: null,
    igReelsAvgWatchTime: 1200,
    igReelsVideoViewTotalTime: 125000,
    reelsSkipRate: 18,
    metricsUpdatedAt: 1,
    createdAt: 1,
    linkedApplicationId: APPLICATION_ID,
    linkedDropId: "drop-1",
    metricsStale: false,
    ...overrides,
  };
}

const mockPosts = jest.fn();
const mockProfile = jest.fn(
  (): { data: undefined | { tiktokConnectionStatus: string } } => ({ data: undefined }),
);

jest.mock("../../api/hooks/useOrgHooks", () => ({
  useOrgPosts: () => mockPosts(),
  useRefreshOrgPosts: () => ({ mutate: jest.fn(), isPending: false }),
  useSuggestions: () => ({ data: [] }),
  useLinkPost: () => ({ mutate: jest.fn(), isPending: false, error: null }),
  useUnlinkPost: () => ({ mutate: jest.fn(), isPending: false, error: null }),
  useAcceptSuggestion: () => ({ mutate: jest.fn(), isPending: false, error: null }),
  useDismissSuggestion: () => ({ mutate: jest.fn(), isPending: false, error: null }),
  useOrgProfile: () => mockProfile(),
}));


describe("ApiPostSelector insights", () => {
  beforeEach(() => {
    mockProfile.mockReturnValue({ data: undefined });
  });

  it.each([
    ["unlinked", "Connect TikTok on your profile to sync your videos here."],
    ["connected", "No TikTok videos from the last 30 days were found yet."],
    ["reconnect_required", "No TikTok videos from the last 30 days were found yet."],
  ])("shows the TikTok empty state for %s accounts", (status, message) => {
    mockPosts.mockReturnValue({ isLoading: false, data: [] });
    mockProfile.mockReturnValue({ data: { tiktokConnectionStatus: status } });
    const { container } = renderWithProviders(
      <ApiPostSelector applicationId={APPLICATION_ID} readOnly />,
    );
    // Native React DOM harness; Testing Library is not installed.
    // eslint-disable-next-line testing-library/no-container
    const tab = container.querySelector<HTMLButtonElement>('[data-testid="tab-tiktok"]');
    act(() => tab!.click());
    const text = container.textContent ?? "";
    expect(text).toContain(message);
    expect(text.includes("Connect TikTok")).toBe(status === "unlinked");
  });

  it("shows Views, Shares and Reach on the linked post", () => {
    mockPosts.mockReturnValue({
      isLoading: false,
      data: [post({})],
    });
    const view = renderToString(
      <ApiPostSelector applicationId={APPLICATION_ID} readOnly />,
    );
    expect(view).toContain("Linked posts");
    expect(view).toContain("820 likes");
    expect(view).toContain("53 comments");
    expect(view).toContain("Views");
    expect(view).toContain("12,400");
    expect(view).toContain("Shares");
    expect(view).toContain("Reach");
    expect(view).toContain("4,100");
    // Insights we no longer render, even when the post has them stored.
    expect(view).not.toContain("Saves");
    expect(view).not.toContain("Avg watch time");
    expect(view).not.toContain("Skip rate");
    expect(view).not.toContain("Profile visits");
    expect(view).not.toContain("undefined");
    expect(view).not.toContain("NaN");
  });

  it("lists Instagram and TikTok separately and never mixes them", () => {
    mockPosts.mockReturnValue({
      isLoading: false,
      data: [
        post({ id: "ig-1", platform: "instagram", caption: "Instagram drop reel" }),
        post({
          id: "tt-1",
          platform: "tiktok",
          externalId: "tt-1",
          caption: "TikTok drop video",
          reach: null,
          saved: null,
        }),
      ],
    });
    const view = renderToString(
      <ApiPostSelector applicationId={APPLICATION_ID} readOnly />,
    );
    // Both platforms get a tab; Instagram is the default view.
    expect(view).toContain("Instagram");
    expect(view).toContain("TikTok");
    expect(view).toContain("Instagram drop reel");
    expect(view).not.toContain("TikTok drop video");
  });

  it("labels a post from a replaced account as final", () => {
    mockPosts.mockReturnValue({
      isLoading: false,
      data: [post({ metricsStale: true, caption: "Old account post" })],
    });
    const view = renderToString(
      <ApiPostSelector applicationId={APPLICATION_ID} readOnly />,
    );
    expect(view).toContain("Final figures (account no longer connected)");
  });
});
