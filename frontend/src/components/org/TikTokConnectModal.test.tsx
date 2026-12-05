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
    expect(cancel.disabled).toBe(false);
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

  it.each([
    ["save", "close"], ["save", "animated-close"], ["save", "escape"], ["save", "cancel"], ["save", "unmount"],
    ["bind", "close"], ["bind", "animated-close"], ["bind", "escape"], ["bind", "cancel"], ["bind", "unmount"],
  ])("abandons a pending %s on %s", async (pendingStep, dismissal) => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const onSaveDraftHandle = jest.fn(() => pendingStep === "save" ? pending : Promise.resolve());
    if (pendingStep === "bind") {
      mockBindStart.mutateAsync.mockImplementation(async () => {
        await pending;
        return { authorizeUrl: "https://www.tiktok.com/authorize" };
      });
    }
    const onClose = jest.fn();
    const { unmount } = renderWithProviders(
      <TikTokConnectModal
        initialStage="handle"
        hasConnection={false}
        tiktokProfile={null}
        effectiveHandle={null}
        initialDraftHandle="test_org"
        onSaveDraftHandle={onSaveDraftHandle}
        initialError={null}
        onClose={onClose}
      />,
    );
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
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(pendingStep === "save" ? 0 : 1);
    expect(window.location.href).toBe("");
    unmount();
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
    expect(dialog.textContent).not.toContain("Your handle will remain on your profile if you disconnect later.");
    expect(dialog.textContent).toContain("Reconnect your TikTok account to resume syncing videos.");
    expect(dialog.textContent).toContain("You'll be redirected to TikTok to authorize access, then returned to BUZZ.");

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="tiktok-connect-continue"]')!.click();
    });
    expect(onSaveDraftHandle).not.toHaveBeenCalled();
    expect(mockBindStart.mutateAsync).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("https://www.tiktok.com/authorize");
  });

  it("hides the count row when the profile has no counts yet", () => {
    renderWithProviders(
      <TikTokConnectModal
        initialStage="success"
        hasConnection
        tiktokProfile={{
          handle: "test_org",
          displayName: "Test Org",
          avatarUrl: null,
          bioDescription: null,
          followerCount: null,
          followingCount: null,
          likesCount: null,
          videoCount: null,
          isVerified: false,
          profileUrl: null,
          syncedAt: null,
        }}
        effectiveHandle="test_org"
        initialDraftHandle="test_org"
        onSaveDraftHandle={jest.fn()}
        initialError={null}
        onClose={jest.fn()}
      />,
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    // Three em dashes read as broken data, not as "not synced yet".
    expect(dialog.querySelector('[data-testid="tiktok-success-stats"]')).toBeNull();
    expect(dialog.textContent).not.toContain("—");
    // The account row itself still renders, so the card is not empty.
    expect(dialog.textContent).toContain("@test_org");
    expect(dialog.querySelector('[data-testid="tiktok-success-avatar"]')).toBeTruthy();
  });

  it("shows the count row as soon as one count is known", () => {
    renderWithProviders(
      <TikTokConnectModal
        initialStage="success"
        hasConnection
        tiktokProfile={{
          handle: "test_org",
          displayName: "Test Org",
          avatarUrl: null,
          bioDescription: null,
          followerCount: 12400,
          followingCount: null,
          likesCount: null,
          videoCount: null,
          isVerified: false,
          profileUrl: null,
          syncedAt: null,
        }}
        effectiveHandle="test_org"
        initialDraftHandle="test_org"
        onSaveDraftHandle={jest.fn()}
        initialError={null}
        onClose={jest.fn()}
      />,
    );
    const stats = document.querySelector('[data-testid="tiktok-success-stats"]');
    expect(stats).toBeTruthy();
    expect(stats!.textContent).toContain("12.4K");
    expect(stats!.textContent).toContain("Followers");
  });
});
