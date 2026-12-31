import { act } from "react";
import { ApiError } from "../../api/errors";
import { flushPromises, renderWithProviders } from "../../testUtils";
import OrgTikTokConnectionSection from "./OrgTikTokConnectionSection";

const mockDisconnect = { mutateAsync: jest.fn(), isPending: false };
const mockUpdateProfile = { mutateAsync: jest.fn(), isPending: false };
const mockAuthUser: { impersonatedBy: string | null } = { impersonatedBy: null };
const mockTikTokFlag = { enabled: true, isLoading: false };

jest.mock("../../api/hooks/useFeatureFlags", () => ({
  useFeatureFlag: () => mockTikTokFlag,
}));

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
    mockTikTokFlag.enabled = true;
    mockTikTokFlag.isLoading = false;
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

  it.each([true, false])("shows the disabled manual handle without verified or connect controls (flag %s)", (enabled) => {
    mockTikTokFlag.enabled = enabled;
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

  it.each([true, false])("shows placeholder and Add handle when disabled with no handle (flag %s)", (enabled) => {
    mockTikTokFlag.enabled = enabled;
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

  it.each<[boolean, string, string | null]>([
    [true, "  @next_club  ", "next_club"],
    [true, "   ", null],
    [false, "  @next_club  ", "next_club"],
    [false, "   ", null],
  ])("edits and saves disabled manual handle (flag %s, draft %p)", async (enabled, draft, expected) => {
    mockTikTokFlag.enabled = enabled;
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

  it.each([true, false])("cancels manual handle editing without saving (flag %s)", (enabled) => {
    mockTikTokFlag.enabled = enabled;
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

  it.each([true, false])("surfaces manual save error and stays in edit mode (flag %s)", async (enabled) => {
    mockTikTokFlag.enabled = enabled;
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

  it.each([true, false])("hides actions while viewing as (flag %s)", (enabled) => {
    mockTikTokFlag.enabled = enabled;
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

  it.each(["unlinked", "connected", "reconnect_required"] as const)(
    "keeps the card slot with no handle and no actions when flag is false (%s)",
    (status) => {
      mockTikTokFlag.enabled = false;
      const { container } = renderWithProviders(
        <OrgTikTokConnectionSection
          status={status}
          effectiveHandle="manual_club"
          onConnect={() => {}}
        />,
      );
      expect(container.querySelector('[data-testid="org-tiktok-section"]')).toBeTruthy();
      expect(container.textContent).toContain("TikTok identity");
      expect(container.textContent).toContain("Not available.");
      expect(container.textContent).not.toContain("manual_club");
      expect(container.querySelector('[data-testid="org-tiktok-linked-handle"]')).toBeNull();
      expect(container.querySelector('[data-testid="org-tiktok-manual-handle"]')).toBeNull();
      expect(container.querySelector('[data-testid="org-tiktok-connect"]')).toBeNull();
      expect(container.querySelector('[data-testid="org-tiktok-reconnect"]')).toBeNull();
      expect(container.querySelector('[data-testid="org-tiktok-disconnect"]')).toBeNull();
      expect(container.querySelector('[data-testid="org-tiktok-edit-handle"]')).toBeNull();
      expect(container.querySelector('[data-testid="org-tiktok-manual-form"]')).toBeNull();
      expect(container.querySelector("button")).toBeNull();
    },
  );
});
