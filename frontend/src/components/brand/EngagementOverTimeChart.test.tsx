/* eslint-disable testing-library/no-container -- The repo harness uses native DOM; Testing Library is not installed. */
import { act } from "react";
import { renderWithProviders } from "../../testUtils";
import EngagementOverTimeChart from "./EngagementOverTimeChart";
import type { EngagementTimeSeriesPoint } from "../../types/metrics";
import type { EngagementRange } from "./engagementRanges";

const points: EngagementTimeSeriesPoint[] = [
  { timestamp: Date.UTC(2026, 10, 10), engagement: 120, reach: 1800 },
  { timestamp: Date.UTC(2026, 10, 15), engagement: 420, reach: 4100 },
  { timestamp: Date.UTC(2026, 10, 20), engagement: 873, reach: 5000 },
];

function render(
  data: EngagementTimeSeriesPoint[] = points,
  overrides: Partial<{
    range: "week" | "month" | "year";
    onRangeChange: (next: EngagementRange) => void;
  }> = {},
) {
  const onRangeChange: (next: EngagementRange) => void =
    overrides.onRangeChange ?? jest.fn();
  const view = renderWithProviders(
    <EngagementOverTimeChart
      points={data}
      range={overrides.range ?? "month"}
      onRangeChange={onRangeChange}
    />,
  );
  return { ...view, onRangeChange };
}

it("draws one path per series with distinct strokes", () => {
  const { container } = render();
  const strokes = Array.from(container.querySelectorAll("path")).map((path) =>
    path.getAttribute("stroke"),
  );
  // Area path has no stroke; the two lines carry the accent colors.
  expect(strokes).toContain("#f6d32a");
  expect(strokes).toContain("#f17bbf");
});

it("uses a unique pattern id per instance", () => {
  const idOf = (container: HTMLElement) =>
    container.querySelector("pattern")?.getAttribute("id");
  expect(idOf(render().container)).not.toBe(idOf(render().container));
});

it("falls back to a state panel with no points", () => {
  const { container } = render([]);
  expect(container.textContent).toContain("No engagement data yet");
  expect(container.querySelector("svg")).toBeNull();
});

it("renders the range as a radiogroup and reports the selected one", () => {
  const { container } = render();
  const group = container.querySelector('[role="radiogroup"]');
  expect(group?.getAttribute("aria-label")).toBe("Chart range");
  const radios = Array.from(container.querySelectorAll('[role="radio"]'));
  expect(radios.map((radio) => radio.textContent)).toEqual(["Week", "Month", "Year"]);
  expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual([
    "false",
    "true",
    "false",
  ]);
});

it("asks for a new range on click", () => {
  const { container, onRangeChange } = render();
  const week = container.querySelector('[role="radio"]') as HTMLButtonElement;
  act(() => week.click());
  expect(onRangeChange).toHaveBeenCalledWith("week");
});

it("moves the selection with arrow keys", () => {
  const { container, onRangeChange } = render();
  const group = container.querySelector('[role="radiogroup"]') as HTMLElement;
  act(() => {
    group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
  expect(onRangeChange).toHaveBeenCalledWith("year");
  act(() => {
    group.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  });
  expect(onRangeChange).toHaveBeenCalledWith("week");
});

it("exposes every point to assistive tech through a table", () => {
  const { container } = render();
  const rows = Array.from(container.querySelectorAll("table tbody tr"));
  expect(rows).toHaveLength(3);
  expect(rows[2].textContent).toContain("873");
  expect(rows[2].textContent).toContain("5,000");
});

it("omits the year from the range label within one calendar year", () => {
  const { container } = render();
  const description = container.querySelector("h3")?.nextElementSibling;
  // Month-day only; a year here would be noise on a 10-day window.
  expect(description?.textContent).toContain("Cumulative total,");
  expect(description?.textContent).toContain("→");
  expect(description?.textContent).not.toMatch(/20\d\d/);
});

it("adds the year to the range label when the window crosses one", () => {
  // A 365-day window ends in the same month it starts, so without the year the
  // header reads "Dec 1 → Nov 30" — backwards. This is the Year preset.
  // Both endpoints must carry a year; the exact days are timezone-dependent.
  const crossYear: EngagementTimeSeriesPoint[] = [
    { timestamp: Date.UTC(2025, 11, 1), engagement: 100, reach: 900 },
    { timestamp: Date.UTC(2026, 5, 15), engagement: 500, reach: 4000 },
    { timestamp: Date.UTC(2026, 10, 30), engagement: 873, reach: 5000 },
  ];
  const { container } = render(crossYear);
  const description = container.querySelector("h3")?.nextElementSibling?.textContent ?? "";
  expect(description).toMatch(/2025 → .*2026/);
});

it("shows both series values in the hover tooltip", () => {
  const { container } = render();
  act(() => {
    (container.querySelector('[role="radio"]') as HTMLButtonElement).click();
  });
  const svg = container.querySelector("svg") as SVGSVGElement;
  // jsdom reports a zero-size box; stub it so the pointer maps to a point.
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 720, height: 240, right: 720, bottom: 240, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  act(() => {
    svg.dispatchEvent(
      // jsdom has no PointerEvent constructor; React only needs the event type
      // name to route it to onPointerMove, and MouseEvent carries clientX.
      new MouseEvent("pointermove", { clientX: 640, clientY: 120, bubbles: true }),
    );
  });
  const tooltip = container.querySelector(".bg-surface-pop");
  expect(tooltip?.textContent).toContain("Engagement");
  expect(tooltip?.textContent).toContain("Reach");
});
