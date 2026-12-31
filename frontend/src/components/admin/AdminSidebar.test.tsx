/* eslint-disable testing-library/no-container -- The shared harness uses React DOM. */
import { act } from "react";
import AdminSidebar, { showAdminUiKitNav } from "./AdminSidebar";
import { renderWithProviders } from "../../testUtils";

const mockOverview = jest.fn();
const mockLogin = jest.fn();
const mockMutate = jest.fn();

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ logout: jest.fn() }),
}));
jest.mock("../../api/hooks/useAdminHooks", () => ({
  useAdminOverview: () => mockOverview(),
  useTestOrgLogin: () => mockLogin(),
}));

beforeEach(() => {
  mockOverview.mockReturnValue({ data: undefined });
  mockLogin.mockReturnValue({ mutate: mockMutate, isPending: false, isError: false });
  mockMutate.mockClear();
});

it.each([undefined, false])("hides test login unless server enables it (%s)", (enabled) => {
  mockOverview.mockReturnValue({ data: { queues: [], testOrgLoginEnabled: enabled } });
  const { container } = renderWithProviders(<AdminSidebar />);
  expect(container.textContent).not.toContain("Sign in as test org");
});

it("labels the staging session separately and submits without an identity selector", () => {
  mockOverview.mockReturnValue({ data: { queues: [], testOrgLoginEnabled: true } });
  const { container } = renderWithProviders(<AdminSidebar />);
  const button = Array.from(container.querySelectorAll("button")).find(
    (element) => element.textContent === "Sign in as test org",
  );
  expect(button).toBeDefined();
  expect(container.textContent).toContain("Staging · 15m org session");
  expect(container.textContent).toContain("Replaces your admin session.");
  expect(container.querySelector("input, select")).toBeNull();
  act(() => button?.click());
  expect(mockMutate).toHaveBeenCalledWith();
});

it("disables pending login and reports a failed login", () => {
  mockOverview.mockReturnValue({ data: { queues: [], testOrgLoginEnabled: true } });
  mockLogin.mockReturnValue({ mutate: mockMutate, isPending: true, isError: true });
  const { container } = renderWithProviders(<AdminSidebar />);
  const button = Array.from(container.querySelectorAll("button")).find(
    (element) => element.textContent === "Signing in…",
  );
  expect(button?.disabled).toBe(true);
  expect(container.textContent).toContain("Could not sign in as test org. Try again.");
});

describe("showAdminUiKitNav", () => {
  it("shows the link in development and when the app env is staging", () => {
    expect(showAdminUiKitNav("development", undefined)).toBe(true);
    expect(showAdminUiKitNav("production", "staging")).toBe(true);
    expect(showAdminUiKitNav("test", "staging")).toBe(true);
  });

  it("hides the link outside development when the app env is not staging", () => {
    expect(showAdminUiKitNav("production", undefined)).toBe(false);
    expect(showAdminUiKitNav("production", "production")).toBe(false);
    expect(showAdminUiKitNav("test", undefined)).toBe(false);
  });
});
