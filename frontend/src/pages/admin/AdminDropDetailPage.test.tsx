/**
 * AdminDropDetailPage — Config is default for drafts; applicants for published.
 */
import { act } from "react";
import { ApiError } from "../../api/client";
import { renderWithProviders } from "../../testUtils";
import AdminDropDetailPage from "./AdminDropDetailPage";

const idleMutation = () => ({
  mutate: jest.fn(),
  mutateAsync: jest.fn().mockResolvedValue({}),
  isPending: false,
});

const mockUseAdminDrop = jest.fn();
const mockDecide = jest.fn().mockResolvedValue({});
const mockSetWrapped = jest.fn();
const mockPatch = jest.fn().mockResolvedValue({});
const mockPublishAsync = jest.fn().mockResolvedValue({});
const mockSetKit = jest.fn().mockResolvedValue({
  id: "kit-1",
  code: "TESTCODE",
  url: null,
  instructions: null,
});

jest.mock("../../api/hooks/useAdminHooks", () => ({
  useAdminDrop: (...args: unknown[]) => mockUseAdminDrop(...args),
  usePatchAdminDropConfig: () => ({ ...idleMutation(), mutateAsync: mockPatch }),
  usePublishDrop: () => ({ ...idleMutation(), mutateAsync: mockPublishAsync }),
  useAddApplicantShipment: () => idleMutation(),
  useDeleteApplicantShipment: () => idleMutation(),
  useSetApplicantActivationKit: () => ({ ...idleMutation(), mutateAsync: mockSetKit }),
  useSetAdminSeatDecision: () => ({ ...idleMutation(), mutateAsync: mockDecide }),
  useSendAdminDecisions: () => idleMutation(),
  useSetDropWrapped: () => ({ ...idleMutation(), mutateAsync: mockSetWrapped }),
  useHideDrop: () => idleMutation(),
  useDeleteSeat: () => idleMutation(),
  useCancelDrop: () => idleMutation(),
  useSetApplicantDelivered: () => idleMutation(),
  useUnhideDrop: () => idleMutation(),
  useAdminOrgs: () => ({ data: [], isPending: false, isError: false }),
  useAddOrgToDrop: () => idleMutation(),
  useSyncAndAutolink: () => idleMutation(),
}));

const now = Date.now();

function adminDrop(overrides: Record<string, unknown> = {}) {
  return {
    id: "drop-1",
    brandId: "brand-1",
    brandName: "Acme",
    brandStatus: "approved",
    brandInstagramHandle: null,
    title: "Spring Drop",
    description: "Real campaign",
    image: "https://cdn.example.test/hero.png",
    location: "Bay Area",
    capacityTotal: 8,
    applyOpenAt: now,
    applyCloseAt: now + 7 * 24 * 60 * 60 * 1000,
    stage: "draft",
    needsTracking: false,
    totalProductUnits: null,
    campaignHashtag: null,
    wrappedAt: null,
    publishedAt: null,
    hiddenAt: null,
    dropRequestId: null,
    createdAt: now,
    allocatedUnits: 0,
    linkedPostCount: 0,
    pendingSuggestionCount: 0,
    applicants: [],
    intents: [],
    trackerEvents: [],
    brandCanEditCreative: false,
    fulfillmentMode: "physical",
    fulfillmentInstructions: null,
    ...overrides,
  };
}

describe("AdminDropDetailPage", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    mockUseAdminDrop.mockReset();
  });

  function renderAt(path: string) {
    container = renderWithProviders(<AdminDropDetailPage />, {
      route: path,
      path: "/admin/drops/:dropId",
    }).container;
  }

  it("defaults to Config for an unpublished draft and shows who-can-edit", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: null }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    expect(
      container.querySelector('[data-testid="tab-config"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-testid="tab-tracker"]'),
    ).toBeTruthy();
    expect(container.querySelector('[data-testid="drop-wrap"]')).toBeNull();
    expect(container.textContent).toContain("Campaign");
    expect(
      container.querySelector('[data-testid="brand-can-edit-creative"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-testid="save-drop-config"]'),
    ).toBeTruthy();
    expect(container.querySelector('[data-testid="hide-drop"]')).toBeFalsy();
    const hero = container.querySelector(
      'img[src="https://cdn.example.test/hero.png"]',
    );
    expect(hero?.parentElement?.className).toContain("aspect-video");
    expect(container.querySelector("#drop-config-description")).toBeTruthy();
  });

  it("drafts a per-seat decision on Applicants", async () => {
    mockDecide.mockClear();
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        stage: "selecting",
        applyCloseAt: now - 60_000,
        applicants: [
          {
            id: "app-1",
            orgId: "org-1",
            userId: "user-1",
            orgName: "Theta",
            university: "Cornell",
            instagramHandle: "theta",
            followerCount: 10,
            deliveryAddress: null,
            shippingCity: null,
            shippingState: null,
            accountErased: false,
            decision: "applied",
            allocatedUnits: null,
            pitch: null,
            shipments: [],
            linkedPostCount: 0,
            appliedAt: now,
            decisionAt: null,
            decisionSentAt: null,
          },
        ],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    const select = container.querySelector(
      '[data-testid="decision-app-1"]',
    ) as HTMLSelectElement;
    expect(select.value).toBe("applied");
    await act(async () => {
      select.value = "accepted";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(mockDecide).toHaveBeenCalledWith({
      applicationId: "app-1",
      decision: "accepted",
      allocatedUnits: null,
    });
    expect(
      (container.querySelector('[data-testid="send-decisions"]') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("marks an unsent acceptance and holds tracking until it is sent", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        stage: "selecting",
        applicants: [
          {
            id: "app-1",
            orgId: "org-1",
            userId: "user-1",
            orgName: "Theta",
            university: "Cornell",
            instagramHandle: "theta",
            followerCount: 10,
            deliveryAddress: null,
            shippingCity: null,
            shippingState: null,
            accountErased: false,
            decision: "accepted",
            allocatedUnits: null,
            pitch: null,
            shipments: [],
            linkedPostCount: 0,
            appliedAt: now,
            decisionAt: now,
            decisionSentAt: null,
          },
        ],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");
    expect(container.textContent).toContain("Not sent");
    expect(container.textContent).toContain("Ready to send: accept 1 · deny 0");
    expect(container.textContent).toContain("Address pending");
    expect(container.querySelector('[data-testid="shipping-app-1"]')).toBeNull();
    expect(
      (container.querySelector('[data-testid="send-decisions"]') as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("defaults to Applicants for a published drop; Config holds the checkbox", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "selecting" }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    expect(
      container.querySelector('[data-testid="tab-applicants"]'),
    ).toBeTruthy();
    expect(container.querySelector('[data-testid="add-org-open"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="send-decisions"]')).toBeTruthy();
    expect(container.textContent).toContain("Signup intents (not applicants)");
    expect(container.querySelector('[data-testid="copy-public-drop-url"]')).toBeTruthy();
    expect(
      container.querySelector('[data-testid="brand-can-edit-creative"]'),
    ).toBeNull();

    const configTab = container.querySelector(
      '[data-testid="tab-config"]',
    ) as HTMLButtonElement;
    expect(configTab).toBeTruthy();
    act(() => {
      configTab.click();
    });
    expect(
      container.querySelector('[data-testid="brand-can-edit-creative"]'),
    ).toBeTruthy();
    expect(container.querySelector('[data-testid="hide-drop"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="hide-drop-confirm"]')).toBeNull();
    expect(container.querySelector('[data-testid="drop-unhide"]')).toBeFalsy();

    const trackerTab = container.querySelector(
      '[data-testid="tab-tracker"]',
    ) as HTMLButtonElement;
    act(() => {
      trackerTab.click();
    });
    expect(container.querySelector('[data-testid="drop-wrap"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="drop-unwrap"]')).toBeNull();

    // The wrap confirm says who gets emailed.
    act(() => {
      (container.querySelector('[data-testid="drop-wrap"]') as HTMLButtonElement).click();
    });
    expect(document.body.textContent).toContain('emailed "not selected"');
  });

  it("keeps a failed wrap in the dialog and closes after retry", async () => {
    mockSetWrapped.mockRejectedValueOnce(new Error("Internal failure")).mockResolvedValueOnce({});
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "live" }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=tracker");
    act(() => (container.querySelector('[data-testid="drop-wrap"]') as HTMLButtonElement).click());
    await act(async () => {
      (document.querySelector('[data-testid="drop-wrap-confirm"]') as HTMLButtonElement).click();
    });
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent)
      .toBe("Could not update the drop.");
    await act(async () => {
      (document.querySelector('[data-testid="drop-wrap-confirm"]') as HTMLButtonElement).click();
    });
    expect(mockSetWrapped).toHaveBeenLastCalledWith(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows follower count and city/state, with the full address in the shipments modal", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        applicants: [
          {
            id: "app-1",
            orgId: "org-1",
            userId: "user-1",
            orgName: "Theta",
            university: "Berkeley",
            instagramHandle: "theta",
            followerCount: 1262,
            deliveryAddress: "2301 Bancroft Way, Berkeley, CA 94720",
            shippingCity: "Berkeley",
            shippingState: "CA",
            accountErased: false,
            decision: "accepted",
            allocatedUnits: 2,
            pitch: null,
            shipments: [],
            linkedPostCount: 0,
            appliedAt: now,
            decisionAt: now,
            decisionSentAt: now,
          },
        ],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    expect(container.textContent).toContain("Followers");
    expect(container.textContent).toContain("1.3K");
    expect(container.textContent).toContain("Berkeley, CA");
    expect(container.textContent).not.toContain("2301 Bancroft Way");
    expect(container.querySelector('[data-testid="add-shipment-app-1"]')).toBeNull();

    act(() => {
      (container.querySelector('[data-testid="shipping-app-1"]') as HTMLButtonElement).click();
    });
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Shipments · Theta");
    expect(dialog.textContent).toContain("2301 Bancroft Way");
    const add = document.querySelector('[data-testid="add-shipment-app-1"]') as HTMLButtonElement;
    expect(add.disabled).toBe(true);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows an erased org as a frozen participant with delete only", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        applicants: [
          {
            id: "app-2",
            orgId: "org-2",
            userId: "user-2",
            orgName: "Deleted organization",
            university: "",
            metricsFrozenAt: now,
            instagramHandle: null,
            followerCount: 100,
            deliveryAddress: null,
            shippingCity: null,
            shippingState: null,
            accountErased: true,
            decision: "denied",
            allocatedUnits: null,
            pitch: null,
            shipments: [],
            linkedPostCount: 0,
            appliedAt: now,
            decisionAt: now,
            decisionSentAt: now,
          },
        ],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    expect(container.textContent).toContain("Deleted organization");
    expect(container.textContent).toContain("Metrics frozen");
    expect(container.textContent).not.toContain("Cornell University");
    expect(container.textContent).not.toContain("Account deleted");
    expect(container.querySelector('[data-testid="delete-seat-app-2"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="end-seat-app-2"]')).toBeNull();
  });

  function seat(overrides: Record<string, unknown> = {}) {
    return {
      id: "app-3",
      orgId: "org-3",
      userId: "user-3",
      orgName: "Kappa",
      university: "Duke",
      instagramHandle: "kappa",
      followerCount: 10,
      deliveryAddress: null,
      shippingCity: null,
      shippingState: null,
      accountErased: false,
      decision: "accepted",
      allocatedUnits: null,
      pitch: null,
      shipments: [],
      linkedPostCount: 0,
      appliedAt: now,
      decisionAt: now,
      decisionSentAt: now,
      addedBy: "apply",
      deliveredAt: null,
      endReason: null,
      ...overrides,
    };
  }

  it("ends a seat with a reason, and shows ended seats as read-only", async () => {
    mockDecide.mockClear();
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        stage: "live",
        applicants: [
          seat({ addedBy: "late_add" }),
          seat({ id: "app-4", decision: "removed", endReason: "No posts" }),
        ],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    expect(container.textContent).toContain("Late add");
    expect(container.querySelector('[data-testid="decision-app-4"]')).toBeNull();
    expect(container.textContent).toContain("No posts");
    expect(container.querySelector('[data-testid="end-seat-app-4"]')).toBeNull();
    expect(container.querySelector('[data-testid="shipping-app-3"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="shipping-app-4"]')).toBeNull();

    act(() => {
      (container.querySelector('[data-testid="end-seat-app-3"]') as HTMLButtonElement).click();
    });
    const reason = document.querySelector(
      '[data-testid="end-reason-app-3"]',
    ) as HTMLTextAreaElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(reason, "Missed the deadline");
      reason.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      (
        document.querySelector('[data-testid="end-seat-submit-app-3"]') as HTMLButtonElement
      ).click();
    });
    expect(mockDecide).toHaveBeenCalledWith({
      applicationId: "app-3",
      decision: "removed",
      allocatedUnits: null,
      reason: "Missed the deadline",
    });
  });

  const pkg = (id: string) => ({ id, trackingNumber: id, carrier: "ups", trackUrl: null });
  it.each([
    [{}, "Not shipped"],
    [{ shipments: [pkg("s1")] }, "Shipped · 1 package"],
    [{ shipments: [pkg("s1"), pkg("s2")] }, "Shipped · 2 packages"],
    [{ deliveredAt: now }, "Delivered ·"],
  ])("shows the live seat's shipping chip (%#)", (overrides, label) => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "live", applicants: [seat(overrides)] }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");
    const chip = container.querySelector('[data-testid="shipping-app-3"]') as HTMLButtonElement;
    expect(chip.textContent).toContain(label);
    // The accessible name starts with the visible label (label-in-name).
    expect(chip.getAttribute("aria-label")).toMatch(new RegExp(`^${label}.* – shipments for Kappa$`));
  });

  it("shows an activation-kit chip instead of shipping on a non-physical drop, and saves from the modal", async () => {
    mockSetKit.mockClear();
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        stage: "live",
        fulfillmentMode: "link",
        applicants: [seat({})],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    expect(container.querySelector('[data-testid="shipping-app-3"]')).toBeNull();
    const chip = container.querySelector(
      '[data-testid="activation-kit-app-3"]',
    ) as HTMLButtonElement;
    expect(chip.textContent).toContain("No kit yet");

    act(() => chip.click());
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Activation kit · Kappa");
    const urlInput = dialog.querySelector(
      'input[id$="-url"]',
    ) as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(urlInput, "https://example.com/x");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      (
        dialog.querySelector('[data-testid="activation-kit-save-app-3"]') as HTMLButtonElement
      ).click();
    });
    expect(mockSetKit).toHaveBeenCalledWith({ url: "https://example.com/x" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("names the missing piece on an empty instructions-mode seat", () => {
    // The wide text lives on drop config, so "No kit yet" would send the admin
    // looking for a per-seat kit that instructions mode does not need.
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        stage: "live",
        fulfillmentMode: "instructions",
        fulfillmentInstructions: "",
        applicants: [seat({})],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    const chip = container.querySelector(
      '[data-testid="activation-kit-app-3"]',
    ) as HTMLButtonElement;
    expect(chip.textContent).toContain("No instructions yet");
    expect(chip.textContent).not.toContain("No kit yet");
    expect(chip.getAttribute("aria-label")).toContain("No instructions yet");
  });

  it("marks an instructions-mode seat ready when only the drop-wide text exists", () => {
    // The per-seat note is optional in instructions mode: the drop-wide text
    // alone makes the seat ready. The chip must follow that rule.
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        stage: "live",
        fulfillmentMode: "instructions",
        fulfillmentInstructions: "Post one story and one reel, tag the brand.",
        applicants: [seat({})],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    const chip = container.querySelector(
      '[data-testid="activation-kit-app-3"]',
    ) as HTMLButtonElement;
    expect(chip.textContent).toContain("Instructions set");
    expect(chip.textContent).not.toContain("No kit yet");
    // The column is not a kit in this mode: the text lives on drop config.
    const headers = Array.from(container.querySelectorAll("th")).map((th) => th.textContent);
    expect(headers).toContain("Instructions");
    expect(headers).not.toContain("Activation kit");
    // The accessible name has to contain the visible label (WCAG 2.5.3).
    expect(chip.getAttribute("aria-label")).toContain("Instructions set");
  });

  it("surfaces 422 validation errors in the activation-kit modal and keeps it open", async () => {
    mockSetKit.mockRejectedValueOnce(
      new ApiError("VALIDATION_ERROR", "Request validation failed.", 422, {
        errors: [{ loc: ["body", "url"], msg: "Value error, Link must be a valid https:// or http:// URL" }],
      }),
    );
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        stage: "live",
        fulfillmentMode: "link",
        applicants: [seat({})],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    act(() => {
      (container.querySelector('[data-testid="activation-kit-app-3"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (document.querySelector('[data-testid="activation-kit-save-app-3"]') as HTMLButtonElement).click();
    });
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain("Link must be a valid https:// or http:// URL");
  });

  it("offers cancel on a running drop and shows a canceled drop as final", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "live" }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=tracker");
    expect(container.querySelector('[data-testid="drop-cancel"]')).toBeTruthy();

    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "canceled", canceledAt: now }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=tracker");
    expect(container.querySelector('[data-testid="drop-canceled"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="drop-cancel"]')).toBeNull();
    expect(container.querySelector('[data-testid="drop-wrap"]')).toBeNull();
  });

  it("opens a hide dialog that asks the admin to type the drop title", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    const trigger = container.querySelector(
      '[data-testid="hide-drop"]',
    ) as HTMLButtonElement;
    act(() => {
      trigger.click();
    });
    const input = document.querySelector(
      '[data-testid="hide-drop-confirm"]',
    ) as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(document.body.textContent).toContain("Type the drop title to confirm");
    const submit = document.querySelector(
      '[data-testid="hide-drop-submit"]',
    ) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    const setValue = (value: string) => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    act(() => {
      setValue("hide");
    });
    expect(submit.disabled).toBe(true);
    act(() => {
      setValue("  Spring Drop  ");
    });
    expect(submit.disabled).toBe(false);
  });

  it("clears the brand-email checkbox when the hide dialog is dismissed", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");

    const trigger = container.querySelector(
      '[data-testid="hide-drop"]',
    ) as HTMLButtonElement;
    act(() => {
      trigger.click();
    });
    const box = document.querySelector(
      '[data-testid="hide-drop-notify-brand"]',
    ) as HTMLInputElement;
    expect(box.checked).toBe(false);
    act(() => {
      box.click();
    });
    expect(box.checked).toBe(true);
    const cancel = Array.from(document.querySelectorAll("button")).find(
      (el) => el.textContent === "Cancel",
    ) as HTMLButtonElement;
    act(() => {
      cancel.click();
    });
    act(() => {
      trigger.click();
    });
    const reopened = document.querySelector(
      '[data-testid="hide-drop-notify-brand"]',
    ) as HTMLInputElement;
    expect(reopened.checked).toBe(false);
  });

  it("shows unhide when the drop is hidden", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, hiddenAt: now }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");
    expect(container.querySelector('[data-testid="drop-unhide"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="hide-drop"]')).toBeFalsy();
    expect(container.querySelector('[data-testid="add-org-open"]')).toBeFalsy();
  });

  it("shows sync-and-autolink on a live drop", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "live" }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=attribution");
    expect(
      container.querySelector('[data-testid="sync-and-autolink"]'),
    ).toBeTruthy();
  });

  it("shows sync-and-autolink on a wrapped drop", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "wrapped", wrappedAt: now }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=attribution");
    expect(
      container.querySelector('[data-testid="sync-and-autolink"]'),
    ).toBeTruthy();
  });

  it("keeps late-add on a wrapped drop and offers unwrap", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "wrapped", wrappedAt: now }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1");
    expect(container.querySelector('[data-testid="add-org-open"]')).toBeTruthy();
    act(() => {
      (container.querySelector('[data-testid="tab-tracker"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="drop-unwrap"]')).toBeTruthy();
  });

  it("leaves only the copy editable on a wrapped drop", () => {
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, stage: "wrapped", wrappedAt: now }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=config");
    expect(container.textContent).toContain("only the copy, location and fulfillment instructions can change");
    const disabled = (id: string) =>
      (container.querySelector(`#${id}`) as HTMLInputElement | null)?.disabled;
    expect(disabled("drop-config-title")).toBe(false);
    expect(disabled("drop-config-location")).toBe(false);
    expect(disabled("drop-config-capacity")).toBe(true);
    expect(disabled("drop-config-hashtag")).toBe(true);
    expect(disabled("drop-config-close-at")).toBe(true);
    expect(disabled("drop-config-fulfillment-mode")).toBe(true);
  });

  const typeInto = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  it.each([
    ["only the changed field", {}, ["drop-config-title", "New title"], { title: "New title" }],
    [
      "only the edited date",
      {},
      ["drop-config-close-at", "2030-01-02T10:00"],
      { applyCloseAt: new Date("2030-01-02T10:00").getTime() },
    ],
    ["null when units are cleared", { totalProductUnits: 40 }, null, { totalProductUnits: null }],
  ] as const)("Config save sends %s", async (_name, overrides, edit, expected) => {
    mockPatch.mockClear();
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, ...overrides }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=config");
    act(() => {
      if (edit) {
        typeInto(container.querySelector(`#${edit[0]}`) as HTMLInputElement, edit[1]);
      } else {
        const clear = [...container.querySelectorAll("label")].find((l) =>
          l.textContent?.includes("Clear to spot-only"),
        );
        clear?.querySelector("input")?.click();
      }
    });
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).toHaveBeenCalledWith(expected);
  });

  it("locks the fulfillment mode when a seat exists only as a kit", () => {
    // The API locks the mode on any kit, delivered seat, or shipment, not just
    // an accepted decision — a withdrawn seat keeps its record.
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({
        publishedAt: now,
        stage: "selecting",
        applicants: [
          {
            id: "app-1",
            orgId: "org-1",
            userId: "user-1",
            orgName: "Theta",
            university: "Cornell",
            instagramHandle: "theta",
            followerCount: 10,
            deliveryAddress: null,
            shippingCity: null,
            shippingState: null,
            accountErased: false,
            decision: "withdrew",
            allocatedUnits: null,
            pitch: null,
            shipments: [],
            linkedPostCount: 0,
            appliedAt: now,
            decisionAt: now,
            decisionSentAt: now,
            activationKit: { id: "kit-1", code: "CODE1", url: null, instructions: null },
            deliveredAt: null,
          },
        ],
      }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=config");
    expect(
      (container.querySelector("#drop-config-fulfillment-mode") as HTMLSelectElement).disabled,
    ).toBe(true);
  });

  it("saves a changed fulfillment mode from Config", async () => {
    mockPatch.mockClear();
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=config");
    const select = container.querySelector(
      "#drop-config-fulfillment-mode",
    ) as HTMLSelectElement;
    expect(select.value).toBe("physical");
    act(() => {
      select.value = "link";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).toHaveBeenCalledWith({ fulfillmentMode: "link" });
  });

  it("does not patch when nothing changed", async () => {
    mockPatch.mockClear();
    mockUseAdminDrop.mockReturnValue({ data: adminDrop(), isPending: false, isError: false });
    renderAt("/admin/drops/drop-1?tab=config");
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).not.toHaveBeenCalled();
    expect(container.textContent).toContain("No changes to save.");
  });

  it("does not save a mode or window that changed elsewhere while Config is open", async () => {
    // The request page patches the same drop. An untouched Config form must
    // not write its stale mode or minute back over that newer value.
    mockPatch.mockClear();
    const drop = adminDrop({ publishedAt: now, fulfillmentMode: "link" });
    mockUseAdminDrop.mockReturnValue({ data: drop, isPending: false, isError: false });
    const { container, rerender } = renderWithProviders(<AdminDropDetailPage />, {
      route: "/admin/drops/drop-1?tab=config",
      path: "/admin/drops/:dropId",
    });
    mockUseAdminDrop.mockReturnValue({
      data: {
        ...drop,
        fulfillmentMode: "code",
        applyCloseAt: drop.applyCloseAt + 2 * 60000,
      },
      isPending: false,
      isError: false,
    });
    rerender(<AdminDropDetailPage />);
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).not.toHaveBeenCalled();
    expect(container.textContent).toContain("No changes to save.");
  });

  it("follows a copy change that arrived while Config was open and does not save it back", async () => {
    // Prefill on the request page rewrites title, location, and capacity on the
    // same drop. An untouched Config form must show the new copy, not keep the
    // old values it loaded.
    mockPatch.mockClear();
    const drop = adminDrop({ publishedAt: now, title: "Original title" });
    mockUseAdminDrop.mockReturnValue({ data: drop, isPending: false, isError: false });
    const { container, rerender } = renderWithProviders(<AdminDropDetailPage />, {
      route: "/admin/drops/drop-1?tab=config",
      path: "/admin/drops/:dropId",
    });
    const input = (id: string) =>
      container.querySelector(`#${id}`) as HTMLInputElement;
    expect(input("drop-config-title").value).toBe("Original title");

    mockUseAdminDrop.mockReturnValue({
      data: { ...drop, title: "Prefilled title", location: "Seattle", capacityTotal: 12 },
      isPending: false,
      isError: false,
    });
    rerender(<AdminDropDetailPage />);
    expect(input("drop-config-title").value).toBe("Prefilled title");
    expect(input("drop-config-location").value).toBe("Seattle");
    expect(input("drop-config-capacity").value).toBe("12");

    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it("stops sending a control once it has been saved", async () => {
    // A saved edit is the server's now; a later change from another editor must
    // not be overwritten just because this form used the control earlier.
    mockPatch.mockClear();
    const drop = adminDrop({ publishedAt: now, title: "Original title" });
    mockUseAdminDrop.mockReturnValue({ data: drop, isPending: false, isError: false });
    const { container, rerender } = renderWithProviders(<AdminDropDetailPage />, {
      route: "/admin/drops/drop-1?tab=config",
      path: "/admin/drops/:dropId",
    });
    act(() => typeInto(container.querySelector("#drop-config-title") as HTMLInputElement, "Mine"));
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).toHaveBeenCalledWith({ title: "Mine" });

    mockPatch.mockClear();
    mockUseAdminDrop.mockReturnValue({
      data: { ...drop, title: "Changed elsewhere" },
      isPending: false,
      isError: false,
    });
    rerender(<AdminDropDetailPage />);
    expect((container.querySelector("#drop-config-title") as HTMLInputElement).value).toBe(
      "Changed elsewhere",
    );
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it("releases a control that was changed and put back", async () => {
    // Trying a mode and returning to the loaded value leaves no pending edit, so
    // a newer mode saved from the request page must win on the next refetch
    // instead of being overwritten by this form's stale copy.
    mockPatch.mockClear();
    const drop = adminDrop({ publishedAt: now, fulfillmentMode: "link" });
    mockUseAdminDrop.mockReturnValue({ data: drop, isPending: false, isError: false });
    const { container, rerender } = renderWithProviders(<AdminDropDetailPage />, {
      route: "/admin/drops/drop-1?tab=config",
      path: "/admin/drops/:dropId",
    });
    const select = container.querySelector(
      "#drop-config-fulfillment-mode",
    ) as HTMLSelectElement;
    expect(select.value).toBe("link");
    act(() => {
      select.value = "code";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    act(() => {
      select.value = "link";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    mockUseAdminDrop.mockReturnValue({
      data: { ...drop, fulfillmentMode: "physical" },
      isPending: false,
      isError: false,
    });
    rerender(<AdminDropDetailPage />);
    expect(select.value).toBe("physical");
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).not.toHaveBeenCalled();
    expect(container.textContent).toContain("No changes to save.");
  });

  it("releases a control when a refetch lands on the value it already shows", async () => {
    // If another editor saves the same title, the refetch ends this form's edit;
    // a later different title must then win instead of being overwritten on save.
    mockPatch.mockClear();
    const drop = adminDrop({ publishedAt: now, title: "Spring" });
    mockUseAdminDrop.mockReturnValue({ data: drop, isPending: false, isError: false });
    const { container, rerender } = renderWithProviders(<AdminDropDetailPage />, {
      route: "/admin/drops/drop-1?tab=config",
      path: "/admin/drops/:dropId",
    });
    const title = () => container.querySelector("#drop-config-title") as HTMLInputElement;
    act(() => typeInto(title(), "Summer"));
    mockUseAdminDrop.mockReturnValue({
      data: { ...drop, title: "Summer" },
      isPending: false,
      isError: false,
    });
    rerender(<AdminDropDetailPage />);
    expect(title().value).toBe("Summer");

    mockUseAdminDrop.mockReturnValue({
      data: { ...drop, title: "Fall" },
      isPending: false,
      isError: false,
    });
    rerender(<AdminDropDetailPage />);
    expect(title().value).toBe("Fall");
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).not.toHaveBeenCalled();
    expect(container.textContent).toContain("No changes to save.");
  });

  it("restores the server values when there is nothing to save", async () => {
    // Typing a budget and clearing it leaves the same null the server has. The
    // empty save must put the screen back on the server, not freeze the typed
    // text as the new baseline.
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: now, totalProductUnits: null }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=config");
    act(() => {
      typeInto(container.querySelector("#drop-config-units") as HTMLInputElement, "100");
      const clear = [...container.querySelectorAll("label")].find((l) =>
        l.textContent?.includes("Clear to spot-only"),
      );
      clear?.querySelector("input")?.click();
    });
    await act(async () =>
      (container.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(container.textContent).toContain("No changes to save.");
    expect((container.querySelector("#drop-config-units") as HTMLInputElement).value).toBe("");
  });

  it("saves the dirty form before publishing", async () => {
    // Publish sends the configuration on screen, not the last saved one.
    mockPatch.mockClear();
    mockPublishAsync.mockClear();
    mockUseAdminDrop.mockReturnValue({
      data: adminDrop({ publishedAt: null, title: "Spring Drop" }),
      isPending: false,
      isError: false,
    });
    renderAt("/admin/drops/drop-1?tab=config");
    act(() =>
      typeInto(container.querySelector("#drop-config-title") as HTMLInputElement, "Renamed"),
    );
    await act(async () =>
      (container.querySelector('[data-testid="publish-drop"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).toHaveBeenCalledWith({ title: "Renamed" });
    expect(mockPublishAsync).toHaveBeenCalledTimes(1);
  });

  it("follows a server-side instruction change instead of saving stale text", async () => {
    mockPatch.mockClear();
    const drop = adminDrop({
      publishedAt: now,
      fulfillmentMode: "link",
      fulfillmentInstructions: "Old text",
    });
    mockUseAdminDrop.mockReturnValue({ data: drop, isPending: false, isError: false });
    const { container, rerender } = renderWithProviders(<AdminDropDetailPage />, {
      route: "/admin/drops/drop-1?tab=config",
      path: "/admin/drops/:dropId",
    });
    const field = () =>
      document.querySelector<HTMLTextAreaElement>(
        '[data-testid="drop-config-fulfillment-instructions"]',
      ) as HTMLTextAreaElement;
    expect(field().value).toBe("Old text");

    mockUseAdminDrop.mockReturnValue({
      data: { ...drop, fulfillmentInstructions: "New text" },
      isPending: false,
      isError: false,
    });
    rerender(<AdminDropDetailPage />);
    expect(field().value).toBe("New text");
    await act(async () =>
      (document.querySelector('[data-testid="save-drop-config"]') as HTMLButtonElement).click(),
    );
    expect(mockPatch).not.toHaveBeenCalled();
    expect(container.textContent).toContain("No changes to save.");
  });
});
