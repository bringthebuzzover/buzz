import { renderWithProviders } from "../../testUtils";
import type { BrandDropRequest } from "../../api/hooks/useBrandHooks";

import { RequestsPanel } from "./BrandAggregateDashboardPage";

function ticket(overrides: Partial<BrandDropRequest> = {}): BrandDropRequest {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    brandId: "22222222-2222-4222-8222-222222222222",
    message: "Strawberry matcha for the spring push.",
    product: "Matcha 4-packs",
    title: "Matcha Sampler Kit",
    location: "Cornell",
    targetDate: null,
    orgCount: 6,
    unitsPerOrg: 4,
    campaignHashtag: "MatchaSZN",
    notes: null,
    status: "received",
    convertedDropId: null,
    fulfillmentIntent: "unsure",
    createdAt: Date.UTC(2026, 11, 8),
    updatedAt: Date.UTC(2026, 11, 8),
    ...overrides,
  };
}

describe("RequestsPanel fulfillment", () => {
  it("shows the brand's answer next to each request", () => {
    const { container } = renderWithProviders(
      <RequestsPanel
        tickets={[
          ticket(),
          ticket({ id: "33333333-3333-4333-8333-333333333333", fulfillmentIntent: "code" }),
          ticket({
            id: "44444444-4444-4444-8444-444444444444",
            fulfillmentIntent: null,
          }),
        ]}
      />,
    );

    expect(container.textContent).toContain("Not sure yet");
    expect(container.textContent).toContain("Discount code");
    expect(container.textContent).toContain("Not set");
  });

  it("shows the answer in the mobile list too", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      const { container } = renderWithProviders(<RequestsPanel tickets={[ticket()]} />);
      expect(container.textContent).toContain("Not sure yet");
    } finally {
      window.matchMedia = original;
    }
  });
});
