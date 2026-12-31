import { act } from "react";
import { renderWithProviders } from "../../testUtils";
import TikTokConnectModal from "./TikTokConnectModal";

const mockBindStart = { mutateAsync: jest.fn(), isPending: false };
const mockDiscard = { mutateAsync: jest.fn(), isPending: false };

jest.mock("../../api/hooks/useTikTokHooks", () => ({
  useTikTokBindStart: () => mockBindStart,
  useTikTokDiscardUnconfirmed: () => mockDiscard,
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
    mockDiscard.mutateAsync.mockReset().mockResolvedValue({ revoked: true });
  });

  function renderConnect(overrides: Partial<Parameters<typeof TikTokConnectModal>[0]> = {}) {
    return renderWithProviders(
      <TikTokConnectModal
        initialStage="handle"
        hasConnection={false}
        tiktokProfile={null}
        effectiveHandle={null}
        initialError={null}
        connectMode={null}
        confirmOpenId={null}
        onClose={jest.fn()}
        {...overrides}
      />,
    );
  }

  it("submits only once while the bind is pending", async () => {
    let finishBind!: () => void;
    mockBindStart.mutateAsync.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishBind = () =>
            resolve({ authorizeUrl: "https://www.tiktok.com/authorize" });
        }),
    );
    renderConnect();
    const button = document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-continue"]')!;
    const cancel = document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-cancel"]')!;
    const form = button.form!;
    act(() => {
      // Queue two submits before React has rendered the disabled controls.
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(button.disabled).toBe(true);
    expect(cancel.disabled).toBe(false);
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("");

    await act(async () => finishBind());
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("https://www.tiktok.com/authorize");
  });

  it.each([
    ["close"], ["animated-close"], ["escape"], ["cancel"], ["unmount"],
  ])("abandons a pending bind on %s", async (dismissal) => {
    let finish!: () => void;
    const pending = new Promise<{ authorizeUrl: string }>((resolve) => {
      finish = () => resolve({ authorizeUrl: "https://www.tiktok.com/authorize" });
    });
    mockBindStart.mutateAsync.mockImplementation(async () => pending);
    const onClose = jest.fn();
    const { unmount } = renderConnect({ onClose });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-continue"]')!.click();
    });
    if (dismissal === "unmount") {
      unmount();
    } else if (dismissal === "animated-close") {
      const nodeEnv = process.env.NODE_ENV;
      Object.defineProperty(process.env, "NODE_ENV", { value: "development" });
      try {
        act(() => document.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
      } finally {
        Object.defineProperty(process.env, "NODE_ENV", { value: nodeEnv });
      }
    } else {
      act(() => {
        if (dismissal === "escape") {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        } else {
          document.querySelector<HTMLButtonElement>(dismissal === "cancel"
            ? '[data-testid="tiktok-connect-cancel"]' : '[aria-label="Close"]')!.click();
        }
      });
    }
    expect(onClose).toHaveBeenCalledTimes(["unmount", "animated-close"].includes(dismissal) ? 0 : 1);
    await act(async () => finish());
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("");
    unmount();
  });

  it("asks for no handle on a new connect and sends nothing first", async () => {
    renderConnect();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("input")).toBeNull();
    expect(dialog.textContent).not.toContain("TikTok handle");
    expect(dialog.textContent).toContain(
      "You'll choose your TikTok account next. We'll ask you to confirm it afterwards.",
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-continue"]')!.click();
    });
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("https://www.tiktok.com/authorize");
  });

  it("reconnects without offering a handle", async () => {
    renderConnect({ hasConnection: true, effectiveHandle: "test_org" });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("input")).toBeNull();
    expect(dialog.textContent).toContain("Reconnect your TikTok account to resume syncing videos.");
    expect(dialog.textContent).toContain("You will be sent to TikTok to approve access, then returned here.");

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-continue"]')!.click();
    });
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("asks to confirm a brand-new account and closes on yes", async () => {
    const onClose = jest.fn();
    renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
      tiktokProfile: { displayName: "BUZZ Test", followerCount: 0, likesCount: 0, videoCount: 2 },
      connectMode: "new",
      confirmOpenId: "oid-1",
      onClose,
    });
    const question = document.querySelector('[data-testid="tiktok-confirm-question"]');
    expect(question?.textContent).toContain("Is this your organization's TikTok account?");

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-confirm-yes"]')!.click();
    });
    expect(onClose).toHaveBeenCalled();
    expect(mockDiscard.mutateAsync).not.toHaveBeenCalled();
  });

  it("disconnects the exact account on no", async () => {
    const onClose = jest.fn();
    renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
      connectMode: "new",
      confirmOpenId: "oid-1",
      onClose,
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-confirm-no"]')!.click();
    });
    expect(mockDiscard.mutateAsync).toHaveBeenCalledWith("oid-1");
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the modal open and shows the error when the discard fails", async () => {
    const onClose = jest.fn();
    mockDiscard.mutateAsync.mockRejectedValue(new Error("nope"));
    renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
      connectMode: "new",
      confirmOpenId: "oid-1",
      onClose,
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-confirm-no"]')!.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="tiktok-discard-error"]')).not.toBeNull();
  });

  it("shows the finish-in-TikTok notice when the TikTok revoke did not happen", async () => {
    const onClose = jest.fn();
    mockDiscard.mutateAsync.mockResolvedValue({ revoked: false });
    renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
      connectMode: "new",
      confirmOpenId: "oid-1",
      onClose,
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-confirm-no"]')!.click();
    });
    // The card stays up so the org can read the step only they can finish.
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="tiktok-discard-finish-notice"]')).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("TikTok disconnected");
    expect(document.querySelector('[data-testid="tiktok-connect-success"]')?.textContent).not.toContain("Connected");
    expect(document.querySelector('[data-testid="tiktok-confirm-no"]')).toBeNull();
    expect(document.querySelector('[data-testid="tiktok-success-done"]')).not.toBeNull();
  });

  it("shows Done only when there is no receipt", async () => {
    renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
    });
    expect(document.querySelector('[data-testid="tiktok-confirm-question"]')).toBeNull();
    expect(document.querySelector('[data-testid="tiktok-confirm-no"]')).toBeNull();
    expect(document.querySelector('[data-testid="tiktok-success-done"]')).not.toBeNull();
  });

  it("shows Done only on a reconnect", async () => {
    renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
      connectMode: "reconnect",
      confirmOpenId: "oid-1",
    });
    expect(document.querySelector('[data-testid="tiktok-confirm-question"]')).toBeNull();
    expect(document.querySelector('[data-testid="tiktok-success-done"]')).not.toBeNull();
  });

  it("hides the stats block when all counts are absent and shows it when any count is present", () => {
    const { unmount } = renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
      tiktokProfile: { displayName: "BUZZ Test" },
    });
    expect(document.querySelector('[data-testid="tiktok-success-stats"]')).toBeNull();
    unmount();

    renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
      tiktokProfile: { displayName: "BUZZ Test", videoCount: 2 },
    });
    const stats = document.querySelector('[data-testid="tiktok-success-stats"]');
    expect(stats).not.toBeNull();
    expect(stats?.textContent).toContain("2");
  });

  it("focuses the dialog container instead of the close button on open", () => {
    renderConnect({
      initialStage: "success",
      hasConnection: true,
      effectiveHandle: "buzz.test",
      connectMode: "new",
      confirmOpenId: "oid-1",
    });
    const dialog = document.querySelector('[role="dialog"]');
    const closeButton = document.querySelector('[aria-label="Close"]');
    expect(document.activeElement).toBe(dialog);
    expect(document.activeElement).not.toBe(closeButton);
  });
});
