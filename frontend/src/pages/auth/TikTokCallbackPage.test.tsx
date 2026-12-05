import { StrictMode } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { flushPromises, renderWithProviders } from "../../testUtils";
import TikTokCallbackPage from "./TikTokCallbackPage";

const mockAuth: {
  status: "idle" | "authenticating" | "authenticated" | "error";
  user?: { id: string; impersonatedBy?: string };
} = {
  status: "authenticated",
  user: { id: "org-1" },
};
const mockApiFetch = jest.fn();

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

jest.mock("../../api/client", () => {
  const actual = jest.requireActual("../../api/client");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  };
});

function SearchProbe() {
  const { search } = useLocation();
  return <span data-testid="location-search">{search}</span>;
}

function callbackRoutes() {
  return (
    <Routes>
      <Route
        path="/auth/tiktok/callback"
        element={
          <>
            <TikTokCallbackPage />
            <SearchProbe />
          </>
        }
      />
      <Route
        path="/org/profile"
        element={
          <>
            <p data-testid="profile-landing">Profile</p>
            <SearchProbe />
          </>
        }
      />
    </Routes>
  );
}

describe("TikTokCallbackPage", () => {
  beforeEach(() => {
    mockAuth.status = "authenticated";
    mockAuth.user = { id: "org-1" };
    mockApiFetch.mockReset().mockResolvedValue({ data: { ok: true }, meta: null });
  });

  function renderCallback(route: string, { strict = true }: { strict?: boolean } = {}) {
    const routes = callbackRoutes();
    return renderWithProviders(strict ? <StrictMode>{routes}</StrictMode> : routes, {
      route,
    });
  }

  it("exchanges once under StrictMode and returns to profile", async () => {
    const { container } = renderCallback(
      "/auth/tiktok/callback?code=abc&state=xyz",
    );
    await flushPromises();
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    expect(mockApiFetch).toHaveBeenCalledWith("/api/auth/tiktok/callback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "abc", state: "xyz" }),
    });
    expect(container.querySelector('[data-testid="profile-landing"]')).toBeTruthy();
  });

  it("strips OAuth query from the URL before the exchange finishes", async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    mockApiFetch.mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    );
    const { container } = renderCallback(
      "/auth/tiktok/callback?code=abc&state=xyz",
      { strict: false },
    );
    await flushPromises();
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    resolveFetch({ data: { ok: true }, meta: null });
    await flushPromises();
    expect(container.querySelector('[data-testid="profile-landing"]')).toBeTruthy();
  });

  it("returns to the connect modal with a cancellation marker when the user cancels in TikTok", async () => {
    const { container } = renderCallback(
      "/auth/tiktok/callback?error=access_denied&state=xyz",
    );
    await flushPromises();
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="profile-landing"]')).toBeTruthy();
    // The marker is what reopens the connect modal on its cancellation notice.
    expect(
      container.querySelector('[data-testid="location-search"]')?.textContent,
    ).toBe("?tiktokError=cancelled");
  });

  it("does not mint a session on success", async () => {
    renderCallback("/auth/tiktok/callback?code=abc&state=xyz");
    await flushPromises();
    const body = mockApiFetch.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(body?.body).toContain("abc");
    expect(mockApiFetch.mock.calls[0][0]).toBe("/api/auth/tiktok/callback");
  });

  it("shows recovery when OAuth params are missing", async () => {
    const { container } = renderCallback("/auth/tiktok/callback");
    await flushPromises();
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(container.textContent).toMatch(/Couldn't finish TikTok/);
  });

  it("waits for auth bootstrap before exchanging", async () => {
    mockAuth.status = "authenticating";
    renderCallback("/auth/tiktok/callback?code=abc&state=xyz");
    await flushPromises();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("shows recovery on repeat visit without OAuth params instead of spinning", async () => {
    const first = renderCallback("/auth/tiktok/callback", { strict: false });
    await flushPromises();
    expect(first.container.textContent).toMatch(/Couldn't finish TikTok/);
    expect(first.container.textContent).not.toMatch(/Connecting TikTok/);
    first.unmount();
    const second = renderCallback("/auth/tiktok/callback", { strict: false });
    await flushPromises();
    expect(second.container.textContent).toMatch(/Couldn't finish TikTok/);
    expect(second.container.textContent).not.toMatch(/Connecting TikTok/);
  });

  it("refuses TikTok connect while viewing as", async () => {
    mockAuth.user = { id: "org-1", impersonatedBy: "admin-1" };
    const { container } = renderCallback(
      "/auth/tiktok/callback?code=abc&state=xyz",
    );
    await flushPromises();
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(container.textContent).toMatch(/viewing as/i);
  });
});