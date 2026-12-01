import { act } from "react";
import { ApiError } from "../../api/errors";
import type { components } from "../../api/generated/schema";
import { renderWithProviders } from "../../testUtils";
import type { TiktokConnectionStatus } from "../../types/orgTikTok";
import OrgPortalProfilePage from "./OrgPortalProfilePage";

type MockOrgProfile = components["schemas"]["OrgProfileResponse"];

const mockProfile: MockOrgProfile = {
  orgName: "Test Org",
  university: "Test U",
  tiktokHandle: "typed_handle",
  tiktokConnectionStatus: "disabled" as TiktokConnectionStatus,
  tiktokProfile: null,
  memberCount: 10,
  category: "social",
  contactName: "Officer",
  eduEmail: "org@test.edu",
  pendingEduEmail: null,
  instagramHandle: "igorg",
  followerCount: 100,
  shippingLine1: "1 Main",
  shippingCity: "Town",
  shippingState: "NY",
  shippingPostalCode: "10001",
  deliveryAddress: "1 Main, Town, NY 10001",
  approvedAt: 1,
  createdAt: 1,
  id: "org-1",
  shippingAddressVersion: 1,
  city: null,
  state: null,
};

const mockUpdate = { mutateAsync: jest.fn(), isPending: false };
const mockBindStart = { mutateAsync: jest.fn(), isPending: false };
const mockAuthUser: { impersonatedBy?: string } = {};
const mockUseOrgProfile = jest.fn(() => ({
  data: mockProfile,
  isLoading: false,
  error: null,
}));

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({
    status: "authenticated",
    user: mockAuthUser.impersonatedBy
      ? { impersonatedBy: mockAuthUser.impersonatedBy }
      : { id: "org-1" },
  }),
}));

jest.mock("../../api/hooks/useOrgHooks", () => ({
  useOrgProfile: () => mockUseOrgProfile(),
  useUpdateOrgProfile: () => mockUpdate,
  useOrgIgChangeRequestState: () => ({ data: { pending: null }, isPending: false }),
  useSubmitIgChangeRequest: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

jest.mock("../../components/org/EduEmailRotatePanel", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("../../components/org/IgChangeRequestPanel", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("../../components/org/IgPreviousAccountBanner", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("../../components/org/OrgShippingAddressPanel", () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock("../../api/hooks/useTikTokHooks", () => ({
  useTikTokBindStart: () => mockBindStart,
  useTikTokDisconnect: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useTikTokRefreshProfile: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("OrgPortalProfilePage TikTok", () => {
  const originalLocation = window.location;

  beforeAll(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { href: "" },
    });
  });

  afterAll(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  beforeEach(() => {
    window.location.href = "";
    mockBindStart.mutateAsync.mockReset().mockResolvedValue({
      authorizeUrl: "https://www.tiktok.com/authorize",
    });
    mockUpdate.mutateAsync.mockReset().mockResolvedValue(mockProfile);
    mockUseOrgProfile.mockImplementation(() => ({
      data: mockProfile,
      isLoading: false,
      error: null,
    }));
    mockProfile.tiktokConnectionStatus = "unlinked";
    mockProfile.tiktokHandle = "club";
    mockProfile.tiktokProfile = null;
    delete mockAuthUser.impersonatedBy;
  });

  it("shows the identity card without an inline handle input", () => {
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    expect(container.querySelector('[data-testid="org-tiktok-section"]')).toBeTruthy();
    // The handle is collected in the connect modal, not on the page.
    expect(container.querySelector('[data-testid="org-tiktok-draft-handle"]')).toBeNull();
    expect(container.querySelector("#org-profile-form")).toBeTruthy();
  });

  it("opens the connect modal from the card", async () => {
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    const connect = container.querySelector(
      '[data-testid="org-tiktok-connect"]',
    ) as HTMLButtonElement;
    expect(connect).toBeTruthy();
    await act(async () => {
      connect.click();
      await Promise.resolve();
    });
    expect(document.querySelector('[data-testid="tiktok-connect-handle"]')).toBeTruthy();
  });

  it("opens reconnect without a handle field and starts OAuth without a profile save", async () => {
    mockProfile.tiktokConnectionStatus = "reconnect_required";
    renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
    });
    act(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="org-tiktok-reconnect"]')!.click();
    });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("input")).toBeNull();
    expect(dialog.textContent).toContain("Reconnect your TikTok account to resume syncing videos.");
    await act(async () => {
      dialog.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-continue"]')!.click();
    });
    expect(mockUpdate.mutateAsync).not.toHaveBeenCalled();
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("https://www.tiktok.com/authorize");
  });

  it("opens the modal on the success card when the callback returns", async () => {
    mockProfile.tiktokConnectionStatus = "connected";
    mockProfile.tiktokHandle = "provider_user";
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile?tiktok=connected",
      path: "/org/profile",
    });
    await act(async () => {
      await Promise.resolve();
    });
    const success = document.querySelector('[data-testid="tiktok-connect-success"]');
    expect(success).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-linked-handle"]')?.textContent).toBe(
      "@provider_user",
    );
  });

  it.each([
    ["  next_handle  ", "next_handle"],
    ["   ", null],
  ])("persists draft %p before starting OAuth", async (draft, expected) => {
    let finishSave!: () => void;
    mockUpdate.mutateAsync.mockReturnValue(new Promise<void>((resolve) => {
      finishSave = resolve;
    }));
    renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile?tiktokError=Try again",
    });
    const input = document.querySelector('[data-testid="tiktok-connect-handle"]') as HTMLInputElement;
    act(() => setInputValue(input, draft));
    await act(async () => {
      (document.querySelector('[data-testid="tiktok-connect-continue"]') as HTMLButtonElement).click();
    });

    expect(mockUpdate.mutateAsync).toHaveBeenCalledTimes(1);
    expect(mockUpdate.mutateAsync).toHaveBeenCalledWith({ tiktokHandle: expected });
    expect(mockBindStart.mutateAsync).not.toHaveBeenCalled();
    expect(window.location.href).toBe("");

    await act(async () => finishSave());
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("https://www.tiktok.com/authorize");
  });

  it("starts OAuth without saving an unchanged draft", async () => {
    renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile?tiktokError=Try again",
    });
    await act(async () => {
      (document.querySelector('[data-testid="tiktok-connect-continue"]') as HTMLButtonElement).click();
    });
    expect(mockUpdate.mutateAsync).not.toHaveBeenCalled();
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("https://www.tiktok.com/authorize");
  });

  it("shows a failed draft save without starting OAuth or redirecting", async () => {
    mockUpdate.mutateAsync.mockRejectedValue(new ApiError("UNAVAILABLE", "Save failed.", 503));
    renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile?tiktokError=Try again",
    });
    const input = document.querySelector('[data-testid="tiktok-connect-handle"]') as HTMLInputElement;
    act(() => setInputValue(input, "next_handle"));
    await act(async () => {
      (document.querySelector('[data-testid="tiktok-connect-continue"]') as HTMLButtonElement).click();
    });
    expect(mockUpdate.mutateAsync).toHaveBeenCalledWith({ tiktokHandle: "next_handle" });
    expect(document.querySelector('[data-testid="tiktok-connect-error"]')?.textContent).toContain("Save failed.");
    expect(input.value).toBe("next_handle");
    expect(mockBindStart.mutateAsync).not.toHaveBeenCalled();
    expect(window.location.href).toBe("");
  });

  it("omits tiktokHandle from PATCH when linked", async () => {
    mockProfile.tiktokConnectionStatus = "connected";
    mockProfile.tiktokHandle = "provider_user";
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    const handle = container.querySelector(
      '[data-testid="org-tiktok-linked-handle"]',
    ) as HTMLAnchorElement;
    expect(handle?.textContent).toBe("@provider_user");
    const nameInput = container.querySelector("#org-profile-org-name") as HTMLInputElement;
    act(() => setInputValue(nameInput, "Renamed Org"));
    await act(async () => {
      container.querySelector("#org-profile-form")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
    });
    const payload = mockUpdate.mutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty("tiktokHandle");
  });

  it("suppresses TikTok connect while viewing as", () => {
    mockAuthUser.impersonatedBy = "admin-1";
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    expect(container.querySelector('[data-testid="org-tiktok-connect"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-view-as"]')).toBeTruthy();
  });

  it("shows Connect only when status is unlinked", () => {
    mockProfile.tiktokConnectionStatus = "disabled";
    const disabledRender = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    expect(
      disabledRender.container.querySelector('[data-testid="org-tiktok-connect"]'),
    ).toBeNull();

    mockProfile.tiktokConnectionStatus = "unlinked";
    const linkedRender = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    expect(
      linkedRender.container.querySelector('[data-testid="org-tiktok-connect"]'),
    ).toBeTruthy();
  });
});
