/**
 * Admin drop-request list shows how the brand said the campaign will be fulfilled.
 */
import { renderWithProviders } from "../../testUtils";
import AdminDropRequestsPage from "./AdminDropRequestsPage";

const mockUseAdminDropRequests = jest.fn();

jest.mock("../../api/hooks/useAdminHooks", () => ({
  useAdminDropRequests: (...args: unknown[]) => mockUseAdminDropRequests(...args),
}));

const now = Date.now();

describe("AdminDropRequestsPage", () => {
  it("shows the intent pill and Not set for a legacy ticket", () => {
    mockUseAdminDropRequests.mockReturnValue({
      data: [
        {
          id: "req-link",
          brandId: "brand-1",
          brandName: "Acme",
          message: "Link drop",
          title: null,
          fulfillmentIntent: "link",
          status: "received",
          createdAt: now,
        },
        {
          id: "req-legacy",
          brandId: "brand-2",
          brandName: "Legacy Co",
          message: "Old ticket",
          title: null,
          fulfillmentIntent: null,
          status: "received",
          createdAt: now,
        },
      ],
      isPending: false,
      isError: false,
    });
    const { container } = renderWithProviders(<AdminDropRequestsPage />, {
      route: "/admin/requests",
    });
    expect(container.textContent).toContain("Fulfillment");
    expect(container.textContent).toContain("Referral link");
    expect(container.textContent).toContain("Not set");
  });
});
