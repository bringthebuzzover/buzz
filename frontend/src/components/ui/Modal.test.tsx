import { act } from "react";
import { renderWithProviders } from "../../testUtils";
import { Modal } from "./Modal";

describe("Modal dismissal", () => {
  it.each([false, true])("guards cancellation callbacks while locked (wide=%s)", (wide) => {
    const callbacks: string[] = [];
    const onCloseStart = jest.fn(() => callbacks.push("start"));
    const onClose = jest.fn(() => callbacks.push("close"));
    const dialog = (dismissible: boolean) => (
      <Modal title="Campaign" wide={wide} dismissible={dismissible} onCloseStart={onCloseStart} onClose={onClose}>
        <button type="button">Content</button>
      </Modal>
    );
    const { rerender } = renderWithProviders(dialog(true));
    rerender(dialog(false));
    expect(document.querySelector('[aria-label="Close"]')).toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(callbacks).toEqual([]);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    rerender(dialog(true));
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
    expect(callbacks).toEqual(["start", "close"]);
    expect(onCloseStart).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
