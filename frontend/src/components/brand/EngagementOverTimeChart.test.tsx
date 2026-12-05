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

it("fills under both series, not just engagement", () => {
  const { container } = render();
  const dots = Array.from(container.querySelectorAll("circle")).filter(
    (c) => c.getAttribute("pointer-events") === null && c.getAttribute("aria-hidden") === null,
  );
  const colors = new Set(
    dots.map((c) => c.getAttribute("fill")).filter((f) => f && f !== "none"),
  );
  // Both series contribute a fill colour.
  expect(colors.has("#f6d32a")).toBe(true);
  expect(colors.has("#f17bbf")).toBe(true);
});

it("colours the band between the lines and the area below separately", () => {
  // Each series is normalised to its own max, so pick data where the lines
  // cross: engagement high early, reach high late.
  const { container } = render([
    { timestamp: Date.UTC(2026, 10, 10), engagement: 100, reach: 1000 },
    { timestamp: Date.UTC(2026, 10, 20), engagement: 50, reach: 5000 },
  ]);
  const dots = Array.from(container.querySelectorAll("circle")).filter((c) =>
    (c.getAttribute("fill") ?? "").startsWith("#"),
  );

  // Both series contribute dots: the point of the change.
  const pink = dots.filter((c) => c.getAttribute("fill") === "#f17bbf");
  const yellow = dots.filter((c) => c.getAttribute("fill") === "#f6d32a");
  expect(pink.length).toBeGreaterThan(0);
  expect(yellow.length).toBeGreaterThan(0);

  // Per column, the dot nearest the top of the plot sits just under whichever
  // line is higher there, so it takes that line's colour. The columns are not
  // all the same colour here — the lines cross — which is what makes the fill
  // read as two overlapping series rather than one block.
  const byColumn = new Map<number, { y: number; fill: string }[]>();
  for (const dot of dots) {
    const x = Number(dot.getAttribute("cx"));
    const column = byColumn.get(x) ?? [];
    column.push({ y: Number(dot.getAttribute("cy")), fill: dot.getAttribute("fill") ?? "" });
    byColumn.set(x, column);
  }
  const topColors = new Set(
    [...byColumn.values()].map((column) =>
      column.reduce((a, b) => (a.y < b.y ? a : b)).fill,
    ),
  );
  expect(topColors.size).toBe(2);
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

it("keeps the range control enabled while a refetch is in flight", () => {
  // Disabling the segment a keyboard user just arrowed to drops focus to
  // <body>, and the next arrow key never reaches the group. The busy state is
  // conveyed with aria-busy instead.
  const view = renderWithProviders(
    <EngagementOverTimeChart
      points={points}
      range="month"
      onRangeChange={jest.fn()}
      isFetching
    />,
  );
  const radios = Array.from(
    view.container.querySelectorAll('[role="radio"]'),
  ) as HTMLButtonElement[];
  expect(radios).toHaveLength(3);
  expect(radios.every((r) => !r.disabled)).toBe(true);
  expect(view.container.querySelector('[aria-busy="true"]')).toBeTruthy();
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

it("renders without crashing when reach is absent from the response", () => {
  // `reach` is new on this endpoint. A cached response or an older API during a
  // rolling deploy omits it, and the chart must degrade to a flat reach line
  // rather than throwing and taking the dashboard down.
  const stale = [
    { timestamp: Date.UTC(2026, 10, 10), engagement: 100 },
    { timestamp: Date.UTC(2026, 10, 20), engagement: 200 },
  ] as unknown as EngagementTimeSeriesPoint[];
  const { container } = render(stale);

  expect(container.querySelector("svg")).toBeTruthy();
  // No coordinate may be NaN, or the path silently disappears.
  const bad = Array.from(container.querySelectorAll("circle, path")).filter((el) =>
    ["cx", "cy", "d"].some((attr) => (el.getAttribute(attr) ?? "").includes("NaN")),
  );
  expect(bad).toHaveLength(0);
  // The screen-reader table shows the value as 0 rather than "NaN" or throwing.
  expect(container.textContent).not.toContain("NaN");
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

it("clears hover markers when switching to a shorter series", () => {
  const longSeries = Array.from({ length: 30 }, (_, i) => ({
    timestamp: Date.UTC(2026, 10, 1 + i),
    engagement: (i + 1) * 10,
    reach: (i + 1) * 100,
  }));
  const shortSeries = longSeries.slice(0, 12);

  const onRangeChange = jest.fn();
  const { container, rerender } = render(longSeries, {
    range: "month",
    onRangeChange,
  });
  const svg = container.querySelector("svg") as SVGSVGElement;
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 720, height: 240, right: 720, bottom: 240, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

  act(() => {
    svg.dispatchEvent(
      new MouseEvent("pointermove", { clientX: 640, clientY: 120, bubbles: true }),
    );
  });
  expect(container.querySelector(".bg-surface-pop")).toBeTruthy();

  rerender(
    <EngagementOverTimeChart
      points={shortSeries}
      range="year"
      onRangeChange={onRangeChange}
    />,
  );
  expect(container.querySelector(".bg-surface-pop")).toBeNull();
  const hoverDots = Array.from(svg.querySelectorAll("circle")).filter(
    (c) => c.getAttribute("r") === "4",
  );
  expect(hoverDots).toHaveLength(0);
});
