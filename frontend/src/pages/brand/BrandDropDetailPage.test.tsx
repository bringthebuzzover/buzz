/**
 * BrandDropDetailPage — creative editor gating and per-seat decisions.
 */
/* eslint-disable testing-library/no-container -- shared React DOM render harness. */
import { act } from "react";
import { renderWithProviders } from "../../testUtils";
import { ApiError } from "../../api/errors";
import BrandDropDetailPage from "./BrandDropDetailPage";

const mockUseBrandDropDetail = jest.fn();
const mockDecide = jest.fn();
const mockSend = jest.fn();
const mockShipment = jest.fn();
const mockPatchCreative = jest.fn();
const mockFulfillment = { putInstructions: jest.fn(), putKit: jest.fn() };
let mockPatchCreativePending = false;

jest.mock("../../api/hooks/useBrandHooks", () => ({
  useAddBrandShipment: () => ({ mutateAsync: mockShipment, isPending: false }),
  useUpdateBrandShipment: () => ({ mutateAsync: mockShipment, isPending: false }),
  useDeleteBrandShipment: () => ({ mutateAsync: mockShipment, isPending: false }),
  useBrandDropDetail: (...args: unknown[]) => mockUseBrandDropDetail(...args),
  useSetSeatDecision: () => ({ mutate: mockDecide, isPending: false, error: null }),
  useSendDecisions: () => ({ mutateAsync: mockSend, isPending: false, error: null }),
  usePatchBrandDropCreative: () => ({
    mutateAsync: mockPatchCreative,
    isPending: mockPatchCreativePending,
  }),
  usePutBrandFulfillmentInstructions: () => ({
    mutateAsync: mockFulfillment.putInstructions,
    isPending: false,
  }),
  usePutBrandActivationKit: () => ({
    mutateAsync: mockFulfillment.putKit,
    isPending: false,
  }),
}));

const now = Date.now();

function brandDrop(brandCanEditCreative: boolean) {
  return {
    id: "drop-1",
    brandId: "brand-1",
    brandName: "Acme",
    title: "Spring Drop",
    description: "Campaign copy",
    image: "https://cdn.example.test/hero.png",
    location: "Bay Area",
    capacityTotal: 8,
    applyOpenAt: now - 86400000,
    applyCloseAt: now + 7 * 86400000,
    stage: "applying",
    totalProductUnits: null,
    createdAt: now,
    campaignHashtag: null,
    applications: [],
    totalPosts: 0,
    totalLikes: 0,
    totalComments: 0,
    totalEngagement: 0,
    totalReach: 0,
    brandCanEditCreative,
    publishedAt: now,
    fulfillmentMode: "physical",
    fulfillmentInstructions: null,
  };
}

describe("BrandDropDetailPage", () => {
  let container: HTMLDivElement;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    mockUseBrandDropDetail.mockReset();
    mockDecide.mockReset();
    mockShipment.mockReset().mockResolvedValue(undefined);
    mockSend.mockReset().mockResolvedValue(undefined);
    mockPatchCreative.mockReset().mockResolvedValue(undefined);
    mockPatchCreativePending = false;
  });

  afterEach(() => {
    if (originalMatchMedia) {
      window.matchMedia = originalMatchMedia;
    } else {
      delete (window as { matchMedia?: typeof window.matchMedia }).matchMedia;
    }
  });

  function renderPage() {
    container = renderWithProviders(<BrandDropDetailPage />, {
      route: "/brand/drops/drop-1",
      path: "/brand/drops/:dropId",
    }).container;
  }

  it("hides the campaign editor when brandCanEditCreative is false", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: brandDrop(false),
      isLoading: false,
      error: null,
    });
    renderPage();

    expect(container.textContent).toContain("Spring Drop");
    expect(
      container.querySelector('[data-testid="brand-edit-creative"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-testid="brand-campaign-editor"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-testid="brand-save-creative"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="copy-public-drop-url"]'),
    ).toBeTruthy();
  });

  it.each([
    ["draft", true],
    ["upcoming", true],
    ["applying", true],
    ["selecting", true],
    ["live", false],
    ["wrapped", true],
    ["canceled", true],
  ] as const)("shows configuration for %s drops and respects creative access", (stage, canEdit) => {
    mockUseBrandDropDetail.mockReturnValue({
      data: { ...brandDrop(canEdit), stage, totalProductUnits: null },
      isLoading: false,
      error: null,
    });
    renderPage();
    const summary = container.querySelector('[data-testid="brand-drop-configuration"]');
    expect(summary?.textContent).toContain("Bay Area");
    expect(summary?.textContent).toContain("Spot-only");
    expect(summary?.textContent).toContain("Not set");
    expect(summary?.textContent).not.toContain("Creative editing");
    expect(summary?.querySelector('img[alt="Spring Drop campaign"]')).not.toBeNull();
    expect(summary?.textContent).not.toMatch(/Ship to:|shipping address/i);
    expect(container.querySelector('[data-testid="brand-edit-creative"]') !== null).toBe(
      canEdit && stage !== "wrapped" && stage !== "canceled",
    );
  });

  it("shows configured units, hashtag, and localized full application times", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        totalProductUnits: 24,
        campaignHashtag: "#BuzzSpring",
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    const summary = container.querySelector('[data-testid="brand-drop-configuration"]');
    expect(summary?.textContent).toContain("24");
    expect(summary?.textContent).toContain("#BuzzSpring");
    expect(summary?.textContent).toContain("Applications open");
    expect(summary?.textContent).toContain("Applications close");
    expect(summary?.textContent).toContain(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("drops the empty totals and the tracking banner once the drop is live", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: { ...brandDrop(false), stage: "live" },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.textContent).not.toContain("Total engagement");
    expect(container.textContent).not.toContain("Tracking numbers are listed");
    expect(container.textContent).toContain("No participating organizations yet");
  });

  it("hides a placeholder campaign image", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: { ...brandDrop(false), image: "https://placehold.co/600x400/png" },
      isLoading: false,
      error: null,
    });
    renderPage();
    const summary = container.querySelector('[data-testid="brand-drop-configuration"]');
    expect(summary?.querySelector("img")).toBeNull();
    expect(summary?.textContent).toContain("Bay Area");
  });

  it("opens editable shipments for a live brand seat", async () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false), stage: "live",
        applications: [{
          id: "app-1", dropId: "drop-1", orgName: "Test Org",
          decision: "accepted", decisionSentAt: now, accountErased: false,
          attributedPostCount: 0, attributedLikes: 0, attributedComments: 0,
          attributedEngagement: 0, posts: [],
          shipments: [{ id: "shipment-1", trackingNumber: "1ZTEST", carrier: "ups", trackUrl: null }],
        }],
      },
      isLoading: false, error: null,
    });
    renderPage();
    expect(container.textContent).toContain("1 shipment");
    const manage = Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent === "Manage shipments") as HTMLButtonElement;
    act(() => manage.click());
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Shipments · Test Org");
    expect(dialog.querySelector('[data-testid="add-shipment-app-1"]')?.textContent).toBe("Add");
    expect((dialog.querySelector('[aria-label="Remove #1ZTEST"]') as HTMLButtonElement).disabled).toBe(false);
    act(() => (dialog.querySelector('[aria-label="Edit #1ZTEST"]') as HTMLButtonElement).click());
    expect((dialog.querySelector('[aria-label="Tracking number"]') as HTMLInputElement).value).toBe("1ZTEST");
    expect(dialog.querySelector('[data-testid="add-shipment-app-1"]')?.textContent).toBe("Save");
    await act(async () => {
      (dialog.querySelector('[data-testid="add-shipment-app-1"]') as HTMLButtonElement).click();
    });
    expect(mockShipment).toHaveBeenCalledWith({
      shipmentId: "shipment-1", trackingNumber: "1ZTEST", carrier: "ups",
    });
    expect(dialog.querySelector('[data-testid="delivered-app-1"]')).toBeNull();
  });

  it("hides the public URL until the drop is published", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: { ...brandDrop(false), publishedAt: null },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(
      container.querySelector('[data-testid="copy-public-drop-url"]'),
    ).toBeNull();
  });

  it("opens the campaign edit modal when brandCanEditCreative is true", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: brandDrop(true),
      isLoading: false,
      error: null,
    });
    renderPage();

    const trigger = container.querySelector('[data-testid="brand-edit-creative"]') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeNull();
    act(() => trigger.click());
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="brand-save-creative"]')).toBeTruthy();
  });

  it("renders one decision control as a stacked card below md", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
        onchange: null,
      }),
    });

    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "selecting",
        applyCloseAt: now - 1000,
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Campus Greeks",
            university: "Cornell",
            instagramHandle: "campusgreeks",
            category: "fraternity",
            followerCount: 100,
            memberCount: 40,
            pitch: "We host weekly mixers.",
            decision: "accepted",
            decisionAt: null,
            decisionSentAt: null,
            appliedAt: now,
            allocatedUnits: null,
            deliveryAddress: "Ithaca, NY",
            accountErased: false,
            shipments: [],
            attributedComments: 0,
            attributedEngagement: 0,
            attributedLikes: 0,
            attributedPostCount: 0,
            posts: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();

    const decision = container.querySelectorAll(
      'select[aria-label="Decision for Campus Greeks"]',
    );
    expect(decision).toHaveLength(1);
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).toContain("We host weekly mixers.");
    expect(container.textContent).toContain("Ship to: Ithaca, NY");
  });

  it("shows a missing accepted address as Address pending in the warn tone", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "selecting",
        applyCloseAt: now - 1000,
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Campus Greeks",
            university: "Cornell",
            instagramHandle: "campusgreeks",
            category: "fraternity",
            followerCount: 100,
            memberCount: 40,
            pitch: null,
            decision: "accepted",
            decisionAt: null,
            decisionSentAt: null,
            appliedAt: now,
            allocatedUnits: null,
            deliveryAddress: null,
            accountErased: false,
            shipments: [],
            attributedComments: 0,
            attributedEngagement: 0,
            attributedLikes: 0,
            attributedPostCount: 0,
            posts: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();

    expect(container.textContent).toContain("Ship to: Address pending");
    const pending = container.querySelector('[data-testid="address-pending"]');
    expect(pending?.textContent).toBe("Address pending");
    expect(pending?.className).toContain("text-accent");
  });

  it("drafts a decision per seat, then sends through the in-app confirm", async () => {
    const confirmSpy = jest.spyOn(window, "confirm");
    const seat = {
      id: "app-1",
      dropId: "drop-1",
      orgId: "org-1",
      orgName: "Campus Greeks",
      university: "Cornell",
      instagramHandle: "campusgreeks",
      category: "fraternity",
      followerCount: 100,
      memberCount: 40,
      pitch: null,
      decision: "applied",
      decisionAt: null,
      decisionSentAt: null,
      appliedAt: now,
      allocatedUnits: null,
      deliveryAddress: "Ithaca, NY",
      accountErased: false,
      shipments: [],
      attributedComments: 0,
      attributedEngagement: 0,
      attributedLikes: 0,
      attributedPostCount: 0,
      posts: [],
    };
    const detail = (decision: string) => ({
      data: {
        ...brandDrop(false),
        stage: "selecting",
        applyCloseAt: now - 1000,
        applications: [{ ...seat, decision }],
      },
      isLoading: false,
      error: null,
    });
    mockUseBrandDropDetail.mockReturnValue(detail("applied"));
    renderPage();

    const select = container.querySelector(
      'select[aria-label="Decision for Campus Greeks"]',
    ) as HTMLSelectElement;
    expect(
      (container.querySelector('[data-testid="send-decisions"]') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    act(() => {
      select.value = "accepted";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(mockDecide).toHaveBeenCalledWith({
      applicationId: "app-1",
      decision: "accepted",
      allocatedUnits: null,
    });

    // The draft comes back from the server; Send is now live.
    mockUseBrandDropDetail.mockReturnValue(detail("accepted"));
    renderPage();
    expect(container.textContent).toContain("Ready to send: accept 1 · deny 0");
    const start = container.querySelector(
      '[data-testid="send-decisions"]',
    ) as HTMLButtonElement;
    act(() => {
      start.click();
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
    // The confirm dialog portals to <body>.
    expect(document.body.textContent).toContain("sent decisions can't be changed");

    const confirmBtn = document.querySelector(
      '[data-testid="send-decisions-confirm"]',
    ) as HTMLButtonElement;
    await act(async () => {
      confirmBtn.click();
    });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Decisions sent.");
    confirmSpy.mockRestore();
  });

  it("keeps a failed send open with the error in the dialog and no success banner", async () => {
    mockSend.mockRejectedValueOnce(new ApiError("FAILED", "Send failed.", 500));
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "selecting",
        applyCloseAt: now - 1000,
        applications: [{ id: "app-1", orgName: "Test Org", decision: "denied", decisionSentAt: null }],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    act(() => (container.querySelector('[data-testid="send-decisions"]') as HTMLButtonElement).click());
    await act(async () => {
      (document.querySelector('[data-testid="send-decisions-confirm"]') as HTMLButtonElement).click();
    });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent)
      .toBe("Send failed.");
    expect(container.textContent).not.toContain("Decisions sent");
  });

  it("omits an erased org from the applicant list", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "selecting",
        applyCloseAt: now - 1000,
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Deleted organization",
            university: "Cornell University",
            instagramHandle: "",
            category: "fraternity",
            followerCount: 100,
            memberCount: 40,
            pitch: null,
            decision: "applied",
            decisionAt: null,
            decisionSentAt: null,
            appliedAt: now,
            allocatedUnits: null,
            deliveryAddress: null,
            accountErased: true,
            shipments: [],
            attributedComments: 0,
            attributedEngagement: 0,
            attributedLikes: 0,
            attributedPostCount: 0,
            posts: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();

    expect(container.textContent).not.toContain("Deleted organization");
    expect(container.textContent).not.toContain("Cornell University");
    expect(container.textContent).not.toContain("Shipping details removed");
    expect(container.textContent).not.toContain("Account deleted");
  });

  it("lists applicants read-only while applications are open", () => {
    const applicant = (id: string, orgName: string, decision: string) => ({
      id,
      dropId: "drop-1",
      orgId: `org-${id}`,
      orgName,
      university: "Cornell University",
      instagramHandle: "@org",
      category: "fraternity",
      followerCount: 100,
      memberCount: 40,
      pitch: "We love it",
      decision,
      decisionAt: null,
      decisionSentAt: null,
      appliedAt: now,
      allocatedUnits: null,
      deliveryAddress: null,
      accountErased: false,
      shipments: [],
      attributedComments: 0,
      attributedEngagement: 0,
      attributedLikes: 0,
      attributedPostCount: 0,
      posts: [],
    });
    const closeAt = Date.UTC(2026, 10, 10, 12);
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        applyCloseAt: closeAt,
        applications: [applicant("a", "Alpha", "applied"), applicant("b", "Gone", "withdrew")],
      },
      isLoading: false,
      error: null,
    });
    renderPage();

    expect(container.textContent).toContain("Alpha");
    expect(container.textContent).not.toContain("Gone");
    expect(container.textContent).toContain("You can choose once applications close on Nov 10.");
    expect(container.querySelector('[data-testid="decision-a"]')).toBeNull();
    expect(container.querySelector('[data-testid="send-decisions"]')).toBeNull();
  });

  it("switches between Posts by organization and Applicants tabs on a live drop", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "live",
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Berkeley Rowing Club",
            university: "UC Berkeley",
            category: "athletics",
            instagramHandle: "@calrowing",
            followerCount: 1200,
            pitch: "Team jackets",
            decision: "accepted",
            decisionSentAt: now,
            accountErased: false,
            attributedPostCount: 2,
            attributedLikes: 100,
            attributedComments: 10,
            attributedEngagement: 110,
            posts: [],
            shipments: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.textContent).toContain("Posts by organization");
    expect(container.textContent).toContain("Applicants");
    const applicantsTab = container.querySelector('[data-testid="tab-applicants"]') as HTMLButtonElement;
    act(() => applicantsTab.click());
    expect(container.textContent).toContain("All applicant decisions have been sent.");
    expect(container.textContent).toContain("Berkeley Rowing Club");
    expect(container.textContent).toContain("Accepted");
  });

  it("shows the posts table once a decision has been sent, even while still applying", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "applying",
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Test Org",
            university: "Test University",
            category: "athletics",
            instagramHandle: "@testorg",
            followerCount: 500,
            pitch: "Referral link activation",
            decision: "accepted",
            decisionSentAt: now,
            accountErased: false,
            attributedPostCount: 1,
            attributedLikes: 10,
            attributedComments: 1,
            attributedEngagement: 11,
            posts: [],
            shipments: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    // Applications are still open, but a decision already went out — the
    // brand should not have to wait for "live" to see results.
    expect(container.textContent).toContain("Posts by organization");
    expect(container.querySelector('[data-testid="tab-posts"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="tab-applicants"]')).toBeTruthy();
  });

  it("shows the Applicants section on selecting drops even with zero applications", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: { ...brandDrop(false), stage: "selecting", applications: [] },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.textContent).toContain("Applicants");
    expect(container.textContent).toContain("No applicants waiting on a decision.");
  });

  it("defaults to Applicants tab on live drops with pending decisions and switches to Posts", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "live",
        applications: [
          {
            id: "app-pending",
            dropId: "drop-1",
            orgId: "org-2",
            orgName: "Cornell Rowing",
            university: "Cornell",
            category: "athletics",
            instagramHandle: "@curowing",
            followerCount: 800,
            pitch: "Boat club",
            decision: "applied",
            decisionSentAt: null,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.querySelector('[data-testid="tab-applicants"]')?.getAttribute("aria-selected")).toBe("true");
    expect(container.textContent).toContain("Cornell Rowing");
    act(() => {
      (container.querySelector('[data-testid="tab-posts"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="tab-posts"]')?.getAttribute("aria-selected")).toBe("true");
    expect(container.textContent).toContain("Posts by organization");
  });

  it("shows final decisions copy and suppresses Address pending on canceled drops", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "canceled",
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Berkeley Rowing Club",
            university: "UC Berkeley",
            category: "athletics",
            instagramHandle: "@calrowing",
            followerCount: 1200,
            pitch: "Team jackets",
            decision: "accepted",
            decisionSentAt: now,
            deliveryAddress: null,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    act(() => {
      (container.querySelector('[data-testid="tab-applicants"]') as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("Applications and final seat decisions for this drop.");
    expect(container.textContent).not.toContain("Address pending");
  });

  it("omits Applicants on draft drops", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: { ...brandDrop(false), stage: "draft", applications: [] },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.textContent).not.toContain("All applicant decisions have been sent.");
    expect(container.textContent).toContain("Posts will appear here once your drop goes live.");
  });

  it("shows unsent drafts as Not sent on canceled drops", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "canceled",
        applications: [
          {
            id: "app-unsent",
            dropId: "drop-1",
            orgId: "org-3",
            orgName: "Drafted Org",
            university: "UCLA",
            category: "athletics",
            instagramHandle: "@ucla",
            followerCount: 500,
            pitch: "Event",
            decision: "accepted",
            decisionSentAt: null,
            deliveryAddress: null,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    act(() => {
      (container.querySelector('[data-testid="tab-applicants"]') as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("Not sent");
    expect(container.textContent).not.toContain("Accepted");
  });

  it("treats withdrew seats with null decisionSentAt as ended on live drops", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "live",
        applications: [
          {
            id: "app-withdrew",
            dropId: "drop-1",
            orgId: "org-4",
            orgName: "Withdrew Org",
            university: "Cornell",
            category: "athletics",
            instagramHandle: "@withdrew",
            followerCount: 300,
            pitch: "N/A",
            decision: "withdrew",
            decisionSentAt: null,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.querySelector('[data-testid="tab-posts"]')?.getAttribute("aria-selected")).toBe("true");
  });

  it("keeps relative campaign image paths", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: { ...brandDrop(false), image: "/images/hoodie.png" },
      isLoading: false,
      error: null,
    });
    renderPage();
    const img = container.querySelector('img[alt="Spring Drop campaign"]');
    expect(img?.getAttribute("src")).toBe("/images/hoodie.png");
  });

  it("shows no-op notice, saves changed creative fields, and surfaces save errors in modal", async () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: brandDrop(true),
      isLoading: false,
      error: null,
    });
    renderPage();

    act(() => {
      (container.querySelector('[data-testid="brand-edit-creative"]') as HTMLButtonElement).click();
    });
    const form = document.querySelector('[data-testid="brand-campaign-editor"]') as HTMLFormElement;
    expect(form).toBeTruthy();

    // No changes -> shows notice and stays open
    await act(async () => {
      (document.querySelector('[data-testid="brand-save-creative"]') as HTMLButtonElement).click();
    });
    expect(form.textContent).toContain("No changes to save.");
    expect(mockPatchCreative).not.toHaveBeenCalled();

    // Edit title and fail -> keeps modal open with alert
    const titleInput = form.querySelector('input[type="text"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(titleInput, "  Updated Drop  ");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    mockPatchCreative.mockRejectedValueOnce(new Error("Save failed"));
    await act(async () => {
      (document.querySelector('[data-testid="brand-save-creative"]') as HTMLButtonElement).click();
    });
    expect(form.querySelector('[role="alert"]')?.textContent).toContain("Save failed");
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeTruthy();

    // Retry and succeed -> closes modal
    mockPatchCreative.mockResolvedValueOnce(undefined);
    await act(async () => {
      (document.querySelector('[data-testid="brand-save-creative"]') as HTMLButtonElement).click();
    });
    expect(mockPatchCreative).toHaveBeenLastCalledWith({ title: "Updated Drop" });
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeNull();
  });

  it("discards unsaved modal edits when canceled and reopened", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: brandDrop(true),
      isLoading: false,
      error: null,
    });
    renderPage();

    act(() => {
      (container.querySelector('[data-testid="brand-edit-creative"]') as HTMLButtonElement).click();
    });
    const form = document.querySelector('[data-testid="brand-campaign-editor"]') as HTMLFormElement;
    expect(form.hasAttribute("novalidate")).toBe(true);
    const titleInput = form.querySelector('input[type="text"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(titleInput, "Unsaved Title");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const cancelBtn = Array.from(document.querySelectorAll('[role="dialog"] button')).find(
      (b) => b.textContent === "Cancel",
    ) as HTMLButtonElement;
    act(() => cancelBtn.click());
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeNull();

    act(() => {
      (container.querySelector('[data-testid="brand-edit-creative"]') as HTMLButtonElement).click();
    });
    const reopenedInput = document.querySelector('[data-testid="brand-campaign-editor"] input[type="text"]') as HTMLInputElement;
    expect(reopenedInput.value).toBe("Spring Drop");
  });

  it("locks the modal while a save is actually in flight and blocks a double submit", async () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: brandDrop(true),
      isLoading: false,
      error: null,
    });
    renderPage();

    act(() => {
      (container.querySelector('[data-testid="brand-edit-creative"]') as HTMLButtonElement).click();
    });
    const form = document.querySelector('[data-testid="brand-campaign-editor"]') as HTMLFormElement;
    const titleInput = form.querySelector('input[type="text"]') as HTMLInputElement;
    const textAreaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      textAreaSetter?.call(form.querySelector("textarea") as HTMLTextAreaElement, "  New story  ");
      (form.querySelector("textarea") as HTMLTextAreaElement).dispatchEvent(
        new Event("input", { bubbles: true }),
      );
      inputSetter?.call(form.querySelector('input[type="url"]') as HTMLInputElement, "  https://cdn.example.test/new.png  ");
      (form.querySelector('input[type="url"]') as HTMLInputElement).dispatchEvent(
        new Event("input", { bubbles: true }),
      );
    });
    expect(titleInput.value).toBe("Spring Drop");

    let resolveSave: () => void = () => {};
    mockPatchCreative.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    await act(async () => {
      (document.querySelector('[data-testid="brand-save-creative"]') as HTMLButtonElement)
        .closest("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    // The save is now in flight from a real submit, not a mocked flag.
    expect(mockPatchCreative).toHaveBeenCalledTimes(1);
    expect(mockPatchCreative).toHaveBeenLastCalledWith({
      description: "New story",
      image: "https://cdn.example.test/new.png",
    });
    const saveBtn = document.querySelector('[data-testid="brand-save-creative"]') as HTMLButtonElement;
    const cancelBtn = Array.from(document.querySelectorAll('[role="dialog"] button')).find(
      (b) => b.textContent === "Cancel",
    ) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.textContent).toBe("Saving...");
    expect(cancelBtn.disabled).toBe(true);
    expect((form.querySelector('input[type="text"]') as HTMLInputElement).disabled).toBe(true);
    expect(document.querySelector('[role="dialog"] [aria-label="Close"]')).toBeNull();

    // Escape must not close the dialog mid-save.
    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeTruthy();

    // A second submit while the first is unresolved must not issue another PATCH.
    await act(async () => {
      (document.querySelector('[data-testid="brand-campaign-editor"]') as HTMLFormElement)
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mockPatchCreative).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave();
    });
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeNull();
  });

  it("closes the campaign modal on Escape when no save is in flight", async () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: brandDrop(true),
      isLoading: false,
      error: null,
    });
    renderPage();

    act(() => {
      (container.querySelector('[data-testid="brand-edit-creative"]') as HTMLButtonElement).click();
    });
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeTruthy();
    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(document.querySelector('[data-testid="brand-campaign-editor"]')).toBeNull();
  });

  it("saves only the fields the brand actually changed when detail refetches underneath", async () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: brandDrop(true),
      isLoading: false,
      error: null,
    });
    const { container: refetchedContainer, rerender } = renderWithProviders(
      <BrandDropDetailPage />,
      {
        route: "/brand/drops/drop-1",
        path: "/brand/drops/:dropId",
      },
    );

    act(() => {
      (refetchedContainer.querySelector('[data-testid="brand-edit-creative"]') as HTMLButtonElement).click();
    });
    const form = document.querySelector('[data-testid="brand-campaign-editor"]') as HTMLFormElement;
    const titleInput = form.querySelector('input[type="text"]') as HTMLInputElement;
    expect(titleInput.value).toBe("Spring Drop");

    // A background refetch lands while the dialog is open.
    mockUseBrandDropDetail.mockReturnValue({
      data: { ...brandDrop(true), description: "Server-side rewrite" },
      isLoading: false,
      error: null,
    });
    rerender(<BrandDropDetailPage />);

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(titleInput, "  Renamed  ");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    mockPatchCreative.mockResolvedValueOnce(undefined);
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    // Description was never touched here, so it must not ride along and
    // overwrite the value the refetch brought in.
    expect(mockPatchCreative).toHaveBeenCalledTimes(1);
    expect(mockPatchCreative).toHaveBeenLastCalledWith({ title: "Renamed" });
  });

  it("hides shipping address and shipment controls on non-physical drops", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(true),
        fulfillmentMode: "link",
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Berkeley Rowing Club",
            university: "UC Berkeley",
            category: "athletics",
            instagramHandle: "@calrowing",
            followerCount: 3400,
            pitch: "Link pitch",
            decision: "accepted",
            decisionSentAt: now,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    // Default Posts tab: Manage shipments is hidden on non-physical drops.
    expect(container.textContent).toContain("Posts by organization");
    expect(container.textContent).not.toContain("Manage shipments");
    const applicantsTab = container.querySelector('[data-testid="tab-applicants"]') as HTMLButtonElement;
    act(() => applicantsTab.click());
    expect(container.textContent).toContain("Berkeley Rowing Club");
    expect(container.textContent).not.toContain("Ship to:");
    expect(container.textContent).not.toContain("Address pending");
  });

  it("does not open Posts early for draft acceptances or sent denials while applying", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(false),
        stage: "applying",
        applications: [
          {
            id: "app-draft",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Draft Org",
            university: "Test University",
            category: "athletics",
            instagramHandle: "@draftorg",
            followerCount: 500,
            pitch: "Draft",
            decision: "accepted",
            decisionSentAt: null,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [],
          },
          {
            id: "app-denied",
            dropId: "drop-1",
            orgId: "org-2",
            orgName: "Denied Org",
            university: "Test University",
            category: "athletics",
            instagramHandle: "@deniedorg",
            followerCount: 500,
            pitch: "Denied",
            decision: "denied",
            decisionSentAt: now,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.textContent).not.toContain("Posts by organization");
    expect(container.querySelector('[data-testid="tab-posts"]')).toBeNull();
  });

  it("counts accepted physical seats that still need tracking", () => {
    const applicant = {
      id: "app-1",
      dropId: "drop-1",
      orgId: "org-1",
      orgName: "Berkeley Rowing Club",
      university: "Test University",
      category: "athletics",
      instagramHandle: "@berkeleyrowing",
      followerCount: 500,
      pitch: "We row",
      decision: "accepted",
      decisionSentAt: now,
      accountErased: false,
      attributedPostCount: 0,
      attributedLikes: 0,
      attributedComments: 0,
      attributedEngagement: 0,
      posts: [],
      shipments: [],
    };
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(true),
        stage: "live",
        applications: [applicant, { ...applicant, id: "app-2", shipments: [{ id: "s-1", carrier: "ups", trackingNumber: "1Z999" }] }],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.textContent).toContain("1 of 2 still need tracking");
  });

  it("shows all physical seats tracked once each has a tracking number", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(true),
        stage: "live",
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Berkeley Rowing Club",
            university: "Test University",
            category: "athletics",
            instagramHandle: "@berkeleyrowing",
            followerCount: 500,
            pitch: "We row",
            decision: "accepted",
            decisionSentAt: now,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [{ id: "s-1", carrier: "ups", trackingNumber: "1Z999" }],
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.textContent).toContain("All accepted orgs have tracking");
  });

  it("follows server updates to drop-wide instructions while the form is untouched", () => {
    const detail = (instructions: string) => ({
      ...brandDrop(true),
      fulfillmentMode: "code",
      fulfillmentInstructions: instructions,
      applications: [],
    });
    mockUseBrandDropDetail.mockReturnValue({ data: detail("Old text"), isLoading: false, error: null });
    const { container, rerender } = renderWithProviders(<BrandDropDetailPage />, {
      route: "/brand/drops/drop-1",
      path: "/brand/drops/:dropId",
    });
    const field = () =>
      container.querySelector<HTMLTextAreaElement>(
        '[data-testid="brand-fulfillment-instructions"]',
      ) as HTMLTextAreaElement;
    expect(field().value).toBe("Old text");

    mockUseBrandDropDetail.mockReturnValue({ data: detail("New text"), isLoading: false, error: null });
    rerender(<BrandDropDetailPage />);
    expect(field().value).toBe("New text");
    expect(
      container.querySelector('[data-testid="brand-fulfillment-save"]')?.hasAttribute("disabled"),
    ).toBe(true);
  });

  it("keeps an unsaved instruction edit when the server value changes", () => {
    const detail = (instructions: string) => ({
      ...brandDrop(true),
      fulfillmentMode: "code",
      fulfillmentInstructions: instructions,
      applications: [],
    });
    mockUseBrandDropDetail.mockReturnValue({ data: detail("Old text"), isLoading: false, error: null });
    const { container, rerender } = renderWithProviders(<BrandDropDetailPage />, {
      route: "/brand/drops/drop-1",
      path: "/brand/drops/:dropId",
    });
    const field = container.querySelector<HTMLTextAreaElement>(
      '[data-testid="brand-fulfillment-instructions"]',
    ) as HTMLTextAreaElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(field, "My draft");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(field.value).toBe("My draft");

    mockUseBrandDropDetail.mockReturnValue({ data: detail("Server text"), isLoading: false, error: null });
    rerender(<BrandDropDetailPage />);
    expect(field.value).toBe("My draft");
  });

  it("counts wide instructions as complete for instructions-mode seats", () => {
    mockUseBrandDropDetail.mockReturnValue({
      data: {
        ...brandDrop(true),
        fulfillmentMode: "instructions",
        fulfillmentInstructions: "Post a carousel and tag the brand.",
        applications: [
          {
            id: "app-1",
            dropId: "drop-1",
            orgId: "org-1",
            orgName: "Berkeley Rowing Club",
            university: "Test University",
            category: "athletics",
            instagramHandle: "@berkeleyrowing",
            followerCount: 500,
            pitch: "We row",
            decision: "accepted",
            decisionSentAt: now,
            accountErased: false,
            attributedPostCount: 0,
            attributedLikes: 0,
            attributedComments: 0,
            attributedEngagement: 0,
            posts: [],
            shipments: [],
            activationKit: null,
          },
        ],
      },
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(container.textContent).toContain("All accepted orgs have their details");
    expect(container.textContent).not.toContain("still need a note");
    // The per-seat row must agree with the summary: the note is optional once
    // the drop-wide text exists, so it cannot still ask for one.
    expect(container.textContent).not.toContain("Add note");
    expect(container.textContent).toContain("Note optional");
    const row = container.querySelector('[data-testid="brand-kit-app-1"]');
    expect(row?.getAttribute("aria-label")).toContain("Note optional");
    expect(row?.getAttribute("aria-label")).toContain("Berkeley Rowing Club");
  });
});
