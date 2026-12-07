/**
 * Changes queue filters: three dropdowns on one row that write the URL, so the
 * same filter survives a reload and a shared link.
 */
import { act } from "react";
import { useLocation } from "react-router-dom";
import { renderWithProviders } from "../../testUtils";

import AdminIgChangeRequestsPage from "./AdminIgChangeRequestsPage";

const igRequests = [
  {
    id: "req-org",
    orgId: "org-1",
    userId: "user-1",
    orgName: "Berkeley Rowing Club",
    currentHandle: "buzzstg_org1",
    requestedHandle: "buzzstg_org1_new",
    status: "pending",
    reason: "Rebrand.",
    createdAt: 1_800_000_000_000,
    kind: "rename",
  },
];

const brandRequests = [
  {
    id: "req-brand",
    brandId: "brand-1",
    brandName: "Staging Test Brand 1",
    currentHandle: "buzzstg_brand1",
    requestedHandle: "buzzstg_brand1_new",
    status: "approved",
    reason: "Typo.",
    createdAt: 1_800_000_100_000,
    userId: "user-2",
  },
];

const addressRequests = [
  {
    id: "req-address",
    orgId: "org-1",
    requesterUserId: "user-1",
    orgName: "Berkeley Rowing Club",
    currentAddress: null,
    requestedAddress: null,
    status: "denied",
    reason: "Moved.",
    createdAt: 1_800_000_200_000,
  },
];

const mockIg = jest.fn();
const mockBrand = jest.fn();
const mockAddress = jest.fn();

/** Mirrors the real hooks: `status` narrows the list the server would return. */
const byStatus = (rows: Array<{ status: string }>, status?: string) =>
  status ? rows.filter((row) => row.status === status) : rows;

jest.mock("../../api/hooks/useAdminHooks", () => ({
  useAdminIgChangeRequests: (status?: string) => {
    mockIg(status);
    return { data: byStatus(igRequests, status), isPending: false, isError: false };
  },
  useAdminBrandIgChangeRequests: (status?: string) => {
    mockBrand(status);
    return { data: byStatus(brandRequests, status), isPending: false, isError: false };
  },
  useAdminShippingChangeRequests: (status?: string) => {
    mockAddress(status);
    return { data: byStatus(addressRequests, status), isPending: false, isError: false };
  },
}));

function CurrentLocation() {
  const location = useLocation();
  return <output>{location.search}</output>;
}

function triggers(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]'),
  );
}

function pickOption(container: HTMLElement, label: string) {
  const option = Array.from(
    container.querySelectorAll<HTMLButtonElement>("[role='option']"),
  ).find((el) => el.textContent === label);
  if (!option) throw new Error(`no option "${label}"`);
  act(() => option.click());
}

function rows(container: HTMLElement) {
  return Array.from(container.querySelectorAll("tbody tr")).map(
    (row) => row.querySelector("td")?.textContent ?? "",
  );
}

it("puts every filter on one row as a dropdown, not a chip per value", () => {
  const { container } = renderWithProviders(<AdminIgChangeRequestsPage />);
  const buttons = triggers(container);

  expect(buttons.map((b) => b.textContent)).toEqual(["Account", "Change", "Status"]);
  // One row: identical top offset for all three.
  const tops = new Set(
    buttons.map((b) => Math.round(b.getBoundingClientRect().top)),
  );
  expect(tops.size).toBe(1);
  // The old chip-per-value rows are gone.
  expect(container.textContent).not.toContain("Organizations and brands");
  expect(container.textContent).not.toContain("All changes");
});

it("writes the picked value to the URL and refetches with it", () => {
  const { container } = renderWithProviders(
    <><AdminIgChangeRequestsPage /><CurrentLocation /></>,
    { route: "/admin/changes" },
  );

  act(() => triggers(container)[2].click());
  pickOption(container, "Pending");

  expect(container.querySelector("output")?.textContent).toBe("?status=pending");
  expect(mockIg).toHaveBeenLastCalledWith("pending");
  // Only the pending org ticket survives.
  expect(rows(container)).toEqual(["Berkeley Rowing Club"]);
});

it("names the current choice on the trigger", () => {
  const { container } = renderWithProviders(<AdminIgChangeRequestsPage />, {
    route: "/admin/changes?status=approved",
  });
  expect(triggers(container)[2].textContent).toBe("Approved");
});

it("keeps the other dimensions when one changes", () => {
  const { container } = renderWithProviders(
    <><AdminIgChangeRequestsPage /><CurrentLocation /></>,
    { route: "/admin/changes?account=brand" },
  );

  act(() => triggers(container)[2].click());
  pickOption(container, "Approved");

  const search = container.querySelector("output")?.textContent ?? "";
  expect(new URLSearchParams(search).get("account")).toBe("brand");
  expect(new URLSearchParams(search).get("status")).toBe("approved");
});

it("clears a dimension when its 'all' option is picked", () => {
  const { container } = renderWithProviders(
    <><AdminIgChangeRequestsPage /><CurrentLocation /></>,
    { route: "/admin/changes?status=pending" },
  );

  act(() => triggers(container)[2].click());
  pickOption(container, "All");

  expect(container.querySelector("output")?.textContent).toBe("");
});

it("marks the phone card for a pending request and leaves approved quiet", () => {
  const { container } = renderWithProviders(<AdminIgChangeRequestsPage />);
  const cards = Array.from(container.querySelectorAll("[data-change-card]"));
  expect(cards).toHaveLength(3);

  // Berkeley Rowing Club has two requests (Instagram pending, address denied),
  // so select by the status inside the card, not by the name.
  const withStatus = (status: string) =>
    cards.filter((card) =>
      card.querySelector("[data-change-card-status]")?.textContent === status,
    );
  const [pendingCard] = withStatus("pending");
  const [approvedCard] = withStatus("approved");
  expect(pendingCard.className).toContain("border-buzz-yellowLine");
  expect(approvedCard.className).not.toContain("border-buzz-yellowLine");
});

it("labels the phone card columns and links the chevron to the request", () => {
  const { container } = renderWithProviders(<AdminIgChangeRequestsPage />);
  const card = container.querySelector("[data-change-card]") as HTMLElement;

  // The card spells its own column names; the table header is desktop-only.
  expect(card.textContent).toContain("Change");
  expect(card.textContent).toContain("Created");
  const open = card.querySelector('a[aria-label^="Open request"]');
  expect(open?.getAttribute("href")).toMatch(/^\/admin\/changes\/(ig|address)\//);
});

it("moves through the options with the arrow keys and picks with Enter", () => {
  const { container } = renderWithProviders(
    <><AdminIgChangeRequestsPage /><CurrentLocation /></>,
    { route: "/admin/changes" },
  );

  const trigger = triggers(container)[2];
  act(() => trigger.click());
  // Focus stays on the trigger; keys are dispatched at the focused element.
  trigger.focus();
  // Opens on the current choice ("All"), so one ArrowDown lands on "Pending".
  act(() => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  act(() => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });

  expect(container.querySelector("output")?.textContent).toBe("?status=pending");
});

it("closes on Escape and returns focus to the trigger", () => {
  const { container } = renderWithProviders(<AdminIgChangeRequestsPage />);
  const trigger = triggers(container)[2];
  act(() => trigger.click());
  expect(container.querySelector("[role='listbox']")).not.toBeNull();

  act(() => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });

  expect(container.querySelector("[role='listbox']")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
