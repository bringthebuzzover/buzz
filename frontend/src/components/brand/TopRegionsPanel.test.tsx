/* eslint-disable testing-library/no-container -- The repo harness uses native DOM; Testing Library is not installed. */
import { act } from "react";
import type { BrandTopRegion } from "../../api/hooks/useBrandHooks";
import { renderWithProviders } from "../../testUtils";
import TopRegionsPanel from "./TopRegionsPanel";

const regions: BrandTopRegion[] = [
  { region: "Mid East", reach: 100, engagement: 210, postCount: 2 },
  { region: "Plains", reach: 0, engagement: 0, postCount: 0 },
  { region: "Far West", reach: 900, engagement: 40, postCount: 3 },
  { region: null, reach: 500, engagement: 10, postCount: 1 },
];

function texts(container: HTMLElement, testId: string) {
  return Array.from(container.querySelectorAll(`[data-testid="${testId}"]`)).map(
    (node) => node.textContent ?? "",
  );
}

const labels = (container: HTMLElement) => texts(container, "top-region-name");
const percents = (container: HTMLElement) => texts(container, "top-region-percent");

it("ranks by reach by default and keeps zero rows", () => {
  const { container } = renderWithProviders(<TopRegionsPanel regions={regions} />);
  // Far West 900 > Unknown 500 > Mid East 100 > Plains 0.
  expect(labels(container)).toEqual(["Far West", "Unknown", "Mid East", "Plains"]);
});

it("shows a region with no campuses in a muted, empty state", () => {
  const { container } = renderWithProviders(<TopRegionsPanel regions={regions} />);
  const plains = Array.from(
    container.querySelectorAll('[data-testid="top-region-row"]'),
  ).find((row) => row.textContent?.includes("Plains"));
  expect(plains?.textContent).toContain("0%");
  const bar = plains?.querySelector('[data-testid="top-region-bar"]') as HTMLElement;
  expect(bar.style.width).toBe("0%");
});

it("re-ranks by engagement without a refetch", () => {
  const { container } = renderWithProviders(<TopRegionsPanel regions={regions} />);
  const engagement = Array.from(container.querySelectorAll('[role="radio"]')).find(
    (radio) => radio.textContent === "Engagement",
  ) as HTMLButtonElement;
  act(() => engagement.click());
  expect(labels(container)).toEqual(["Mid East", "Far West", "Unknown", "Plains"]);
});

it("shows percentages of the total for the selected metric", () => {
  const { container } = renderWithProviders(<TopRegionsPanel regions={regions} />);
  // 900 + 100 + 500 + 0 = 1500 reach.
  expect(percents(container)).toEqual(["60.0%", "33.3%", "6.7%", "0%"]);
});

it("renders a bar proportional to each share", () => {
  const { container } = renderWithProviders(<TopRegionsPanel regions={regions} />);
  const widths = Array.from(
    container.querySelectorAll('[data-testid="top-region-bar"]'),
  ).map((bar) => (bar as HTMLElement).style.width);
  expect(widths).toEqual(["60%", "33.33333333333333%", "6.666666666666667%", "0%"]);
});

it("avoids dividing by a zero total", () => {
  const { container } = renderWithProviders(
    <TopRegionsPanel regions={[{ region: "Plains", reach: 0, engagement: 0, postCount: 0 }]} />,
  );
  expect(percents(container)).toEqual(["0%"]);
});

it("shows an empty state with no regions", () => {
  const { container } = renderWithProviders(<TopRegionsPanel regions={[]} />);
  expect(container.textContent).toContain("No regional data yet");
});

it("separates loading and error states from empty", () => {
  const { container, unmount } = renderWithProviders(<TopRegionsPanel regions={[]} loading />);
  expect(container.textContent).toContain("Loading regions");
  unmount();

  const { container: errorContainer } = renderWithProviders(
    <TopRegionsPanel regions={[]} error />,
  );
  expect(errorContainer.textContent).toContain("Top regions is temporarily unavailable");
  expect(errorContainer.querySelector('[role="alert"]')).not.toBeNull();
});
