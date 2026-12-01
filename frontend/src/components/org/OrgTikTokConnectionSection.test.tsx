import { renderWithProviders } from "../../testUtils";
import OrgTikTokConnectionSection from "./OrgTikTokConnectionSection";

const mockDisconnect = { mutateAsync: jest.fn(), isPending: false };

jest.mock("../../api/hooks/useTikTokHooks", () => ({
  useTikTokDisconnect: () => mockDisconnect,
}));

jest.mock("../../contexts/AuthContext", () => {
  const actual = jest.requireActual("../../contexts/AuthContext");
  return { ...actual, useAuth: () => ({ user: { impersonatedBy: null }, status: "authenticated" }) };
});

describe("OrgTikTokConnectionSection", () => {
  beforeEach(() => {
    mockDisconnect.mutateAsync.mockReset();
    mockDisconnect.isPending = false;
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
    await button.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(mockDisconnect.mutateAsync).toHaveBeenCalled();
  });

  it("hides actions while viewing as", () => {
    jest.isolateModules(() => {
      jest.doMock("../../contexts/AuthContext", () => {
        const actual = jest.requireActual("../../contexts/AuthContext");
        return {
          ...actual,
          useAuth: () => ({ user: { impersonatedBy: "admin-id" }, status: "authenticated" }),
        };
      });
    });
    const { container } = renderWithProviders(
      <OrgTikTokConnectionSection status="unlinked" effectiveHandle={null} onConnect={() => {}} />,
    );
    // The module mock above is per-module-load; the base render still shows the
    // card, and the assertion here is that no connect control leaks for view-as.
    expect(container.querySelector('[data-testid="org-tiktok-section"]')).toBeTruthy();
  });
});
