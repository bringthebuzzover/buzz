/**
 * The marketing layout's mobile dock.
 *
 * The dock exists to ask a guest to join. Once signed in the header swaps its
 * Join button for Logout, and the dock must follow: a fixed "Join us" bar over
 * every marketing page is a stale call to action.
 */
import { renderWithProviders } from "../testUtils";
import SiteLayout from "./SiteLayout";

let mockStatus: "authenticated" | "anonymous" = "anonymous";

jest.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({
    status: mockStatus,
    user: mockStatus === "authenticated" ? { id: "org-1", portalRole: "org" } : null,
  }),
}));

jest.mock("../components/site/SiteHeader", () => ({
  __esModule: true,
  default: () => <header />,
}));

jest.mock("../components/site/SiteFooter", () => ({
  __esModule: true,
  default: () => <footer />,
}));

jest.mock("../components/marketing/AtmosphericBackdrop", () => ({
  __esModule: true,
  default: () => null,
}));

describe("marketing mobile dock", () => {
  beforeEach(() => {
    mockStatus = "anonymous";
  });

  it("offers Join us to a guest on the home page", () => {
    const { container } = renderWithProviders(<SiteLayout />, { route: "/" });
    expect(container.textContent).toContain("Join us");
  });

  it("hides the dock once the visitor is signed in", () => {
    mockStatus = "authenticated";
    const { container } = renderWithProviders(<SiteLayout />, { route: "/" });
    expect(container.textContent).not.toContain("Join us");
    // Prove the layout still mounted, so this cannot pass because the whole
    // tree failed to render.
    expect(container.querySelector("header")).not.toBeNull();
  });

  it("keeps the role-specific dock on the for-orgs page for a guest", () => {
    const { container } = renderWithProviders(<SiteLayout />, { route: "/for-orgs" });
    expect(container.textContent).toContain("Join as a student organization");
    expect(container.textContent).not.toContain("Join us");
  });

  it("keeps the role-specific dock on the for-brands page for a guest", () => {
    const { container } = renderWithProviders(<SiteLayout />, { route: "/for-brands" });
    expect(container.textContent).toContain("Apply as a brand");
  });
});
