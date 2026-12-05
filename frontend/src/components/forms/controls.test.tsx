/**
 * Busy submit labels, generated field ids, and hint + aria-describedby merge.
 */
import { renderWithProviders as mount } from "../../testUtils";
import { Button, Notice, Select, TextArea, TextField } from "./controls";

describe("Button loading", () => {
  it("swaps in the busy label and stays disabled", () => {
    const view = mount(
      <Button loading loadingLabel="Signing in…">
        Sign in
      </Button>,
    );
    const button = view.container.querySelector("button");
    expect(button).toBeTruthy();
    expect(button!.disabled).toBe(true);
    expect(button!.getAttribute("aria-busy")).toBe("true");
    expect(button!.textContent).toBe("Signing in…");
  });

  it("keeps the idle label when a separate disabled reason is set", () => {
    const view = mount(<Button disabled>Submit application</Button>);
    const button = view.container.querySelector("button")!;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(button.textContent).toBe("Submit application");
  });
});

describe("field ids and hints", () => {
  it("links a generated id to the label and hint", () => {
    const view = mount(
      <TextField label="Email" hint="We'll send a verification link here." />,
    );
    const input = view.container.querySelector("input")!;
    const label = view.container.querySelector("label")!;
    const hint = view.container.querySelector("p")!;
    expect(input.id).toBeTruthy();
    expect(label.htmlFor).toBe(input.id);
    expect(hint.id).toBe(`${input.id}-hint`);
    expect(input.getAttribute("aria-describedby")).toBe(hint.id);
  });

  it("merges a caller aria-describedby with the hint", () => {
    const view = mount(
      <TextField
        label="School (.edu) email"
        hint="We'll send a verification link here."
        aria-describedby="org-apply-edu-email-error"
      />,
    );
    const input = view.container.querySelector("input")!;
    const hint = view.container.querySelector("p")!;
    expect(input.getAttribute("aria-describedby")).toBe(
      `${hint.id} org-apply-edu-email-error`,
    );
  });

  it("generates ids for Select and TextArea", () => {
    const view = mount(
      <div>
        <Select label="Organization type" hint="Pick the closest fit.">
          <option value="">Select a type</option>
        </Select>
        <TextArea label="Notes" hint="Optional context." />
      </div>,
    );
    const select = view.container.querySelector("select")!;
    const textarea = view.container.querySelector("textarea")!;
    const labels = view.container.querySelectorAll("label");
    expect(labels[0].htmlFor).toBe(select.id);
    expect(labels[1].htmlFor).toBe(textarea.id);
    expect(select.getAttribute("aria-describedby")).toBe(`${select.id}-hint`);
    expect(textarea.getAttribute("aria-describedby")).toBe(`${textarea.id}-hint`);
  });
});

describe("Notice icons", () => {
  it("aligns a custom icon with the first text line", () => {
    const view = mount(
      <Notice icon={<svg data-testid="notice-icon" />}>Short notice.</Notice>,
    );
    const icon = view.container.querySelector('[data-testid="notice-icon"]');
    expect(icon?.parentElement?.className).toContain("h-[1.25rem]");
    expect(icon?.parentElement?.className).toContain("items-center");
    expect(icon?.parentElement?.parentElement?.className).toContain("items-start");
  });

  it("renders a green wash and icon color when tone is success", () => {
    const view = mount(
      <Notice tone="success" icon={<svg data-testid="notice-icon" />}>
        Connected as @org · Business Account
      </Notice>,
    );
    const status = view.container.querySelector('[role="status"]');
    const icon = view.container.querySelector('[data-testid="notice-icon"]');
    expect(status?.className).toContain("border-[#4ade80]/30");
    expect(status?.className).toContain("bg-[#4ade80]/15");
    expect(icon?.parentElement?.className).toContain("text-[#4ade80]");
  });

  it("renders a danger notice as an alert with a heading and a dismiss control", () => {
    const onDismiss = jest.fn();
    const view = mount(
      <Notice
        tone="danger"
        title="Connection cancelled"
        onDismiss={onDismiss}
        dismissLabel="Dismiss connection error"
      >
        You can try connecting your account again.
      </Notice>,
    );
    const alert = view.container.querySelector('[role="alert"]');
    expect(alert?.className).toContain("border-buzz-dangerLine");
    expect(alert?.className).toContain("bg-buzz-dangerFaded");
    const heading = view.container.querySelector("p.font-medium")!;
    expect(heading.textContent).toBe("Connection cancelled");
    expect(heading.className).toContain("text-buzz-danger");
    view.container
      .querySelector<HTMLButtonElement>('[aria-label="Dismiss connection error"]')!
      .click();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("TextField prefix", () => {
  it("draws a static prefix inside the field and keeps the input labelled", () => {
    const view = mount(
      <TextField
        id="handle"
        label="TikTok handle"
        prefix="@"
        defaultValue="club"
        hint="Kept if you disconnect."
      />,
    );
    const input = view.container.querySelector<HTMLInputElement>("#handle")!;
    expect(input.value).toBe("club");
    expect(input.className).toContain("bg-transparent");
    // The prefix is decorative: the accessible name stays the label.
    expect(input.getAttribute("aria-describedby")).toBe("handle-hint");
    expect(view.container.textContent).toContain("@");
  });
});

describe("Button busy state", () => {
  it("draws a spinner alongside the busy label and keeps the accent on primary", () => {
    const view = mount(
      <Button loading loadingLabel="Opening TikTok…">
        Continue to TikTok
      </Button>,
    );
    const button = view.container.querySelector("button")!;
    const spinner = button.querySelector("svg")!;
    expect(button.textContent).toContain("Opening TikTok…");
    expect(spinner.getAttribute("class")).toContain("animate-spin");
    // Busy must read as working, not disabled: the spinner keeps the accent.
    expect(spinner.getAttribute("class")).toContain("text-accent");
  });

  it("leaves a ghost button's spinner on the inherited colour", () => {
    const view = mount(
      <Button variant="ghost" loading loadingLabel="Saving…">
        Save
      </Button>,
    );
    const spinner = view.container.querySelector("button svg")!;
    expect(spinner.getAttribute("class")).not.toContain("text-accent");
  });
});
