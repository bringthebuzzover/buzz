/**
 * AdminDropRequestDetailPage — Publish stays disabled until required fields.
 */
import { act, useState } from "react";
import { Link } from "react-router-dom";
import { renderWithProviders } from "../../testUtils";
import AdminDropRequestDetailPage from "./AdminDropRequestDetailPage";

const mockUseAdminDropRequest = jest.fn();
const mockUseAdminDrop = jest.fn();
const mockCreateDrop = jest.fn();
const mockPatchDrop = jest.fn();
const mockPublish = jest.fn();
let mockPending = false;

jest.mock("../../api/hooks/useAdminHooks", () => ({
  useAdminDropRequest: (...args: unknown[]) => mockUseAdminDropRequest(...args),
  useAdminDrop: (...args: unknown[]) => mockUseAdminDrop(...args),
  useCreateAdminDrop: () => ({
    mutateAsync: (...args: unknown[]) => mockCreateDrop(...args),
    isPending: mockPending,
  }),
  usePatchAdminDropConfig: () => ({
    mutateAsync: (...args: unknown[]) => mockPatchDrop(...args),
    isPending: mockPending,
  }),
  usePublishDrop: () => ({
    mutateAsync: (...args: unknown[]) => mockPublish(...args),
    isPending: false,
  }),
}));

const now = Date.now();

const openTicket = {
  id: "req-1",
  brandId: "brand-1",
  brandName: "Acme",
  message: "Want a spring drop",
  notes: null,
  status: "received",
  convertedDropId: null as string | null,
  createdAt: now,
  updatedAt: now,
};

function linkedDrop(publishedAt: number | null) {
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
    applyOpenAt: now + 86400000,
    applyCloseAt: now + 8 * 86400000,
    stage: "upcoming",
    needsTracking: false,
    totalProductUnits: null,
    campaignHashtag: null,
    wrappedAt: null,
    publishedAt,
    dropRequestId: "req-1",
    createdAt: now,
    allocatedUnits: 0,
    linkedPostCount: 0,
    pendingSuggestionCount: 0,
    applicants: [],
    trackerEvents: [],
    brandCanEditCreative: false,
    fulfillmentMode: "physical",
  };
}

describe("AdminDropRequestDetailPage", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    mockPending = false;
    mockPatchDrop.mockReset();
    mockCreateDrop.mockReset();
    mockPublish.mockReset();
    mockCreateDrop.mockResolvedValue({
      id: "drop-1",
      publishedAt: null,
    });
    mockUseAdminDropRequest.mockReturnValue({
      data: { ...openTicket },
      isPending: false,
      isError: false,
    });
    mockUseAdminDrop.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: false,
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it("uses one range picker for the draft application window", () => {
    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;

    expect(container.querySelector("#draft-open-at-trigger")).toBeTruthy();
    expect(container.querySelector("#draft-close-at-trigger")).toBeNull();
    expect(container.querySelector('[data-testid="draft-open-at"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="draft-close-at"]')).toBeTruthy();
  });

  it("disables Publish until a draft exists with required fields", () => {
    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;

    expect(container.querySelector('[data-testid="publish-drop"]')).toBeNull();
    const stub = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent === "Publish",
    ) as HTMLButtonElement | undefined;
    expect(stub).toBeTruthy();
    expect(stub!.disabled).toBe(true);

    const save = container.querySelector(
      '[data-testid="save-draft"]',
    ) as HTMLButtonElement | null;
    expect(save).toBeTruthy();
    expect(save!.disabled).toBe(true);
  });

  function setInput(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function fillRequired(container: HTMLElement, image: string) {
    setInput(
      container.querySelector('[data-testid="draft-title"]') as HTMLInputElement,
      "Spring Drop",
    );
    setInput(
      container.querySelector(
        '[data-testid="draft-description"]',
      ) as HTMLTextAreaElement,
      "Real campaign",
    );
    setInput(
      container.querySelector('[data-testid="draft-image"]') as HTMLInputElement,
      image,
    );
    setInput(
      container.querySelector('[data-testid="draft-location"]') as HTMLInputElement,
      "Bay Area",
    );
  }

  it("keeps Save draft disabled for http and placehold.co images", () => {
    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;

    const save = () =>
      container.querySelector('[data-testid="save-draft"]') as HTMLButtonElement;

    act(() => {
      fillRequired(container, "http://cdn.example.test/hero.png");
    });
    expect(save().disabled).toBe(true);

    act(() => {
      fillRequired(container, "https://placehold.co/600x400/png");
    });
    expect(save().disabled).toBe(true);

    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
    });
    expect(save().disabled).toBe(false);
  });

  it("enables Publish after Save draft returns a drop", async () => {
    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;

    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
    });
    const save = container.querySelector(
      '[data-testid="save-draft"]',
    ) as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    await act(async () => {
      save.click();
    });

    const publish = container.querySelector(
      '[data-testid="publish-drop"]',
    ) as HTMLButtonElement | null;
    expect(publish).toBeTruthy();
    expect(publish!.disabled).toBe(false);
  });

  it("disables the editor until a linked draft finishes loading", () => {
    mockUseAdminDropRequest.mockReturnValue({
      data: {
        ...openTicket,
        status: "converted",
        convertedDropId: "drop-1",
      },
      isPending: false,
      isError: false,
    });
    mockUseAdminDrop.mockReturnValue({
      data: undefined,
      isPending: true,
      isError: false,
    });

    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;

    const title = container.querySelector(
      '[data-testid="draft-title"]',
    ) as HTMLInputElement;
    const save = container.querySelector(
      '[data-testid="save-draft"]',
    ) as HTMLButtonElement;
    const prefill = container.querySelector(
      '[data-testid="prefill-from-request"]',
    ) as HTMLButtonElement;
    expect(title.disabled).toBe(true);
    expect(save.disabled).toBe(true);
    expect(prefill.disabled).toBe(true);
  });

  it("keeps the editor disabled when the linked draft fails to load", () => {
    // A converted ticket with no loaded draft is not a blank slate; saving
    // would try to create a second drop for the same ticket.
    mockUseAdminDropRequest.mockReturnValue({
      data: {
        ...openTicket,
        status: "converted",
        convertedDropId: "drop-1",
      },
      isPending: false,
      isError: false,
    });
    mockUseAdminDrop.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
    });

    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;

    expect(container.textContent).toContain("Could not load the linked drop.");
    const save = container.querySelector(
      '[data-testid="save-draft"]',
    ) as HTMLButtonElement;
    const title = container.querySelector(
      '[data-testid="draft-title"]',
    ) as HTMLInputElement;
    expect(save.disabled).toBe(true);
    expect(title.disabled).toBe(true);
  });

  it("keeps draft-title / save-draft / publish-drop for an unpublished converted drop", () => {
    mockUseAdminDropRequest.mockReturnValue({
      data: {
        ...openTicket,
        status: "converted",
        convertedDropId: "drop-1",
      },
      isPending: false,
      isError: false,
    });
    mockUseAdminDrop.mockReturnValue({
      data: linkedDrop(null),
      isPending: false,
      isError: false,
    });

    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;

    expect(container.querySelector('[data-testid="draft-title"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="save-draft"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="publish-drop"]')).toBeTruthy();
  });

  it("hides the draft form after publish and links to drop Config", () => {
    mockUseAdminDropRequest.mockReturnValue({
      data: {
        ...openTicket,
        status: "converted",
        convertedDropId: "drop-1",
      },
      isPending: false,
      isError: false,
    });
    mockUseAdminDrop.mockReturnValue({
      data: linkedDrop(now),
      isPending: false,
      isError: false,
    });

    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;

    expect(container.querySelector('[data-testid="draft-title"]')).toBeNull();
    expect(container.querySelector('[data-testid="save-draft"]')).toBeNull();
    expect(container.querySelector('[data-testid="publish-drop"]')).toBeNull();
    expect(container.querySelector('[data-testid="prefill-from-request"]')).toBeNull();
    const configLink = Array.from(container.querySelectorAll("a")).find((el) =>
      (el.getAttribute("href") ?? "").includes("tab=config"),
    );
    expect(configLink).toBeTruthy();
  });

  const field = (name: string) =>
    container.querySelector(`[data-testid="draft-${name}"]`) as HTMLInputElement | HTMLTextAreaElement;
  const saveButton = () =>
    container.querySelector('[data-testid="save-draft"]') as HTMLButtonElement;
  const fieldTime = (name: string) => new Date(field(name).value).getTime();

  it.each(["title", "description", "image", "location", "capacity", "open-at", "close-at"])(
    "blocks saving when required %s is empty",
    (name) => {
      renderOpenTicket();
      act(() => fillRequired(container, "https://cdn.example.test/hero.png"));
      expect(saveButton().disabled).toBe(false);
      const blank = name === "capacity" || name.endsWith("-at") ? "" : "   ";
      act(() => setInput(field(name), blank));
      expect(saveButton().disabled).toBe(true);
      act(() => saveButton().click());
      expect(mockCreateDrop).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])("prefills and submits the shared form (edit=%s)", async (edit) => {
    jest.spyOn(Date, "now").mockReturnValue(now);
    const drop = {
      ...linkedDrop(null), totalProductUnits: 96, campaignHashtag: "testdrop",
      brandCanEditCreative: true,
    };
    if (edit) {
      mockUseAdminDrop.mockReturnValue({ data: drop, isPending: false, isError: false });
    }
    renderOpenTicket();
    const expectedValues = edit
      ? [drop.title, drop.description, drop.image, drop.location, "8", "96", "testdrop"]
      : ["", "", "", "", "10", "", ""];
    ["title", "description", "image", "location", "capacity", "units", "hashtag"].forEach(
      (name, index) => expect(field(name).value).toBe(expectedValues[index]),
    );
    const toggle = container.querySelector('[data-testid="draft-brand-can-edit"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe(String(edit));
    expect(fieldTime("open-at")).toBe(Math.floor(drop.applyOpenAt / 60000) * 60000);
    expect(fieldTime("close-at")).toBe(Math.floor(drop.applyCloseAt / 60000) * 60000);
    expect(fieldTime("open-at")).toBeGreaterThan(Date.now());
    expect(fieldTime("close-at")).toBeGreaterThan(fieldTime("open-at"));
    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
      setInput(field("title"), "  Test Drop  ");
      setInput(field("capacity"), "12");
    });
    const expected = {
      title: "Test Drop", description: "Real campaign",
      image: "https://cdn.example.test/hero.png", location: "Bay Area", capacityTotal: 12,
      totalProductUnits: edit ? 96 : null, campaignHashtag: edit ? "testdrop" : null,
      brandCanEditCreative: edit,
    };
    await act(async () => { saveButton().click(); });
    expect(edit ? mockPatchDrop : mockCreateDrop).toHaveBeenCalledTimes(1);
    // An existing draft sends only the controls the admin used; a new drop has
    // nothing stored yet, so its create carries the whole form.
    expect(edit ? mockPatchDrop : mockCreateDrop).toHaveBeenCalledWith(edit ? {
      title: "Test Drop", capacityTotal: 12,
    } : {
      brandId: "brand-1", dropRequestId: "req-1", fulfillmentMode: "physical",
      applyOpenAt: fieldTime("open-at"), applyCloseAt: fieldTime("close-at"), ...expected,
    });
    expect(edit ? mockCreateDrop : mockPatchDrop).not.toHaveBeenCalled();
  });

  it("does not write back an apply window that changed after the form loaded", async () => {
    // Another editor moves the window on drop config while this page is open.
    // The untouched inputs still show the loaded minute, so saving must not
    // treat them as an edit and overwrite the newer stored value.
    const loaded = linkedDrop(null);
    mockUseAdminDrop.mockReturnValue({ data: loaded, isPending: false, isError: false });
    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <>
          <button data-testid="refetch" data-tick={tick} onClick={() => setTick((n) => n + 1)}>
            refetch
          </button>
          <AdminDropRequestDetailPage />
        </>
      );
    }
    container = renderWithProviders(<Harness />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;
    mockUseAdminDrop.mockReturnValue({
      data: { ...loaded, applyCloseAt: loaded.applyCloseAt + 2 * 60000 },
      isPending: false,
      isError: false,
    });
    act(() => {
      (document.querySelector('[data-testid="refetch"]') as HTMLButtonElement).click();
    });
    const save = document.querySelector(
      '[data-testid="save-draft"]',
    ) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await act(async () => {
      save.click();
    });
    expect(mockPatchDrop).toHaveBeenCalledTimes(1);
    const body = mockPatchDrop.mock.calls[0][0];
    expect(body).not.toHaveProperty("applyCloseAt");
    expect(body).not.toHaveProperty("applyOpenAt");
  });

  it("does not write back a draft that changed on drop config while this page is open", async () => {
    // A Config save can change title, capacity, and units on the same draft. The
    // untouched request form must show the new values and leave them out of its
    // own save instead of writing the older copy back.
    const loaded = linkedDrop(null);
    mockUseAdminDrop.mockReturnValue({ data: loaded, isPending: false, isError: false });
    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <>
          <button data-testid="refetch" data-tick={tick} onClick={() => setTick((n) => n + 1)}>
            refetch
          </button>
          <AdminDropRequestDetailPage />
        </>
      );
    }
    container = renderWithProviders(<Harness />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;
    mockUseAdminDrop.mockReturnValue({
      data: { ...loaded, title: "Config title", capacityTotal: 12, totalProductUnits: 24 },
      isPending: false,
      isError: false,
    });
    act(() => {
      (document.querySelector('[data-testid="refetch"]') as HTMLButtonElement).click();
    });
    expect(field("title").value).toBe("Config title");
    expect(field("capacity").value).toBe("12");
    expect(field("units").value).toBe("24");
    const save = document.querySelector('[data-testid="save-draft"]') as HTMLButtonElement;
    await act(async () => {
      save.click();
    });
    for (const key of ["title", "capacityTotal", "totalProductUnits", "location", "campaignHashtag"]) {
      expect(mockPatchDrop.mock.calls[0][0]).not.toHaveProperty(key);
    }
  });

  it("stops sending a control once it has been saved", async () => {
    // After a save the server owns the value; a later change from Config must
    // not be overwritten just because this form used the control earlier.
    const loaded = linkedDrop(null);
    mockUseAdminDrop.mockReturnValue({ data: loaded, isPending: false, isError: false });
    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <>
          <button data-testid="refetch" data-tick={tick} onClick={() => setTick((n) => n + 1)}>
            refetch
          </button>
          <AdminDropRequestDetailPage />
        </>
      );
    }
    container = renderWithProviders(<Harness />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;
    act(() => setInput(field("title"), "Mine"));
    await act(async () => {
      (document.querySelector('[data-testid="save-draft"]') as HTMLButtonElement).click();
    });
    expect(mockPatchDrop).toHaveBeenCalledWith({ title: "Mine" });
    mockPatchDrop.mockClear();
    mockUseAdminDrop.mockReturnValue({
      data: { ...loaded, title: "Changed elsewhere" },
      isPending: false,
      isError: false,
    });
    act(() => {
      (document.querySelector('[data-testid="refetch"]') as HTMLButtonElement).click();
    });
    expect(field("title").value).toBe("Changed elsewhere");
    await act(async () => {
      (document.querySelector('[data-testid="save-draft"]') as HTMLButtonElement).click();
    });
    expect(mockPatchDrop.mock.calls[0][0]).not.toHaveProperty("title");
  });

  it("releases a mode that was changed and put back", async () => {
    // Trying the other mode and returning to the saved one leaves no pending
    // edit, so a newer mode saved from drop config must win on the next refetch.
    const loaded = { ...linkedDrop(null), fulfillmentMode: "link" };
    mockUseAdminDrop.mockReturnValue({ data: loaded, isPending: false, isError: false });
    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <>
          <button data-testid="refetch" data-tick={tick} onClick={() => setTick((n) => n + 1)}>
            refetch
          </button>
          <AdminDropRequestDetailPage />
        </>
      );
    }
    container = renderWithProviders(<Harness />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;
    const select = container.querySelector(
      '[data-testid="draft-fulfillment-mode"]',
    ) as HTMLSelectElement;
    expect(select.value).toBe("link");
    act(() => setSelect(select, "code"));
    act(() => setSelect(select, "link"));
    mockUseAdminDrop.mockReturnValue({
      data: { ...loaded, fulfillmentMode: "physical" },
      isPending: false,
      isError: false,
    });
    act(() => {
      (document.querySelector('[data-testid="refetch"]') as HTMLButtonElement).click();
    });
    expect(select.value).toBe("physical");
    await act(async () => {
      (document.querySelector('[data-testid="save-draft"]') as HTMLButtonElement).click();
    });
    expect(mockPatchDrop.mock.calls[0][0]).not.toHaveProperty("fulfillmentMode");
  });

  it("releases a control when a refetch lands on the value it already shows", async () => {
    // If another editor saves the same title, the refetch ends this draft's
    // edit; a later different title must then win on the next refetch.
    const loaded = linkedDrop(null);
    mockUseAdminDrop.mockReturnValue({ data: loaded, isPending: false, isError: false });
    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <>
          <button data-testid="refetch" data-tick={tick} onClick={() => setTick((n) => n + 1)}>
            refetch
          </button>
          <AdminDropRequestDetailPage />
        </>
      );
    }
    container = renderWithProviders(<Harness />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;
    act(() => setInput(field("title"), "Summer"));
    mockUseAdminDrop.mockReturnValue({
      data: { ...loaded, title: "Summer" },
      isPending: false,
      isError: false,
    });
    act(() => {
      (document.querySelector('[data-testid="refetch"]') as HTMLButtonElement).click();
    });
    expect(field("title").value).toBe("Summer");

    mockUseAdminDrop.mockReturnValue({
      data: { ...loaded, title: "Fall" },
      isPending: false,
      isError: false,
    });
    act(() => {
      (document.querySelector('[data-testid="refetch"]') as HTMLButtonElement).click();
    });
    expect(field("title").value).toBe("Fall");
    await act(async () => {
      (document.querySelector('[data-testid="save-draft"]') as HTMLButtonElement).click();
    });
    expect(mockPatchDrop.mock.calls[0][0]).not.toHaveProperty("title");
  });

  it("sends an edited apply window even when it returns to the loaded minute", async () => {
    // The control was used, so the value is the admin's even if it matches what
    // the form showed at load. Omitting it would leave the earlier edit stored.
    const loaded = linkedDrop(null);
    mockUseAdminDrop.mockReturnValue({ data: loaded, isPending: false, isError: false });
    renderOpenTicket();
    const original = field("close-at").value;
    const next = new Date(loaded.applyCloseAt + 86400000);
    const local = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}T10:00`;
    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
      setInput(field("close-at"), local);
    });
    await act(async () => {
      saveButton().click();
    });
    expect(mockPatchDrop.mock.calls[0][0].applyCloseAt).toBe(new Date(local).getTime());
    act(() => setInput(field("close-at"), original));
    await act(async () => {
      saveButton().click();
    });
    expect(mockPatchDrop).toHaveBeenCalledTimes(2);
    expect(mockPatchDrop.mock.calls[1][0].applyCloseAt).toBe(new Date(original).getTime());
  });

  it("sends only the apply-window edge the admin changed", async () => {
    mockUseAdminDrop.mockReturnValue({
      data: linkedDrop(null),
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    const next = new Date(now + 3 * 86400000);
    const local = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}T10:00`;
    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
      setInput(field("open-at"), local);
    });
    await act(async () => {
      saveButton().click();
    });
    const body = mockPatchDrop.mock.calls[0][0];
    expect(body.applyOpenAt).toBe(new Date(local).getTime());
    expect(body).not.toHaveProperty("applyCloseAt");
  });

  it("sends the same payload on publish as on save", async () => {
    // Publish patches the shared form before it publishes; an untouched draft
    // must not gain instructions, a stale mode, or rounded apply-window times.
    mockUseAdminDrop.mockReturnValue({
      data: { ...linkedDrop(null), fulfillmentMode: "code" },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    const publish = container.querySelector(
      '[data-testid="publish-drop"]',
    ) as HTMLButtonElement;
    expect(publish.disabled).toBe(false);
    await act(async () => {
      publish.click();
    });
    expect(mockPatchDrop).toHaveBeenCalledTimes(1);
    const body = mockPatchDrop.mock.calls[0][0];
    expect(body).not.toHaveProperty("fulfillmentInstructions");
    expect(body).not.toHaveProperty("fulfillmentMode");
    expect(body).not.toHaveProperty("applyOpenAt");
    expect(body).not.toHaveProperty("applyCloseAt");
    expect(mockPublish).toHaveBeenCalledTimes(1);
  });

  it("leaves an untouched draft's mode out of the patch", async () => {
    mockUseAdminDrop.mockReturnValue({
      data: { ...linkedDrop(null), fulfillmentMode: "code" },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
    });
    await act(async () => {
      saveButton().click();
    });
    expect(mockPatchDrop.mock.calls[0][0]).not.toHaveProperty("fulfillmentMode");
  });

  it("sends the mode the admin picks on an existing draft", async () => {
    mockUseAdminDrop.mockReturnValue({
      data: linkedDrop(null),
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
      setSelect(modeSelect(), "link");
    });
    await act(async () => {
      saveButton().click();
    });
    expect(mockPatchDrop).toHaveBeenCalledWith(
      expect.objectContaining({ fulfillmentMode: "link" }),
    );
  });

  it.each([
    { error: new Error("Save failed. Try again."), message: "Save failed. Try again." },
    { error: "unstructured failure", message: "Could not save draft." },
  ])("displays a save failure and allows retry: $message", async ({ error, message }) => {
    mockCreateDrop.mockRejectedValueOnce(error);
    renderOpenTicket();
    act(() => fillRequired(container, "https://cdn.example.test/hero.png"));
    await act(async () => { saveButton().click(); });
    expect(container.textContent).toContain(message);
    expect(saveButton().disabled).toBe(false);
    await act(async () => { saveButton().click(); });
    expect(mockCreateDrop).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain(message);
  });

  it("displays shared parser errors without sending a request", async () => {
    renderOpenTicket();
    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
      setInput(field("close-at"), field("open-at").value);
    });
    await act(async () => { saveButton().click(); });
    expect(container.textContent).toContain("Apply opens must be before apply closes.");
    expect(mockCreateDrop).not.toHaveBeenCalled();
  });

  it.each([false, true])("disables fields and actions while saving (edit=%s)", (edit) => {
    if (edit) {
      mockUseAdminDrop.mockReturnValue({
        data: linkedDrop(null), isPending: false, isError: false,
      });
    }
    const view = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1", path: "/admin/requests/:requestId",
    });
    container = view.container;
    act(() => fillRequired(container, "https://cdn.example.test/hero.png"));
    expect(saveButton().disabled).toBe(false);
    mockPending = true;
    view.rerender(<AdminDropRequestDetailPage />);
    expect(saveButton().textContent).toBe("Saving…");
    const controls = container.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLTextAreaElement>(
      "input, textarea, button",
    );
    controls.forEach((control) => expect(control.disabled).toBe(true));
    act(() => saveButton().click());
    expect(mockCreateDrop).not.toHaveBeenCalled();
    expect(mockPatchDrop).not.toHaveBeenCalled();
    mockPending = false;
    view.rerender(<AdminDropRequestDetailPage />);
    expect(saveButton().textContent).toBe("Save draft");
    expect(saveButton().disabled).toBe(false);
    expect(field("title").value).toBe("Spring Drop");
  });

  function renderOpenTicket() {
    container = renderWithProviders(<AdminDropRequestDetailPage />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;
  }

  it("starts a fresh form when the route moves to another ticket", () => {
    mockUseAdminDropRequest.mockImplementation((id: unknown) => ({
      data: { ...openTicket, id: id === "req-2" ? "req-2" : "req-1" },
      isPending: false,
      isError: false,
    }));
    const Harness = () => (
      <>
        <Link to="/admin/requests/req-2" data-testid="switch-ticket">
          next
        </Link>
        <AdminDropRequestDetailPage />
      </>
    );
    container = renderWithProviders(<Harness />, {
      route: "/admin/requests/req-1",
      path: "/admin/requests/:requestId",
    }).container;
    const title = container.querySelector('[data-testid="draft-title"]') as HTMLInputElement;
    act(() => setInput(title, "Typed for ticket one"));
    expect(title.value).toBe("Typed for ticket one");
    act(() => {
      (container.querySelector('[data-testid="switch-ticket"]') as HTMLAnchorElement).click();
    });
    expect(
      (container.querySelector('[data-testid="draft-title"]') as HTMLInputElement).value,
    ).toBe("");
  });

  it("prefills the draft from the request and does not save", () => {
    mockUseAdminDropRequest.mockReturnValue({
      data: {
        ...openTicket,
        title: "Fall Cold Brew",
        product: "Cans",
        location: "Bay Area",
        campaignHashtag: "FallBrew",
        orgCount: 8,
        unitsPerOrg: 24,
      },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();

    const prefill = container.querySelector(
      '[data-testid="prefill-from-request"]',
    ) as HTMLButtonElement;
    expect(prefill).toBeTruthy();
    act(() => {
      prefill.click();
    });

    const value = (testId: string) =>
      (container.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement | HTMLTextAreaElement)
        .value;
    expect(value("draft-title")).toBe("Fall Cold Brew");
    expect(value("draft-description")).toBe("");
    expect(value("draft-location")).toBe("Bay Area");
    expect(value("draft-hashtag")).toBe("FallBrew");
    expect(value("draft-capacity")).toBe("8");
    expect(value("draft-units")).toBe("192");
    expect(mockCreateDrop).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Nothing is saved until you save the draft");
  });

  it("leaves capacity and units alone when the request has no scale", () => {
    renderOpenTicket();
    const prefill = container.querySelector(
      '[data-testid="prefill-from-request"]',
    ) as HTMLButtonElement;
    act(() => {
      prefill.click();
    });
    const capacity = container.querySelector(
      '[data-testid="draft-capacity"]',
    ) as HTMLInputElement;
    const units = container.querySelector(
      '[data-testid="draft-units"]',
    ) as HTMLInputElement;
    expect(capacity.value).toBe("10");
    expect(units.value).toBe("");
    expect(
      (container.querySelector('[data-testid="draft-description"]') as HTMLTextAreaElement)
        .value,
    ).toBe("");
    expect(mockCreateDrop).not.toHaveBeenCalled();
  });

  function setSelect(el: HTMLSelectElement, value: string) {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set?.call(
      el,
      value,
    );
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  const modeSelect = () =>
    container.querySelector(
      '[data-testid="draft-fulfillment-mode"]',
    ) as HTMLSelectElement;

  it.each([
    ["physical", "physical", "Physical product"],
    ["code", "code", "Discount code"],
    ["link", "link", "Referral link"],
    ["instructions", "instructions", "Instructions"],
    ["unsure", "physical", "The brand was not sure yet, so this starts as physical product."],
    [null, "physical", "Not set"],
  ] as const)("prefills fulfillment %s as %s", (intent, mode, visible) => {
    mockUseAdminDropRequest.mockReturnValue({
      data: { ...openTicket, fulfillmentIntent: intent, product: "Cans" },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    expect(modeSelect().value).toBe(mode);
    expect(container.textContent).toContain(visible);
    expect(container.textContent).toContain("How it will reach orgs");
  });

  it("shows the intent on the ticket", () => {
    mockUseAdminDropRequest.mockReturnValue({
      data: { ...openTicket, fulfillmentIntent: "code" },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    expect(container.textContent).toContain("How it will reach orgs");
    expect(container.textContent).toContain("Discount code");
  });

  it("keeps a fulfillment mode the admin already changed", () => {
    mockUseAdminDropRequest.mockReturnValue({
      data: {
        ...openTicket,
        title: "Fall Cold Brew",
        fulfillmentIntent: "link",
      },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    expect(modeSelect().value).toBe("link");
    act(() => {
      setSelect(modeSelect(), "instructions");
    });
    const prefill = container.querySelector(
      '[data-testid="prefill-from-request"]',
    ) as HTMLButtonElement;
    act(() => {
      prefill.click();
    });
    expect(modeSelect().value).toBe("instructions");
    expect(
      (container.querySelector('[data-testid="draft-title"]') as HTMLInputElement).value,
    ).toBe("Fall Cold Brew");
    expect(container.textContent).toContain("Your fulfillment choice was kept.");
  });

  it("keeps the saved drop's fulfillment mode when prefilling", () => {
    // The ticket said link, but this draft was already saved as code.
    mockUseAdminDropRequest.mockReturnValue({
      data: { ...openTicket, title: "Fall Cold Brew", fulfillmentIntent: "link" },
      isPending: false,
      isError: false,
    });
    mockUseAdminDrop.mockReturnValue({
      data: { ...linkedDrop(null), fulfillmentMode: "code" },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    expect(modeSelect().value).toBe("code");
    const prefill = container.querySelector(
      '[data-testid="prefill-from-request"]',
    ) as HTMLButtonElement;
    act(() => {
      prefill.click();
    });
    expect(modeSelect().value).toBe("code");
    expect(
      (container.querySelector('[data-testid="draft-title"]') as HTMLInputElement).value,
    ).toBe("Fall Cold Brew");
    expect(container.textContent).toContain("The mode saved on the draft was kept.");
  });

  it("does not clear instructions this page never edits", async () => {
    // The brand (or the drop config tab) owns this text. Saving a draft from
    // the request page must leave it alone rather than write a blank.
    const saved = {
      ...linkedDrop(null),
      fulfillmentInstructions: "Use your unique code at checkout.",
    };
    mockUseAdminDropRequest.mockReturnValue({
      data: {
        ...openTicket,
        status: "converted",
        convertedDropId: saved.id,
      },
      isPending: false,
      isError: false,
    });
    mockUseAdminDrop.mockReturnValue({ data: saved, isPending: false, isError: false });
    renderOpenTicket();
    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
    });
    await act(async () => {
      saveButton().click();
    });
    expect(mockPatchDrop).toHaveBeenCalledTimes(1);
    expect(mockPatchDrop.mock.calls[0][0]).not.toHaveProperty(
      "fulfillmentInstructions",
    );
  });

  it("tells the admin when a legacy ticket has no fulfillment answer", () => {
    renderOpenTicket();
    expect(container.textContent).toContain("did not say how this reaches orgs");
  });

  it("drops the not-sure note once the admin picks a real mode", () => {
    mockUseAdminDropRequest.mockReturnValue({
      data: { ...openTicket, fulfillmentIntent: "unsure" },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    expect(container.textContent).toContain("The brand was not sure yet");
    act(() => {
      setSelect(modeSelect(), "link");
    });
    expect(container.textContent).not.toContain("The brand was not sure yet");
  });

  it("sends the prefilled mode when creating the drop", async () => {
    mockUseAdminDropRequest.mockReturnValue({
      data: { ...openTicket, fulfillmentIntent: "code" },
      isPending: false,
      isError: false,
    });
    renderOpenTicket();
    act(() => {
      fillRequired(container, "https://cdn.example.test/hero.png");
    });
    await act(async () => {
      saveButton().click();
    });
    expect(mockCreateDrop).toHaveBeenCalledWith(
      expect.objectContaining({ fulfillmentMode: "code", dropRequestId: "req-1" }),
    );
  });
});
