import { act } from "react";
import { ApiError } from "../../api/errors";
import { flushPromises, renderWithProviders } from "../../testUtils";
import OrgTikTokConnectionSection from "./OrgTikTokConnectionSection";

const mockBind = { mutateAsync: jest.fn(), isPending: false };
const mockDisconnect = { mutateAsync: jest.fn(), isPending: false };

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "org-1" } }),
}));

jest.mock("../../api/hooks/useTikTokHooks", () => ({
  useTikTokBindStart: () => mockBind,
  useTikTokDisconnect: () => mockDisconnect,
}));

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
  });

  it("starts OAuth bind from unlinked", async () => {
    mockBind.mutateAsync.mockResolvedValue({ authorizeUrl: "https://tiktok.test/oauth" });
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="unlinked"
        effectiveHandle="club"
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

  it("associates optional handle input with an external profile form", () => {
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection
        status="unlinked"
        effectiveHandle={null}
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
});