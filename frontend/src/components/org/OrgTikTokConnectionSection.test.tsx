import { act } from "react";
import { ApiError } from "../../api/errors";
import { flushPromises, renderWithProviders } from "../../testUtils";
import OrgTikTokConnectionSection from "./OrgTikTokConnectionSection";
import type { components } from "../../api/generated/schema";

const mockBind = { mutateAsync: jest.fn(), isPending: false };
const mockDisconnect = { mutateAsync: jest.fn(), isPending: false };
const mockRefresh = { mutateAsync: jest.fn(), isPending: false };

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "org-1" } }),
}));

jest.mock("../../api/hooks/useTikTokHooks", () => ({
  useTikTokBindStart: () => mockBind,
  useTikTokDisconnect: () => mockDisconnect,
  useTikTokRefreshProfile: () => mockRefresh,
}));

const linkedProfile: components["schemas"]["OrgTiktokProfileResponse"] = {
  displayName: "Campus Club",
  handle: "provider",
  avatarUrl: "https://p16-sign.tiktokcdn-us.com/avatar.jpeg",
  bioDescription: "We bring the buzz.",
  profileUrl: "https://www.tiktok.com/@provider",
  isVerified: true,
  followerCount: 4200,
  followingCount: 120,
  likesCount: 12800,
  videoCount: 37,
  syncedAt: Date.now(),
};

describe("OrgTikTokConnectionSection", () => {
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
    mockBind.mutateAsync.mockReset();
    mockDisconnect.mutateAsync.mockReset();
    mockRefresh.mutateAsync.mockReset();
    mockBind.isPending = false;
    mockDisconnect.isPending = false;
    mockRefresh.isPending = false;
  });

  it("starts OAuth bind from unlinked", async () => {
    mockBind.mutateAsync.mockResolvedValue({ authorizeUrl: "https://tiktok.test/oauth" });
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="unlinked"
        effectiveHandle="club"
        tiktokProfile={null}
        draftHandle="club"
        onDraftHandleChange={() => {}}
      />,
    );
    await act(async () => {
      (
        container.querySelector('[data-testid="org-tiktok-connect"]') as HTMLButtonElement
      ).click();
      await Promise.resolve();
    });
    expect(window.location.href).toBe("https://tiktok.test/oauth");
  });

  it("shows finish-in-TikTok notice when disconnect is only local", async () => {
    mockDisconnect.mutateAsync.mockResolvedValue({ revoked: false });
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    await act(async () => {
      (
        container.querySelector('[data-testid="org-tiktok-disconnect"]') as HTMLButtonElement
      ).click();
    });
    await flushPromises();
    expect(
      container.querySelector('[data-testid="org-tiktok-finish-in-app"]'),
    ).toBeTruthy();
  });

  it("locks reconnect and disconnect while either action is pending", () => {
    mockBind.isPending = true;
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="reconnect_required"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    expect(
      (container.querySelector('[data-testid="org-tiktok-reconnect"]') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (container.querySelector('[data-testid="org-tiktok-disconnect"]') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    mockBind.isPending = false;
  });

  it("links connected handles to TikTok", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    const link = container.querySelector(
      '[data-testid="org-tiktok-linked-handle"]',
    ) as HTMLAnchorElement;
    expect(link.tagName).toBe("A");
    expect(link.href).toBe("https://www.tiktok.com/@provider");
    expect(link.textContent).toBe("@provider");
  });

  it("shows verified badge and compact stats when linked", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-verified"]')).toBeTruthy();
    expect(container.textContent).toContain("4.2K");
    expect(container.textContent).toContain("12.8K");
    // The card is a compact identity summary: no avatar, name, or bio.
    expect(container.querySelector('[data-testid="org-tiktok-avatar"]')).toBeNull();
    expect(container.textContent).not.toContain("We bring the buzz.");
  });

  it("omits avatar, display name, and bio for a compact card", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-avatar"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-display-name"]')).toBeNull();
    expect(container.querySelector('[data-testid="org-tiktok-bio"]')).toBeNull();
    // Handle, followers, likes, and disconnect are the only contents kept.
    expect(container.querySelector('[data-testid="org-tiktok-linked-handle"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-stats"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-disconnect"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-refresh"]')).toBeNull();
  });

  it("shows reconnect notice while still rendering linked snapshot", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="reconnect_required"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-reconnect-notice"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="org-tiktok-linked-profile"]')).toBeTruthy();
  });

  it("omits verified badge when not verified", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        tiktokProfile={{ ...linkedProfile, isVerified: false }}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-verified"]')).toBeNull();
  });

  it("does not offer a refresh action", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    expect(container.querySelector('[data-testid="org-tiktok-refresh"]')).toBeNull();
  });

  it("associates optional handle input with an external profile form", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="unlinked"
        effectiveHandle={null}
        tiktokProfile={null}
        draftHandle=""
        onDraftHandleChange={() => {}}
        profileFormId="org-profile-form"
      />,
    );
    const field = container.querySelector(
      '[data-testid="org-tiktok-draft-handle"]',
    ) as HTMLInputElement;
    expect(field.getAttribute("form")).toBe("org-profile-form");
  });

  it("surfaces bind errors", async () => {
    mockBind.mutateAsync.mockRejectedValue(new ApiError("RATE_LIMITED", "Slow down.", 429));
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="reconnect_required"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    await act(async () => {
      (
        container.querySelector('[data-testid="org-tiktok-reconnect"]') as HTMLButtonElement
      ).click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Slow down.");
  });

  it("renders no image element at all now that the avatar is gone", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="connected"
        effectiveHandle="provider"
        tiktokProfile={linkedProfile}
        draftHandle=""
        onDraftHandleChange={() => {}}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
  });
});