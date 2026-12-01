import { act } from "react";
import { renderWithProviders } from "../../testUtils";
import TikTokConnectModal from "./TikTokConnectModal";

const mockBindStart = { mutateAsync: jest.fn(), isPending: false };

jest.mock("../../api/hooks/useTikTokHooks", () => ({
  useTikTokBindStart: () => mockBindStart,
}));

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "org-1" } }),
}));

describe("TikTokConnectModal", () => {
  const originalLocation = window.location;

  beforeAll(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { href: "" },
    });
  });

  afterAll(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  beforeEach(() => {
    window.location.href = "";
    mockBindStart.mutateAsync.mockReset().mockResolvedValue({
      authorizeUrl: "https://www.tiktok.com/authorize",
    });
  });

  it("submits only once while the draft save is pending", async () => {
    let finishSave!: () => void;
    const onSaveDraftHandle = jest.fn(() => new Promise<void>((resolve) => {
      finishSave = resolve;
    }));
    renderWithProviders(
      <TikTokConnectModal
        initialStage="handle"
        hasConnection={false}
        tiktokProfile={null}
        effectiveHandle={null}
        initialDraftHandle="  test_org  "
        onSaveDraftHandle={onSaveDraftHandle}
        initialError={null}
        onClose={jest.fn()}
      />,
    );
    const button = document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-continue"]')!;
    const cancel = document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-cancel"]')!;
    const form = button.form!;
    act(() => {
      // Queue two submits before React has rendered the disabled controls.
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(button.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSaveDraftHandle).toHaveBeenCalledTimes(1);
    expect(onSaveDraftHandle).toHaveBeenCalledWith("test_org");
    expect(mockBindStart.mutateAsync).not.toHaveBeenCalled();
    expect(window.location.href).toBe("");

    await act(async () => finishSave());
    expect(onSaveDraftHandle).toHaveBeenCalledTimes(1);
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("https://www.tiktok.com/authorize");
  });

  it("reconnects without offering or saving a fallback handle", async () => {
    const onSaveDraftHandle = jest.fn();
    renderWithProviders(
      <TikTokConnectModal
        initialStage="handle"
        hasConnection
        tiktokProfile={null}
        effectiveHandle="test_org"
        initialDraftHandle="test_org"
        onSaveDraftHandle={onSaveDraftHandle}
        initialError={null}
        onClose={jest.fn()}
      />,
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("input")).toBeNull();
    expect(dialog.textContent).not.toContain("Saved as your profile handle if you disconnect later.");
    expect(dialog.textContent).toContain("Reconnect your TikTok account to resume syncing videos.");
    expect(dialog.textContent).toContain("You will be sent to TikTok to approve access, then returned here.");

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-continue"]')!.click();
    });
    expect(onSaveDraftHandle).not.toHaveBeenCalled();
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("https://www.tiktok.com/authorize");
  });
});
