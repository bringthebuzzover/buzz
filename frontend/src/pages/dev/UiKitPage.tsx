/**
 * Primitive gallery: every shared control, surface, tone and type rank in one
 * scrollable page, including the states that are hard to reach in the product
 * (disabled, error, empty, loading).
 *
 * It exists so the revamp can be reviewed and regression-shot in a single
 * screenshot instead of hunting states across 40 routes. `AppRoot` mounts it
 * at `/admin/ui-kit` behind the admin PortalGuard in every build. There is no
 * public link; guests are sent to admin login.
 */
import { useState } from "react";
import { Card, CardHeader } from "../../components/ui/Card";
import { Badge, Chip } from "../../components/ui/Chip";
import { StatePanel } from "../../components/ui/StatePanel";
import { EmptyState, Loader } from "../../components/ui/EmptyState";
import { Modal, ModalActions } from "../../components/ui/Modal";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { PageHeader } from "../../components/ui/PageHeader";
import { Tabs } from "../../components/ui/Tabs";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Table, TBody, Td, Th, THead, Tr } from "../../components/ui/Table";
import { Toast } from "../../components/ui/Toast";
import { Toggle } from "../../components/ui/Toggle";
import { BeeMark, Logo } from "../../components/ui/BrandMark";
import {
  Banner,
  Button,
  Calendar,
  Checkbox,
  DatePicker,
  DateRangePicker,
  DateTimeField,
  DateTimePicker,
  ErrorBanner,
  LinkButton,
  Radio,
  Select,
  SuccessBanner,
  TextArea,
  TextField,
  TimePicker,
  WarningBanner,
} from "../../components/forms/controls";
import { MOTION } from "../../theme/motion";
import { GAP, PAD, STACK, SURFACE, TEXT, TONE } from "../../theme/tokens";
import { cx } from "../../theme/shells";
import {
  FilterChips,
  FilterMultiSelect,
  FilterSelect,
  Pill,
  StatusPill,
} from "../../components/admin/AdminPrimitives";

const TONES = ["neutral", "success", "warn", "danger"] as const;
const SURFACES = ["card", "cardFlat", "cardWarm", "panel", "tile", "stat", "inset", "modal"] as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={STACK.default}>
      <h2 className={TEXT.h2}>{title}</h2>
      {children}
    </section>
  );
}

export default function UiKitPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [checked, setChecked] = useState(true);
  const [toggled, setToggled] = useState(true);
  const [tab, setTab] = useState<"config" | "applicants">("config");
  const [range, setRange] = useState<"week" | "month" | "year">("month");
  const [toast, setToast] = useState(false);
  const [kAccount, setKAccount] = useState<string | null>(null);
  const [kStatus, setKStatus] = useState<string | null>("pending");
  const [kCategories, setKCategories] = useState<string[]>([]);

  return (
    <div className={STACK.section}>
      <header>
        <h1 className={TEXT.h1}>UI kit</h1>
        <p className={cx(TEXT.meta, "mt-1")}>
          Every shared primitive and state. Admin-only — not linked from the
          public site.
        </p>
      </header>

      <Section title="Type scale">
        <Card className={STACK.tight}>
          <p className={TEXT.display}>Display — hero only</p>
          <p className={TEXT.h1}>Heading 1 — page title</p>
          <p className={TEXT.h2}>Heading 2 — section</p>
          <p className={TEXT.h3}>Heading 3 — card title</p>
          <p className={TEXT.bodyLong}>Body long — legal and marketing prose.</p>
          <p className={TEXT.body}>Body — dense product copy.</p>
          <p className={TEXT.meta}>Meta — supporting, always quieter.</p>
          <p className={TEXT.micro}>Micro — eyebrow and chip</p>
          <p className={TEXT.metric}>1,284</p>
        </Card>
      </Section>

      <Section title="Surfaces">
        <div className={cx("grid sm:grid-cols-3", GAP.default)}>
          {SURFACES.map((kind) => (
            <div key={kind} className={cx(SURFACE[kind], PAD.default)}>
              <p className={TEXT.body}>{kind}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <Card className={STACK.default}>
          <div className={cx("flex flex-wrap items-center", GAP.tight)}>
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
          </div>
          <div className={cx("flex flex-wrap items-center", GAP.tight)}>
            <Button>Default</Button>
            <Button size="compact">Compact</Button>
            <Button size="field">Field</Button>
          </div>
          <div className={cx("flex flex-wrap items-center", GAP.tight)}>
            <Button disabled>Primary disabled</Button>
            <Button variant="outline" disabled>
              Outline disabled
            </Button>
            <Button variant="ghost" disabled>
              Ghost disabled
            </Button>
          </div>
          <div className={cx("flex flex-wrap items-center", GAP.tight)}>
            <LinkButton to="/admin/ui-kit">Link button</LinkButton>
            <LinkButton to="/admin/ui-kit" variant="outline">
              Link outline
            </LinkButton>
          </div>
          <Button fullWidth>Full width</Button>
        </Card>
      </Section>

      <Section title="Controls — default size">
        <Card className={STACK.default}>
          <TextField id="k-text" label="Text field" placeholder="Placeholder" hint="We'll send a verification link here." />
          <TextField id="k-err" label="With error" defaultValue="not-an-email" error="Enter a valid email." />
          <TextField id="k-text-d" label="Disabled" placeholder="Disabled" disabled />
          <Select id="k-select" label="Select" defaultValue="a">
            <option value="a">Option A</option>
            <option value="b">Option B</option>
          </Select>
          <TextArea id="k-area" label="Text area" rows={3} placeholder="No resize grabber" />
          <TextField id="k-num" label="Number (no spinners)" type="number" defaultValue={12} />
          <Checkbox
            label="Checkbox — ours, not the OS widget"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <Checkbox label="Checkbox disabled" disabled />
          <Radio name="k-radio" value="a" label="Radio option" defaultChecked />
          <div className={cx("flex items-end", GAP.tight)}>
            <TextField id="k-field" label="Inline with a field button" />
            <Button size="field">Continue</Button>
          </div>
          <div className="flex items-center gap-3">
            <Toggle checked={toggled} onChange={setToggled} label="Notify me" />
            <span className={TEXT.body}>{toggled ? "On" : "Off"}</span>
          </div>
        </Card>
      </Section>

      <Section title="Controls — compact size">
        <Card kind="panel" className={STACK.default}>
          <TextField id="k-text-c" label="Text field" size="compact" placeholder="Compact" />
          <Select id="k-select-c" label="Select" size="compact" defaultValue="a">
            <option value="a">Option A</option>
          </Select>
          <DateTimeField id="k-dt" label="Date and time" />
          <TextArea id="k-area-c" label="Text area" size="compact" rows={2} />
          {/* Height contract: a compact field and a compact button must line up. */}
          <div className={cx("flex items-end", GAP.tight)}>
            <TextField id="k-inline" label="Inline with button" size="compact" />
            <Button size="compact">Save</Button>
          </div>
        </Card>
      </Section>

      <Section title="Calendar & Time Pickers (Glass Aesthetic)">
        <Card kind="panel" className={STACK.group}>
          <p className="text-sm text-muted">
            One stack, three layers. <code>CalendarGrid</code> and{" "}
            <code>TimeList</code> are the primitives; <code>Calendar</code> /{" "}
            <code>TimePicker</code> add footers; <code>DatePicker</code>,{" "}
            <code>DateTimePicker</code> and <code>DateRangePicker</code> add the
            glass field and popover.
          </p>

          {/* Layer 1 — primitives, inline. */}
          <div>
            <div className="mb-3 text-buzzLabel font-medium uppercase tracking-wider text-muted">
              Layer 1 — Primitives (inline)
            </div>
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="w-fit rounded-buzzModal border border-line p-4 buzz-glass-surface">
                <Calendar />
              </div>
              <div className="w-fit rounded-buzzModal border border-line p-4 buzz-glass-surface">
                <TimePicker value="14:30" />
              </div>
            </div>
          </div>

          {/* Layer 2 — date and date+time fields. */}
          <div className="border-t border-line pt-6">
            <div className="mb-3 text-buzzLabel font-medium uppercase tracking-wider text-muted">
              Layer 2 — Date, and Date + Time
            </div>
            <div className="grid gap-6 sm:grid-cols-2">
              <DatePicker
                id="k-dp-showcase"
                label="Date only"
                defaultValue="2026-11-24"
                hint="Click to open the glass calendar"
              />
              <DateTimePicker
                id="k-dtp-showcase"
                label="Date and time"
                defaultValue="2026-11-24T14:30"
                hint="Calendar and clock in one panel"
              />
            </div>
          </div>

          {/* Layer 3 — the range extension. */}
          <div className="border-t border-line pt-6">
            <div className="mb-3 text-buzzLabel font-medium uppercase tracking-wider text-muted">
              Layer 3 — Date and time range
            </div>
            <div className="grid gap-6 sm:grid-cols-2">
              <DateRangePicker
                id="k-drp-showcase"
                label="Application window"
                defaultValue={{
                  start: "2026-11-19T09:00",
                  end: "2026-11-30T23:45",
                }}
                hint="Single month, two endpoints, Apply · N days"
              />
            </div>
          </div>
        </Card>
      </Section>

      <Section title="Banners">
        <div className={STACK.tight}>
          <ErrorBanner>Error banner — centered, role=alert.</ErrorBanner>
          <SuccessBanner>Success banner.</SuccessBanner>
          <WarningBanner>Warning banner.</WarningBanner>
          <Banner tone="neutral">Neutral banner.</Banner>
        </div>
      </Section>

      <Section title="Chips and tones">
        <Card className={STACK.default}>
          <div className={cx("flex flex-wrap items-center", GAP.tight)}>
            {TONES.map((tone) => (
              <Chip key={tone} tone={tone}>
                {tone}
              </Chip>
            ))}
            <Chip accent>Brand accent</Chip>
            <Badge>Open</Badge>
            <Badge tone="success">Done</Badge>
            <Chip tone="neutral">A Very Long Brand Name That Must Not Wrap</Chip>
            <span className="relative inline-flex h-16 w-40 items-start overflow-hidden rounded-buzzMedia bg-buzz-greyMedia">
              <Chip onMedia className="absolute left-2 top-2">
                Closed
              </Chip>
            </span>
          </div>
          <div className={cx("grid sm:grid-cols-4", GAP.tight)}>
            {TONES.map((tone) => (
              <div key={tone} className={cx("rounded-buzzControl border", PAD.tight, TONE[tone])}>
                <p className={TEXT.body}>{tone}</p>
              </div>
            ))}
          </div>
        </Card>
      </Section>

      <Section title="Filters and admin pills">
        <Card className={STACK.group}>
          <div>
            <p className={cx(TEXT.micro, "mb-2 text-quiet")}>FilterSelect — the trigger names the choice, or the dimension when unfiltered.</p>
            <div className={cx("flex flex-wrap items-center", GAP.tight)}>
              <FilterSelect
                label="Account"
                options={[
                  { value: null, label: "All accounts" },
                  { value: "organization", label: "Organizations" },
                  { value: "brand", label: "Brands" },
                ]}
                value={kAccount}
                onChange={setKAccount}
              />
              <FilterSelect
                label="Status"
                options={[
                  { value: null, label: "All" },
                  { value: "pending", label: "Pending" },
                  { value: "approved", label: "Approved" },
                ]}
                value={kStatus}
                onChange={setKStatus}
              />
            </div>
          </div>
          <div>
            <p className={cx(TEXT.micro, "mb-2 text-quiet")}>FilterChips — every value visible, for two or three options.</p>
            <FilterChips
              options={[
                { value: null, label: "All" },
                { value: "pending", label: "Pending" },
                { value: "approved", label: "Approved" },
              ]}
              active={kStatus}
              basePath="/admin/ui-kit"
              param="status"
            />
          </div>
          <div>
            <p className={cx(TEXT.micro, "mb-2 text-quiet")}>FilterMultiSelect — combinable dimensions.</p>
            <FilterMultiSelect
              label="Category"
              options={[
                { value: "sports", label: "Sports" },
                { value: "greek", label: "Greek life" },
                { value: "arts", label: "Arts" },
              ]}
              selected={kCategories}
              onChange={setKCategories}
            />
          </div>
          <div>
            <p className={cx(TEXT.micro, "mb-2 text-quiet")}>Pills — `strong` is the accent fill for a badge on a warm surface.</p>
            <div className={cx("flex flex-wrap items-center", GAP.tight)}>
              <Pill>neutral</Pill>
              <Pill tone="good">approved</Pill>
              <Pill tone="warn">pending</Pill>
              <Pill tone="bad">denied</Pill>
              <Pill tone="strong">pending on warm</Pill>
              <StatusPill status="active" />
            </div>
          </div>
        </Card>
      </Section>

      <Section title="State panels">
        <div className={STACK.tight}>
          <StatePanel>Loading drops…</StatePanel>
          <StatePanel title="No drops yet">Check back when a brand posts one.</StatePanel>
          <StatePanel tone="danger" title="Could not load">
            Something went wrong. Please try again.
          </StatePanel>
        </div>
      </Section>

      <Section title="Spacing rhythm">
        <Card className={STACK.default}>
          {(["tight", "default", "group", "section"] as const).map((step) => (
            <div key={step}>
              <p className={TEXT.micro}>{step}</p>
              <div className={cx("flex", GAP[step])}>
                <span className="h-8 w-8 rounded-buzzControl bg-buzz-butter" />
                <span className="h-8 w-8 rounded-buzzControl bg-buzz-butter" />
                <span className="h-8 w-8 rounded-buzzControl bg-buzz-butter" />
              </div>
            </div>
          ))}
        </Card>
      </Section>

      <Section title="Card header">
        <Card>
          <CardHeader
            title="Card title"
            description="Supporting line, capped to a readable measure so it cannot run the full width of a wide screen."
            actions={<Button size="compact">Action</Button>}
          />
          <p className={TEXT.body}>Card body.</p>
        </Card>
      </Section>

      <Section title="Page header, tabs, table">
        <PageHeader
          kicker="Organization Portal"
          title="Browse campaigns"
          description="Browse open and upcoming drops from the brands in our network."
        />
        <Tabs
          label="Drop"
          tabs={[
            { id: "config", label: "Config" },
            { id: "applicants", label: "Applicants" },
          ]}
          value={tab}
          onChange={setTab}
        />
        <SegmentedControl
          label="Chart range"
          options={[
            { id: "week", label: "Week" },
            { id: "month", label: "Month" },
            { id: "year", label: "Year" },
          ]}
          value={range}
          onChange={setRange}
        />
        <Table>
          <THead>
            <Tr>
              <Th>Organization</Th>
              <Th>Handle</Th>
            </Tr>
          </THead>
          <TBody>
            <Tr>
              <Td>Sample Org</Td>
              <Td muted>@sampleorg</Td>
            </Tr>
          </TBody>
        </Table>
      </Section>

      <Section title="Empty, loader, marks">
        <EmptyState title="Nothing here yet" action={<Button size="compact">Refresh</Button>}>
          Support
        </EmptyState>
        <Loader />
        <div className={cx("flex items-center", GAP.default)}>
          <Logo />
          <BeeMark className={MOTION.float} />
        </div>
      </Section>

      <Section title="Toast and confirm">
        <div className={cx("flex flex-wrap", GAP.tight)}>
          <Button type="button" variant="secondary" onClick={() => setToast(true)}>
            Show toast
          </Button>
          <Button type="button" variant="outline" onClick={() => setConfirmOpen(true)}>
            Type to confirm
          </Button>
        </div>
        {toast ? (
          <Toast tone="warn" onDismiss={() => setToast(false)}>
            Saved. This toast is local to the kit.
          </Toast>
        ) : null}
        {confirmOpen ? (
          <ConfirmDialog
            title="Erase this brand"
            description="This cannot be undone."
            expected="erase"
            confirmLabel="Erase"
            destructive
            onClose={() => setConfirmOpen(false)}
            onConfirm={() => setConfirmOpen(false)}
          />
        ) : null}
      </Section>

      <Section title="Modal">
        <Button onClick={() => setModalOpen(true)}>Open modal</Button>
        {modalOpen && (
          <Modal
            onClose={() => setModalOpen(false)}
            title="Modal title"
            description="Escape closes, focus is trapped, the page behind cannot scroll."
          >
            <p className={TEXT.body}>Modal body content.</p>
            <ModalActions onCancel={() => setModalOpen(false)}>
              <Button type="button" onClick={() => setModalOpen(false)}>
                Done
              </Button>
            </ModalActions>
          </Modal>
        )}
      </Section>
    </div>
  );
}
