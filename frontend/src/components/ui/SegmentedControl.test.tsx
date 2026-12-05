/* eslint-disable testing-library/no-container -- The repo harness uses native DOM; Testing Library is not installed. */
import { act } from "react";
import { renderWithProviders } from "../../testUtils";
import { SegmentedControl } from "./SegmentedControl";

const options = [
  { id: "reach" as const, label: "Reach" },
  { id: "engagement" as const, label: "Engagement" },
];

function render(value: "reach" | "engagement" = "reach") {
  const onChange = jest.fn();
  const view = renderWithProviders(
    <SegmentedControl
      label="Region ranking metric"
      options={options}
      value={value}
      onChange={onChange}
    />,
  );
  return { ...view, onChange };
}

it("renders a radiogroup with the current selection checked", () => {
  const { container } = render();
  expect(container.querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBe(
    "Region ranking metric",
  );
  const radios = Array.from(container.querySelectorAll('[role="radio"]'));
  expect(radios[0].getAttribute("aria-checked")).toBe("true");
  expect(radios[1].getAttribute("aria-checked")).toBe("false");
});

it("keeps one tab stop: only the selected segment is tabbable", () => {
  const { container } = render();
  const radios = Array.from(container.querySelectorAll('[role="radio"]'));
  expect(radios.map((radio) => radio.getAttribute("tabindex"))).toEqual(["0", "-1"]);
});

it("reports clicks", () => {
  const { container, onChange } = render();
  act(() => (container.querySelectorAll('[role="radio"]')[1] as HTMLButtonElement).click());
  expect(onChange).toHaveBeenCalledWith("engagement");
});

it.each([
  ["ArrowRight", "engagement"],
  ["ArrowDown", "engagement"],
  ["ArrowLeft", "engagement"],
  ["ArrowUp", "engagement"],
  ["End", "engagement"],
  ["Home", "reach"],
])("%s moves the selection", (key, expected) => {
  const { container, onChange } = render();
  act(() => {
    (container.querySelector('[role="radiogroup"]') as HTMLElement).dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true }),
    );
  });
  expect(onChange).toHaveBeenCalledWith(expected);
});

it("wraps around from the last segment", () => {
  const { container, onChange } = render("engagement");
  act(() => {
    (container.querySelector('[role="radiogroup"]') as HTMLElement).dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
  });
  expect(onChange).toHaveBeenCalledWith("reach");
});

it("ignores keys while disabled", () => {
  const onChange = jest.fn();
  const { container } = renderWithProviders(
    <SegmentedControl
      label="Chart range"
      options={options}
      value="reach"
      onChange={onChange}
      disabled
    />,
  );
  act(() => {
    (container.querySelector('[role="radiogroup"]') as HTMLElement).dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
  });
  expect(onChange).not.toHaveBeenCalled();
});
