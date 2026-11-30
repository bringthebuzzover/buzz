import { act } from "react";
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
  useTikTokBindStart: () => ({ mutateAsync: jest.fn(), isPending: false }),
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
  beforeEach(() => {
    mockUpdate.mutateAsync.mockReset().mockResolvedValue(mockProfile);
    mockUseOrgProfile.mockImplementation(() => ({
      data: mockProfile,
      isLoading: false,
      error: null,
    }));
    mockProfile.tiktokConnectionStatus = "unlinked";
    mockProfile.tiktokHandle = "club";
    delete mockAuthUser.impersonatedBy;
  });

  it("includes tiktokHandle in PATCH when not linked", async () => {
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    const field = container.querySelector(
      '[data-testid="org-tiktok-draft-handle"]',
    ) as HTMLInputElement;
    act(() => setInputValue(field, "@newclub"));
    await act(async () => {
      container.querySelector("#org-profile-form")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
    });
    expect(mockUpdate.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ tiktokHandle: "@newclub" }),
    );
  });

  it("omits tiktokHandle from PATCH when linked even if the draft field is stale", async () => {
    mockProfile.tiktokConnectionStatus = "connected";
    mockProfile.tiktokHandle = "provider_user";
    mockProfile.tiktokProfile = {
      handle: "provider_user",
      displayName: "Provider",
      avatarUrl: null,
      bioDescription: null,
      profileUrl: null,
      isVerified: false,
      followerCount: null,
      followingCount: null,
      likesCount: null,
      videoCount: null,
      syncedAt: Date.now(),
    };
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    const handle = container.querySelector(
      '[data-testid="org-tiktok-linked-handle"]',
    ) as HTMLAnchorElement;
    expect(handle?.textContent).toBe("@provider_user");
    expect(handle.href).toBe("https://www.tiktok.com/@provider_user");
    const nameInput = container.querySelector(
      "#org-profile-org-name",
    ) as HTMLInputElement;
    act(() => setInputValue(nameInput, "Renamed Org"));
    await act(async () => {
      container.querySelector("#org-profile-form")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
    });
    const payload = mockUpdate.mutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toEqual({ orgName: "Renamed Org" });
    expect(payload).not.toHaveProperty("tiktokHandle");
  });

  it("suppresses TikTok actions while viewing as", () => {
    mockProfile.tiktokConnectionStatus = "unlinked";
    mockAuthUser.impersonatedBy = "admin-1";
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    expect(container.querySelector('[data-testid="org-tiktok-connect"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-view-as"]')).toBeTruthy();
  });

  it("keeps manual TikTok draft editable while viewing as", () => {
    mockProfile.tiktokConnectionStatus = "unlinked";
    mockAuthUser.impersonatedBy = "admin-1";
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    const field = container.querySelector(
      '[data-testid="org-tiktok-draft-handle"]',
    ) as HTMLInputElement;
    expect(field.disabled).toBe(false);
  });

  it("restores manual TikTok draft after unlink instead of the linked provider handle", () => {
    const unlinkedProfile = {
      ...mockProfile,
      tiktokConnectionStatus: "unlinked" as TiktokConnectionStatus,
      tiktokHandle: "manual_club",
    };
    const connectedProfile = {
      ...mockProfile,
      tiktokConnectionStatus: "connected" as TiktokConnectionStatus,
      tiktokHandle: "provider_user",
      tiktokProfile: {
        handle: "provider_user",
        displayName: "Provider",
        avatarUrl: null,
        bioDescription: null,
        profileUrl: null,
        isVerified: false,
        followerCount: null,
        followingCount: null,
        likesCount: null,
        videoCount: null,
        syncedAt: Date.now(),
      },
    };
    mockUseOrgProfile.mockReturnValue({
      data: unlinkedProfile,
      isLoading: false,
      error: null,
    });
    const { container, rerender } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    mockUseOrgProfile.mockReturnValue({
      data: connectedProfile,
      isLoading: false,
      error: null,
    });
    rerender(<OrgPortalProfilePage />);
    mockUseOrgProfile.mockReturnValue({
      data: unlinkedProfile,
      isLoading: false,
      error: null,
    });
    rerender(<OrgPortalProfilePage />);
    const field = container.querySelector(
      '[data-testid="org-tiktok-draft-handle"]',
    ) as HTMLInputElement;
    expect(field.value).toBe("manual_club");
  });

  it("places TikTok identity card beside Instagram and ties handle input to the profile form", () => {
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    const tiktokCard = container.querySelector('[data-testid="org-tiktok-section"]');
    expect(tiktokCard).toBeTruthy();
    const field = container.querySelector(
      '[data-testid="org-tiktok-draft-handle"]',
    ) as HTMLInputElement;
    expect(field.getAttribute("form")).toBe("org-profile-form");
    expect(container.querySelector("#org-profile-form")).toBeTruthy();
    expect(
      container.querySelector('[data-testid="org-tiktok-section"] h2')?.textContent,
    ).toBe("TikTok identity");
  });

  it("shows Connect only when status is unlinked", () => {
    mockProfile.tiktokConnectionStatus = "disabled";
    const { container } = renderWithProviders(<OrgPortalProfilePage />, {
      route: "/org/profile",
      path: "/org/profile",
    });
    expect(container.querySelector('[data-testid="org-tiktok-connect"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-draft-handle"]')).toBeTruthy();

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