/**
 * BrandRequestDropPage — submits drop-requests shape and navigates to dashboard
 * (not /brand/drops/:id).
 */
import { act } from "react";
import { renderWithProviders } from "../../testUtils";
import { Route, Routes, useLocation } from "react-router-dom";
import { ApiError } from "../../api/errors";
import BrandRequestDropPage from "./BrandRequestDropPage";

const mockMutate = jest.fn();
const mockMutation = {
  mutate: (...args: unknown[]) => mockMutate(...args),
  isPending: false,
  isError: false,
  error: null as unknown,
};

jest.mock("../../api/hooks/useBrandHooks", () => ({
  useCreateBrandDropRequest: () => mockMutation,
}));

function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname}
      {location.hash}
    </div>
  );
}

describe("BrandRequestDropPage", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    mockMutate.mockReset();
    mockMutation.isPending = false;
    mockMutation.isError = false;
    mockMutation.error = null;
  });

  function renderPage() {
    container = renderWithProviders(
      <Routes>
        <Route path="/brand/requests/new" element={<BrandRequestDropPage />} />
        <Route
          path="/brand/dashboard"
          element={
            <div>
              Dashboard
              <LocationProbe />
            </div>
          }
        />
        <Route
          path="/brand/drops/:dropId"
          element={
            <div>
              Drop detail
              <LocationProbe />
            </div>
          }
        />
      </Routes>,
      { route: "/brand/requests/new" },
    ).container;
  }

  it("keeps the requested live date as a single-date picker", () => {
    renderPage();

    expect(container.querySelector("#targetDate-trigger")).toBeTruthy();
    expect(container.querySelector("#targetDate-end-trigger")).toBeNull();
    expect(container.querySelector('[name="targetDate"]')).toHaveProperty(
      "type",
      "date",
    );
  });

  it("submits message/notes to drop-requests and does not navigate to /brand/drops/", async () => {
    mockMutate.mockImplementation((_body, opts) => {
      opts?.onSuccess?.({
        id: "req-1",
        brandId: "b-1",
        message: "Spring campus push",
        notes: "Prefer southeast",
        status: "received",
        convertedDropId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    renderPage();

    const message = container.querySelector("#message") as HTMLTextAreaElement;
    const product = container.querySelector("#product") as HTMLTextAreaElement;
    const title = container.querySelector("#title") as HTMLInputElement;
    const notes = container.querySelector("#notes") as HTMLTextAreaElement;
    const form = container.querySelector("form") as HTMLFormElement;
    expect(message).toBeTruthy();
    expect(product).toBeTruthy();
    expect(notes).toBeTruthy();
    expect(container.textContent).toContain("What happens next");
    expect(container.textContent).not.toContain("Live preview");

    const link = container.querySelector(
      'input[type="radio"][value="link"]',
    ) as HTMLInputElement;

    await act(async () => {
      message.value = "Spring campus push";
      product.value = "Cans of cold brew";
      title.value = "Spring push";
      notes.value = "Prefer southeast";
      link.click();
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(mockMutate).toHaveBeenCalledTimes(1);
    expect(mockMutate.mock.calls[0][0]).toEqual({
      message: "Spring campus push",
      product: "Cans of cold brew",
      title: "Spring push",
      notes: "Prefer southeast",
      fulfillmentIntent: "link",
    });

    await act(async () => {
      await Promise.resolve();
    });

    const locationEl = container.querySelector('[data-testid="location"]');
    expect(locationEl?.textContent).toContain("/brand/dashboard");
    expect(locationEl?.textContent).not.toContain("/brand/drops/");
  });

  it("rejects a hashtag that is not letters, numbers, or underscores", async () => {
    renderPage();
    const message = container.querySelector("#message") as HTMLTextAreaElement;
    const product = container.querySelector("#product") as HTMLTextAreaElement;
    const hashtag = container.querySelector("#campaignHashtag") as HTMLInputElement;
    const form = container.querySelector("form") as HTMLFormElement;
    const physical = container.querySelector(
      'input[type="radio"][value="physical"]',
    ) as HTMLInputElement;

    await act(async () => {
      message.value = "Spring campus push";
      product.value = "Cans of cold brew";
      hashtag.value = "fall brew!";
      physical.click();
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(mockMutate).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "Use 1–100 letters, numbers, or underscores",
    );
    expect(container.textContent).toContain("Dates are UTC.");
  });

  it("shows a field error from server validation instead of the envelope message", () => {
    mockMutation.isError = true;
    mockMutation.error = new ApiError(
      "VALIDATION_ERROR",
      "Request validation failed.",
      422,
      {
        errors: [
          {
            loc: ["body", "campaignHashtag"],
            msg: "campaignHashtag must be 1-100 letters, numbers, or underscores",
          },
        ],
      },
    );
    renderPage();
    expect(container.textContent).toContain(
      "campaignHashtag must be 1-100 letters, numbers, or underscores",
    );
    expect(container.textContent).not.toContain("Request validation failed.");
  });

  it("renders five fulfillment choices and blocks submit until one is chosen", async () => {
    renderPage();
    const radios = container.querySelectorAll('input[type="radio"]');
    expect(radios).toHaveLength(5);
    expect(container.textContent).toContain("How will it reach orgs?");
    expect(container.textContent).toContain("Physical product");
    expect(container.textContent).toContain("Referral code");
    expect(container.textContent).toContain("Referral link");
    expect(container.textContent).toContain("Instructions");
    expect(container.textContent).toContain("Not sure yet");
    expect(container.textContent).toContain(
      "BUZZ ships product to each accepted organization.",
    );
    expect(container.textContent).toContain("We'll work it out on the call.");
    expect(container.textContent).toContain("Not sure yet counts as an answer.");

    const message = container.querySelector("#message") as HTMLTextAreaElement;
    const product = container.querySelector("#product") as HTMLTextAreaElement;
    const form = container.querySelector("form") as HTMLFormElement;
    await act(async () => {
      message.value = "Spring campus push";
      product.value = "Cans of cold brew";
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mockMutate).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Choose how it will reach organizations.");
    expect(container.textContent).toContain(
      "how it will reach organizations.",
    );
  });

  it("shows a server error on the fulfillment choice", () => {
    mockMutation.isError = true;
    mockMutation.error = new ApiError(
      "VALIDATION_ERROR",
      "Request validation failed.",
      422,
      {
        errors: [
          {
            loc: ["body", "fulfillmentIntent"],
            msg: "Input should be 'physical', 'code', 'link', 'instructions' or 'unsure'",
          },
        ],
      },
    );
    renderPage();
    expect(container.textContent).toContain(
      "Input should be 'physical', 'code', 'link', 'instructions' or 'unsure'",
    );
    expect(container.textContent).not.toContain("Request validation failed.");
  });
});
