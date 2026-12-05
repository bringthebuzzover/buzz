import { act } from "react";
import { ApiError } from "../../api/errors";
import { flushPromises, renderWithProviders } from "../../testUtils";
import OrgTikTokConnectionSection from "./OrgTikTokConnectionSection";

const mockDisconnect = { mutateAsync: jest.fn(), isPending: false };
const mockUpdateProfile = { mutateAsync: jest.fn(), isPending: false };
const mockAuthUser: { impersonatedBy: string | null } = { impersonatedBy: null };

jest.mock("../../api/hooks/useTikTokHooks", () => ({
  useTikTokDisconnect: () => mockDisconnect,
}));

jest.mock("../../api/hooks/useOrgHooks", () => ({
  useUpdateOrgProfile: () => mockUpdateProfile,
}));

jest.mock("../../contexts/AuthContext", () => {
  const actual = jest.requireActual("../../contexts/AuthContext");
  return {
    ...actual,
    useAuth: () => ({ user: mockAuthUser, status: "authenticated" }),
  };
});

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("OrgTikTokConnectionSection", () => {
  beforeEach(() => {
    mockDisconnect.mutateAsync.mockReset();
    mockDisconnect.isPending = false;
    mockUpdateProfile.mutateAsync.mockReset().mockResolvedValue({});
    mockUpdateProfile.isPending = false;
    mockAuthUser.impersonatedBy = null;
  });

  it("keeps its slot but offers nothing when the feature flag is off", () => {
    const onConnect = jest.fn();
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="berkeleyrowing"
        onConnect={onConnect}
        featureEnabled={false}
      />,
    );
    // The card is still in the row, so nothing reflows when the flag flips.
    expect(container.querySelector('[data-testid="org-tiktok-section"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-unavailable"]')).toBeTruthy();
    // No handle and no action: nothing is promised that cannot work.
    expect(container.textContent).not.toContain("@berkeleyrowing");
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("offers connect when unlinked and does not render an input", () => {
    const onConnect = jest.fn();
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection status="unlinked" effectiveHandle={null} onConnect={onConnect} />,
    );
    expect(container.querySelector("input")).toBeNull();
    expect(container.textContent).toContain("Not connected");
    const connect = container.querySelector(
      '[data-testid="org-tiktok-connect"]',
    ) as HTMLButtonElement;
    expect(connect).toBeTruthy();
    connect.click();
    expect(onConnect).toHaveBeenCalled();
  });

  it("keeps a typed manual handle visible and editable while OAuth is unlinked", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="unlinked"
        effectiveHandle="samplecampusorg"
        onConnect={() => {}}
      />,
    );
    // The org's own typed handle must not be replaced by "Not connected".
    expect(container.textContent).not.toContain("Not connected");
    expect(
      container.querySelector('[data-testid="org-tiktok-manual-handle"]')?.textContent,
    ).toBe("@samplecampusorg");
    // Both paths stay available: connect via OAuth, or edit the handle inline.
    expect(container.querySelector('[data-testid="org-tiktok-connect"]')).toBeTruthy();
    const edit = container.querySelector(
      '[data-testid="org-tiktok-edit-handle"]',
    ) as HTMLButtonElement;
    expect(edit).toBeTruthy();
    act(() => edit.click());
    const input = container.querySelector(
      '[data-testid="org-tiktok-manual-handle-input"]',
    ) as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe("samplecampusorg");
  });

  it("shows only the handle and disconnect when linked", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="samplecampusorg"
        onConnect={() => {}}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-linked-handle"]')?.textContent).toBe(
      "@samplecampusorg",
    );
    expect(container.querySelector('[data-testid="org-tiktok-disconnect"]')).toBeTruthy();
    // The card is identity only: no counts, avatar, bio, or refresh.
    expect(container.querySelector('[data-testid="org-tiktok-stats"]')).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).not.toContain("Followers");
    expect(container.querySelector('[data-testid="org-tiktok-refresh"]')).toBeNull();
  });

  it("links the handle to the TikTok profile", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        onConnect={() => {}}
      />,
    );
    const link = container.querySelector(
      '[data-testid="org-tiktok-linked-handle"]',
    ) as HTMLAnchorElement;
    expect(link.href).toBe("https://www.tiktok.com/@provider");
  });

  it("offers reconnect instead of disconnect when authorization expired", () => {
    const onConnect = jest.fn();
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="reconnect_required"
        effectiveHandle="provider"
        onConnect={onConnect}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-reconnect"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-reconnect-notice"]')).toBeTruthy();
  });

  it("disconnects and surfaces the in-app finish step when revoke fails", async () => {
    mockDisconnect.mutateAsync.mockResolvedValue({ revoked: false });
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        onConnect={() => {}}
      />,
    );
    const button = container.querySelector(
      '[data-testid="org-tiktok-disconnect"]',
    ) as HTMLButtonElement;
    await act(async () => {
      button.click();
      await flushPromises();
    });
    expect(mockDisconnect.mutateAsync).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="org-tiktok-finish-in-app"]')).toBeTruthy();
  });

  it("shows the manual handle when OAuth is disabled without verified or connect controls", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="disabled"
        effectiveHandle="manual_club"
        onConnect={() => {}}
      />,
    );
    const handle = container.querySelector(
      '[data-testid="org-tiktok-manual-handle"]',
    ) as HTMLAnchorElement;
    expect(handle).toBeTruthy();
    expect(handle.textContent).toBe("@manual_club");
    expect(handle.href).toBe("https://www.tiktok.com/@manual_club");
    expect(container.querySelector('[data-testid="org-tiktok-verified"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-connect"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-edit-handle"]')?.textContent).toContain(
      "Edit handle",
    );
  });

  it("shows placeholder and Add handle when OAuth is disabled and no handle is set", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="disabled"
        effectiveHandle={null}
        onConnect={() => {}}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-manual-handle"]')?.textContent).toBe(
      "—",
    );
    expect(container.querySelector('[data-testid="org-tiktok-edit-handle"]')?.textContent).toContain(
      "Add handle",
    );
  });

  it.each([
    ["  @next_club  ", "next_club"],
    ["   ", null],
  ])("edits and saves manual handle %p when OAuth is disabled", async (draft, expected) => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="disabled"
        effectiveHandle="old_club"
        onConnect={() => {}}
      />,
    );
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="org-tiktok-edit-handle"]')!.click();
    });
    const input = container.querySelector(
      '[data-testid="org-tiktok-manual-handle-input"]',
    ) as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe("old_club");

    act(() => {
      setInputValue(input, draft);
    });
    const form = container.querySelector(
      '[data-testid="org-tiktok-manual-form"]',
    ) as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flushPromises();
    });

    expect(mockUpdateProfile.mutateAsync).toHaveBeenCalledWith({ tiktokHandle: expected });
    expect(container.querySelector('[data-testid="org-tiktok-manual-form"]')).toBeNull();
  });

  it("cancels manual handle editing without saving", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="disabled"
        effectiveHandle="old_club"
        onConnect={() => {}}
      />,
    );
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="org-tiktok-edit-handle"]')!.click();
    });
    const input = container.querySelector(
      '[data-testid="org-tiktok-manual-handle-input"]',
    ) as HTMLInputElement;
    act(() => {
      setInputValue(input, "unsaved_club");
      container
        .querySelector<HTMLButtonElement>('[data-testid="org-tiktok-cancel-handle"]')!
        .click();
    });

    expect(mockUpdateProfile.mutateAsync).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="org-tiktok-manual-form"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-manual-handle"]')?.textContent).toBe(
      "@old_club",
    );
  });

  it("surfaces save error and stays in edit mode when manual handle update fails", async () => {
    mockUpdateProfile.mutateAsync.mockRejectedValue(
      new ApiError("VALIDATION_ERROR", "Handle is invalid.", 422),
    );
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="disabled"
        effectiveHandle="old_club"
        onConnect={() => {}}
      />,
    );
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="org-tiktok-edit-handle"]')!.click();
    });
    const input = container.querySelector(
      '[data-testid="org-tiktok-manual-handle-input"]',
    ) as HTMLInputElement;
    act(() => {
      setInputValue(input, "bad_club");
    });
    const form = container.querySelector(
      '[data-testid="org-tiktok-manual-form"]',
    ) as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flushPromises();
    });

    expect(container.textContent).toContain("Handle is invalid.");
    expect(container.querySelector('[data-testid="org-tiktok-manual-form"]')).toBeTruthy();
  });

  it("hides actions while viewing as", () => {
    mockAuthUser.impersonatedBy = "admin-id";
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="disabled"
        effectiveHandle="manual_club"
        onConnect={() => {}}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-section"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-view-as"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-connect"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-edit-handle"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-manual-handle"]')?.textContent).toBe(
      "@manual_club",
    );
  });
});
