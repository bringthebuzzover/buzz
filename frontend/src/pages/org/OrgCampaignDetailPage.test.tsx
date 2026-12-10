/* eslint-disable testing-library/no-container -- shared React DOM render harness. */
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithProviders } from "../../testUtils";
import { ApiError } from "../../api/errors";
import type { CampaignDetail } from "../../api/hooks/useOrgHooks";
import OrgMyCampaignsPage from "./OrgMyCampaignsPage";
import OrgDropFeedPage from "./OrgDropFeedPage";
import PublicDropPage from "../public/PublicDropPage";
import OrgCampaignDetailPage from "./OrgCampaignDetailPage";

const mockCampaign = jest.fn();
const mockApiFetch = jest.fn();

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({
    status: "authenticated", user: { portalRole: "org", status: "active" },
  }),
}));

jest.mock("../../api/client", () => ({
  ...jest.requireActual("../../api/client"),
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

jest.mock("../../api/hooks/useOrgHooks", () => ({
  ...jest.requireActual("../../api/hooks/useOrgHooks"),
  useCampaignDetail: (...args: unknown[]) => mockCampaign(...args),
  useCampaignAggregate: () => ({ data: undefined }),
  useOrgPosts: () => ({ data: [], isLoading: false }),
  useSuggestions: () => ({ data: [] }),
}));

describe("OrgCampaignDetailPage withdrawal", () => {
  it.each([
    ["wrapped", "applied", false],
    ["wrapped", "accepted", false],
    ["canceled", "applied", false],
    ["canceled", "accepted", false],
    ["applying", "applied", true],
    ["selecting", "applied", true],
    ["live", "accepted", true],
  ])("shows Withdraw=%s/%s: %s", (stage, decision, visible) => {
    mockCampaign.mockReturnValue({ data: {
      id: "application-1",
      dropId: "drop-1",
      brandName: "Test Brand",
      title: "Test Drop",
      description: "Test campaign",
      appliedAt: 1,
      decision,
      stage,
      progress: decision === "accepted" ? "accepted" : null,
      shipments: [],
      linksOpen: false,
    }, isLoading: false, error: null });
    const { container } = renderWithProviders(<OrgCampaignDetailPage />, {
      route: "/org/campaigns/application-1", path: "/org/campaigns/:campaignId",
    });
    expect(container.querySelector('[data-testid="campaign-withdraw"]') !== null).toBe(visible);
  });
});

describe("OrgCampaignDetailPage activation kit (link/instructions drops)", () => {
  function renderLinkDrop(overrides: Record<string, unknown> = {}) {
    mockCampaign.mockReturnValue({
      data: {
        id: "application-1",
        dropId: "drop-1",
        brandName: "Test Brand",
        title: "Test Drop",
        description: "Test campaign",
        appliedAt: 1,
        decision: "accepted",
        stage: "live",
        progress: "accepted",
        shipments: [],
        linksOpen: true,
        fulfillmentMode: "link",
        activationKit: null,
        ...overrides,
      },
      isLoading: false,
      error: null,
    });
    return renderWithProviders(<OrgCampaignDetailPage />, {
      route: "/org/campaigns/application-1",
      path: "/org/campaigns/:campaignId",
    }).container;
  }

  it("shows a plain acceptance and a preparing panel when there is no kit yet", () => {
    const view = renderLinkDrop();
    expect(view.textContent).toContain("Accepted");
    expect(view.textContent).not.toContain("Your link");
    expect(view.textContent).not.toContain("Accepted — your link is below.");
    expect(view.textContent).not.toContain("awaiting shipping");
    expect(view.textContent).toContain("This brand is still preparing your details.");
  });

  it("does not promise a code or link that has not been filled in yet", () => {
    const code = renderLinkDrop({
      fulfillmentMode: "code",
      fulfillmentInstructions: "Tag @brand in the caption.",
      activationKit: null,
    });
    expect(code.textContent).toContain("Tag @brand in the caption.");
    expect(code.textContent).not.toContain("Your code");
    expect(code.textContent).not.toContain("your code is below");

    const link = renderLinkDrop({
      fulfillmentMode: "link",
      fulfillmentInstructions: "Share the link in your bio.",
      activationKit: null,
    });
    expect(link.textContent).toContain("Share the link in your bio.");
    expect(link.textContent).not.toContain("Your link");
    expect(link.textContent).not.toContain("your link is below");
  });

  it("keeps the posted line when the card shows before the link exists", () => {
    // Drop-wide text puts the card on screen, but the seat is posted, so its
    // own copy is not the "your link is below" line and must not be hidden.
    const view = renderLinkDrop({
      progress: "posted",
      fulfillmentInstructions: "Tag @brand in the caption.",
      activationKit: null,
    });
    expect(view.textContent).toContain("Your posts are linked.");
    expect(view.textContent).not.toContain("your link is below");
  });

  it("renders the link with a working copy button", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const view = renderLinkDrop({
      progress: "ready",
      activationKit: {
        id: "kit-1",
        code: "TESTCODE",
        url: "https://example.com/x",
        instructions: "Post with #test by Friday.",
      },
    });
    expect(view.textContent).toContain("https://example.com/x");
    // Only the field the mode uses is shown.
    expect(view.textContent).not.toContain("TESTCODE");

    const copyLink = view.querySelector(
      '[data-testid="activation-kit-url"]',
    ) as HTMLButtonElement;
    await act(async () => {
      copyLink.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("https://example.com/x");
    expect(copyLink.textContent).toBe("Copied");
  });

  it("renders a code drop's code and wide instructions", () => {
    const view = renderLinkDrop({
      fulfillmentMode: "code",
      progress: "ready",
      fulfillmentInstructions: "Tag @brand in the caption.",
      activationKit: { id: "kit-1", code: "BUZZ10", url: null, instructions: null },
    });
    expect(view.textContent).toContain("Your code");
    expect(view.textContent).toContain("BUZZ10");
    expect(view.textContent).toContain("Tag @brand in the caption.");
  });

  it("renders instructions-mode wide text and the per-seat note", () => {
    const view = renderLinkDrop({
      fulfillmentMode: "instructions",
      progress: "ready",
      fulfillmentInstructions: "Post a story and tag the brand.",
      activationKit: {
        id: "kit-1",
        code: null,
        url: null,
        instructions: "Mention the welcome fair.",
      },
    });
    expect(view.textContent).toContain("Your instructions");
    expect(view.textContent).toContain("Post a story and tag the brand.");
    expect(view.textContent).toContain("Mention the welcome fair.");
  });

  it("shows a physical drop's wide instructions alongside shipping", () => {
    const view = renderLinkDrop({
      fulfillmentMode: "physical",
      fulfillmentInstructions: "Open the package on camera and tag the brand.",
    });
    expect(view.textContent).toContain("Accepted — awaiting shipping.");
    expect(view.textContent).toContain("Open the package on camera and tag the brand.");
  });

  it("keeps a physical drop's wide instructions after wrap", () => {
    const view = renderLinkDrop({
      fulfillmentMode: "physical",
      stage: "wrapped",
      progress: "delivered",
      fulfillmentInstructions: "Open the package on camera and tag the brand.",
    });
    expect(view.textContent).toContain("Open the package on camera and tag the brand.");
  });

  it("keeps the physical awaiting-shipping copy unchanged", () => {
    mockCampaign.mockReturnValue({
      data: {
        id: "application-1",
        dropId: "drop-1",
        brandName: "Test Brand",
        title: "Test Drop",
        description: "Test campaign",
        appliedAt: 1,
        decision: "accepted",
        stage: "live",
        progress: "accepted",
        shipments: [],
        linksOpen: true,
        fulfillmentMode: "physical",
        activationKit: null,
      },
      isLoading: false,
      error: null,
    });
    const view = renderWithProviders(<OrgCampaignDetailPage />, {
      route: "/org/campaigns/application-1",
      path: "/org/campaigns/:campaignId",
    });
    expect(view.container.textContent).toContain("Accepted — awaiting shipping.");
    expect(view.container.textContent).not.toContain("activation kit");
  });

  it("keeps the activation kit visible when a non-physical drop is wrapped", () => {
    mockCampaign.mockReturnValue({
      data: {
        id: "application-1",
        dropId: "drop-1",
        brandName: "Test Brand",
        title: "Test Drop",
        description: "Test campaign",
        appliedAt: 1,
        decision: "accepted",
        stage: "wrapped",
        progress: "ready",
        shipments: [],
        linksOpen: true,
        fulfillmentMode: "link",
        activationKit: {
          id: "kit-1",
          code: "WRAPCODE",
          url: "https://example.com/wrap",
          instructions: "Keep posting",
        },
      },
      isLoading: false,
      error: null,
    });
    const view = renderWithProviders(<OrgCampaignDetailPage />, {
      route: "/org/campaigns/application-1",
      path: "/org/campaigns/:campaignId",
    });
    expect(view.container.textContent).toContain("Your link");
    expect(view.container.textContent).toContain("https://example.com/wrap");
    expect(view.container.textContent).not.toContain("WRAPCODE");
    expect(view.container.textContent).not.toContain("Keep posting");
  });

  it("defaults absent fulfillmentMode to physical awaiting-shipping copy", () => {
    mockCampaign.mockReturnValue({
      data: {
        id: "application-1",
        dropId: "drop-1",
        brandName: "Test Brand",
        title: "Test Drop",
        description: "Test campaign",
        appliedAt: 1,
        decision: "accepted",
        stage: "live",
        progress: "accepted",
        shipments: [],
        linksOpen: true,
      },
      isLoading: false,
      error: null,
    });
    const view = renderWithProviders(<OrgCampaignDetailPage />, {
      route: "/org/campaigns/application-1",
      path: "/org/campaigns/:campaignId",
    });
    expect(view.container.textContent).toContain("Accepted — awaiting shipping.");
    expect(view.container.textContent).not.toContain("activation kit");
  });
});

/** The real query hooks share one warmed cache across all withdrawal surfaces. */
describe("Org withdrawal cache refresh", () => {
  const campaign = {
    id: "application-1", dropId: "drop-1", orgId: "org-1",
    brandName: "Test Brand", title: "Test Drop", description: "Test campaign",
    image: "https://example.test/drop.webp", appliedAt: 1,
    applyOpenAt: 1, applyCloseAt: Date.now() + 86400000,
    decision: "applied", decisionAt: null, deliveredAt: null,
    stage: "applying", progress: null, shipments: [], linksOpen: false,
    allocatedUnits: null, totalProductUnits: null, pitch: null, capacityTotal: 10,
    fulfillmentMode: "physical", activationKit: null,
  } satisfies CampaignDetail;
  const drop = {
    ...campaign, id: campaign.dropId, location: "Test City",
    acceptedCount: 0, alreadyApplied: true, notifyRequested: false, reminderMinutes: null,
  };
  const keys = [
    ["campaigns"], ["campaign-detail", campaign.id],
    ["org-drop-feed", "all"], ["drop-detail", campaign.dropId],
  ];

  beforeEach(() => {
    mockApiFetch.mockReset();
    mockCampaign.mockImplementation(
      jest.requireActual("../../api/hooks/useOrgHooks").useCampaignDetail,
    );
  });

  function renderWithdrawal(failure?: ApiError) {
    let withdrawn = false;
    mockApiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        if (failure) throw failure;
        withdrawn = true;
        return { data: null, meta: null };
      }
      const updatedCampaign = { ...campaign, decision: withdrawn ? "withdrew" : "applied" };
      const updatedDrop = { ...drop, alreadyApplied: !withdrawn };
      if (path === "/api/campaigns") return { data: [updatedCampaign], meta: null };
      if (path === `/api/campaigns/${campaign.id}`) return { data: updatedCampaign, meta: null };
      if (path.startsWith("/api/drops?")) return { data: [updatedDrop], meta: { total: 1 } };
      if (path === `/api/drops/${drop.id}`) return { data: updatedDrop, meta: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
    });
    queryClient.setQueryData(keys[0], [campaign]);
    queryClient.setQueryData(keys[1], campaign);
    queryClient.setQueryData(keys[2], {
      pages: [{ data: [drop], meta: { total: 1 } }], pageParams: [1],
    });
    queryClient.setQueryData(keys[3], drop);
    const view = renderWithProviders(
      <QueryClientProvider client={queryClient}>
        <section aria-label="Campaign">
          <MemoryRouter initialEntries={[`/org/campaigns/${campaign.id}`]}>
            <Routes>
              <Route path="/org/campaigns/:campaignId" element={<OrgCampaignDetailPage />} />
              <Route path="/org/campaigns" element={<OrgMyCampaignsPage />} />
            </Routes>
          </MemoryRouter>
        </section>
        <section aria-label="Browse">
          <MemoryRouter><OrgDropFeedPage /></MemoryRouter>
        </section>
        <section aria-label="Drop detail">
          <MemoryRouter initialEntries={[`/d/${drop.id}`]}>
            <Routes><Route path="/d/:dropId" element={<PublicDropPage />} /></Routes>
          </MemoryRouter>
        </section>
      </QueryClientProvider>,
      { router: false },
    );
    return { ...view, queryClient };
  }

  async function click(element: Element | null) {
    expect(element).not.toBeNull();
    await act(async () => {
      (element as HTMLElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function assertApply(container: HTMLElement, applied: boolean) {
    const feedAction = container.querySelector('[aria-label="Browse"] [data-testid="apply-button"]');
    const detailAction = container.querySelector('[aria-label="Drop detail"] [data-testid="apply-button"]');
    expect(feedAction?.textContent).toBe(applied ? "Already applied" : "Apply");
    expect(detailAction?.textContent).toBe(applied ? "Already applied" : "Apply");
    expect(detailAction?.hasAttribute("disabled")).toBe(applied);
    if (!applied) expect(feedAction?.getAttribute("href")).toBe(`/d/${drop.id}`);
  }

  it("refetches the warm campaign, feed and detail caches after withdrawal and restores Apply", async () => {
    const { container, queryClient } = renderWithdrawal();
    assertApply(container, true);
    expect(mockApiFetch).not.toHaveBeenCalled();
    await click(container.querySelector('[data-testid="campaign-withdraw"]'));
    await click(document.querySelector('[data-testid="campaign-withdraw-confirm"]'));

    expect(mockApiFetch).toHaveBeenCalledTimes(5);
    expect(mockApiFetch.mock.calls).toEqual(expect.arrayContaining([
      [`/api/campaigns/${campaign.id}/withdraw`, { method: "POST" }],
      ["/api/campaigns"], [`/api/campaigns/${campaign.id}`],
      ["/api/drops?page=1&per_page=50&status=all"], [`/api/drops/${drop.id}`],
    ]));
    expect(queryClient.getQueryData<CampaignDetail>(keys[1])?.decision).toBe("withdrew");
    expect(container.querySelector('[aria-label="Campaign"]')?.textContent).toContain("You have no campaigns yet");
    expect(container.querySelector('[aria-label="Campaign"] a[href="/org/campaigns/application-1"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    assertApply(container, false);
  });

  it("canceling preserves the application and warm caches without a mutation or refetch", async () => {
    const { container, queryClient } = renderWithdrawal();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    await click(container.querySelector('[data-testid="campaign-withdraw"]'));
    const cancel = Array.from(document.querySelectorAll('[role="dialog"] button')).find(
      (button) => button.textContent === "Cancel",
    );
    await click(cancel ?? null);
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector('[data-testid="campaign-withdraw"]')).not.toBeNull();
    expect(queryClient.getQueryData(keys[1])).toEqual(campaign);
    keys.forEach((key) => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false));
    assertApply(container, true);
  });

  it("keeps the application and a retryable inline error when withdrawal returns 409", async () => {
    const message = "This drop has ended. Contact support for help.";
    const { container, queryClient } = renderWithdrawal(new ApiError("DROP_ENDED", message, 409));
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    await click(container.querySelector('[data-testid="campaign-withdraw"]'));
    await click(document.querySelector('[data-testid="campaign-withdraw-confirm"]'));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(message);
    expect(document.querySelector('[data-testid="campaign-withdraw-confirm"]')?.hasAttribute("disabled")).toBe(false);
    expect(container.querySelector('[data-testid="campaign-withdraw"]')).not.toBeNull();
    expect(queryClient.getQueryData(keys[1])).toEqual(campaign);
    expect(invalidate).not.toHaveBeenCalled();
    assertApply(container, true);
    await click(document.querySelector('[data-testid="campaign-withdraw-confirm"]'));
    expect(mockApiFetch.mock.calls).toEqual([
      [`/api/campaigns/${campaign.id}/withdraw`, { method: "POST" }],
      [`/api/campaigns/${campaign.id}/withdraw`, { method: "POST" }],
    ]);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(message);
  });
});
