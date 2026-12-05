/**
 * Feature flag behavior the UI depends on.
 *
 * The invariant: the server's answer wins, and anything unresolved reads as OFF.
 * A feature that shows for a moment and then refuses to work is worse than one
 * that appears a moment late.
 */
import { act } from "react";
import { renderWithProviders } from "../../testUtils";
import { useFeatureFlag, useFeatureFlags } from "./useFeatureFlags";

function Probe({ flag }: { flag: "tiktok_identity" }) {
  const { enabled, isLoading } = useFeatureFlag(flag);
  return (
    <div data-testid="probe">
      {enabled ? "on" : "off"}:{isLoading ? "loading" : "settled"}
    </div>
  );
}

function AllProbe() {
  const { flags } = useFeatureFlags();
  return <div data-testid="all">{flags.tiktok_identity ? "on" : "off"}</div>;
}

/** React Query settles over several ticks; wait for the rendered outcome. */
async function settled(container: HTMLElement, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (container.textContent?.endsWith("settled")) return container.textContent;
  }
  return container.textContent;
}

/** Wait for a real retry backoff (~1s) before concluding the query gave up. */
async function settleSlowly(container: HTMLElement) {
  for (let i = 0; i < 30; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    if (container.textContent?.endsWith("settled")) break;
  }
  return container.textContent;
}

function mockConfig(features: Record<string, boolean>) {
  return jest
    .spyOn(require("../client"), "apiFetch")
    .mockResolvedValue({
      data: { brandSelfRegistrationEnabled: true, features },
      meta: null,
      error: null,
    });
}

describe("useFeatureFlag", () => {
  afterEach(() => jest.restoreAllMocks());

  it("reports off while the flags are still loading", () => {
    mockConfig({ tiktok_identity: true });
    const { container } = renderWithProviders(<Probe flag="tiktok_identity" />);
    // Before any await: still fetching, so the feature must not appear.
    expect(container.textContent).toBe("off:loading");
  });

  it("defaults a flag to off when the server omits it", async () => {
    mockConfig({});
    const { container } = renderWithProviders(<Probe flag="tiktok_identity" />);
    expect(await settled(container)).toBe("off:settled");
  });

  it("follows the server when the server enables it", async () => {
    mockConfig({ tiktok_identity: true });
    const { container } = renderWithProviders(<AllProbe />);
    for (let i = 0; i < 20; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      if (container.textContent === "on") break;
    }
    expect(container.textContent).toBe("on");
  });

  it("reads off when the config request fails", async () => {
    jest.spyOn(require("../client"), "apiFetch").mockRejectedValue(new Error("down"));
    const { container } = renderWithProviders(<Probe flag="tiktok_identity" />);
    // The hook retries once with backoff before giving up, so allow for that.
    expect(await settleSlowly(container)).toBe("off:settled");
  });
});
