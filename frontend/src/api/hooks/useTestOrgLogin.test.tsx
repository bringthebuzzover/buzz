/* eslint-disable testing-library/no-container -- The shared harness uses React DOM. */
import { act } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../client";
import {
  clearImpersonationSession,
  getAccessToken,
  isImpersonating,
  peekViewAsLatch,
  setImpersonationToken,
  setViewAsLatch,
} from "../auth";
import { renderWithProviders, flushPromises } from "../../testUtils";
import { useTestOrgLogin } from "./useAdminHooks";

const mockAcceptSession = jest.fn();
const mockNavigate = jest.fn();
jest.mock("../client", () => ({ ...jest.requireActual("../client"), apiFetch: jest.fn() }));
jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ acceptSession: mockAcceptSession }),
}));
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"), useNavigate: () => mockNavigate,
}));

function LoginButton() {
  const login = useTestOrgLogin();
  const cache = useQueryClient();
  cache.setQueryData(["private-admin-data"], "admin data");
  mockAcceptSession.mockImplementation(() => {
    expect(cache.getQueryData(["private-admin-data"])).toBeUndefined();
    expect(isImpersonating()).toBe(false);
    expect(peekViewAsLatch()).toBeNull();
  });
  return (
    <button data-error={String(login.isError)} onClick={() => login.mutate()}>
      Sign in as test org
    </button>
  );
}

afterEach(() => {
  clearImpersonationSession();
  jest.clearAllMocks();
  sessionStorage.clear();
});

it("switches to a normal org session after clearing admin data and View as state", async () => {
  setImpersonationToken("old-view-as-token");
  setViewAsLatch("other-user", "brand");
  const user = { id: "fixture-user", portal_role: "org", status: "active" };
  (apiFetch as jest.Mock).mockResolvedValue({ data: { access_token: "test-session", user } });
  const { container } = renderWithProviders(<LoginButton />);
  act(() => container.querySelector("button")?.click());
  await flushPromises();
  // Mutation observer notifications run on a timer.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(apiFetch).toHaveBeenCalledWith("/api/auth/admin/test-org-login", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  expect(mockAcceptSession).toHaveBeenCalledWith(
    expect.objectContaining({ id: "fixture-user", portalRole: "org" }), "test-session",
  );
  expect(mockNavigate).toHaveBeenCalledWith("/org/browse", { replace: true });
  expect(getAccessToken()).toBeNull(); // acceptSession is mocked; the old admin bearer was cleared.
});

it("rejects and preserves existing state when access_token is missing", async () => {
  setImpersonationToken("old-view-as-token");
  setViewAsLatch("other-user", "brand");
  const user = { id: "fixture-user", portal_role: "org", status: "active" };
  (apiFetch as jest.Mock).mockResolvedValue({ data: { access_token: "", user } });
  const { container } = renderWithProviders(<LoginButton />);
  act(() => container.querySelector("button")?.click());
  await flushPromises();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.querySelector("button")?.getAttribute("data-error")).toBe("true");
  expect(mockAcceptSession).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(isImpersonating()).toBe(true);
  expect(peekViewAsLatch()).toMatchObject({ userId: "other-user", portalRole: "brand" });
});
