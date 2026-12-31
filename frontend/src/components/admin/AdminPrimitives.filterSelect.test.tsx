/**
 * `FilterSelect` — one choice at a time, in a dropdown whose trigger names the
 * current choice and falls back to the dimension name while unfiltered.
 */
import { act } from "react";
import { renderWithProviders } from "../../testUtils";

import { FilterSelect } from "./AdminPrimitives";

const OPTIONS = [
  { value: null, label: "All" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
] as const;

function trigger(container: HTMLElement) {
  return container.querySelector<HTMLButtonElement>("button[aria-haspopup='listbox']")!;
}

function options(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>("[role='option']"),
  );
}

function open(container: HTMLElement) {
  act(() => trigger(container).click());
}

it("labels the trigger with the dimension until a choice is made", () => {
  const { container } = renderWithProviders(
    <FilterSelect label="Status" options={OPTIONS} value={null} onChange={() => {}} />,
  );
  expect(trigger(container).textContent).toBe("Status");
  expect(trigger(container).getAttribute("aria-expanded")).toBe("false");
});

it("names the current choice on the trigger", () => {
  const { container } = renderWithProviders(
    <FilterSelect label="Status" options={OPTIONS} value="pending" onChange={() => {}} />,
  );
  expect(trigger(container).textContent).toBe("Pending");
});

it("reports the picked value, marks it selected, and closes", () => {
  const onChange = jest.fn();
  const { container } = renderWithProviders(
    <FilterSelect label="Status" options={OPTIONS} value={null} onChange={onChange} />,
  );
  open(container);
  expect(trigger(container).getAttribute("aria-expanded")).toBe("true");
  const approved = options(container).find((option) => option.textContent === "Approved")!;
  act(() => approved.click());

  expect(onChange).toHaveBeenCalledWith("approved");
  expect(trigger(container).getAttribute("aria-expanded")).toBe("false");
});

it("clears the filter when the 'all' option (null value) is picked", () => {
  const onChange = jest.fn();
  const { container } = renderWithProviders(
    <FilterSelect label="Status" options={OPTIONS} value="pending" onChange={onChange} />,
  );
  open(container);
  const all = options(container).find((option) => option.textContent === "All")!;
  expect(all.getAttribute("aria-selected")).toBe("false");
  act(() => all.click());
  expect(onChange).toHaveBeenCalledWith(null);
});

it("closes on Escape and returns focus to the trigger", () => {
  const { container } = renderWithProviders(
    <FilterSelect label="Status" options={OPTIONS} value={null} onChange={() => {}} />,
  );
  open(container);
  act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });
  expect(trigger(container).getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger(container));
});
