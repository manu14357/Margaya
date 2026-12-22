import { TriangleAlert } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SearchSelect,
  SitePicker,
  stateOf,
} from "@/components/inventory/pickers";
import { MemberPicker } from "@/components/people/person-picker";
import { WorkOrderPicker } from "@/components/production/work-order-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CheckOutInput, Tool, ToolStatus } from "@/fetchers/tool/tools";
import {
  useCheckInTool,
  useCheckOutTool,
  useCreateTool,
  useUpdateTool,
} from "@/hooks/mutations/tool/use-tool-mutations";
import { useItems } from "@/hooks/queries/item/use-items";
import { useGauges } from "@/hooks/queries/quality/use-quality";
import { useContractorOptions } from "@/hooks/queries/tool/use-tools";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { fromLocalInput } from "@/lib/maintenance/datetime";
import { toast } from "@/lib/toast";
import { errorText, OptionSelect } from "./maintenance-common";

// The tool crib's dialogs and small shared pieces: the tool form, check out,
// check in, and the state and status badges.

type HolderKind = CheckOutInput["holderKind"];

export function useToolLabels() {
  const { t } = useTranslation();
  return {
    status: {
      active: t("maintenance:tools.status.active"),
      lost: t("maintenance:tools.status.lost"),
      retired: t("maintenance:tools.status.retired"),
    } satisfies Record<ToolStatus, string>,
    holderKind: {
      member: t("maintenance:tools.holderKind.member"),
      contractor: t("maintenance:tools.holderKind.contractor"),
      work_order: t("maintenance:tools.holderKind.workOrder"),
    } satisfies Record<HolderKind, string>,
  };
}

/** In, out or overdue; lost and retired tools show their status instead. */
export function ToolStateBadge({
  tool,
}: {
  tool: Pick<Tool, "state" | "status">;
}) {
  const { t } = useTranslation();
  const labels = useToolLabels();
  if (tool.status !== "active" && tool.state === "in") {
    return <Badge variant="secondary">{labels.status[tool.status]}</Badge>;
  }
  if (tool.state === "overdue") {
    return (
      <Badge variant="outline" className="gap-1 font-medium">
        <TriangleAlert
          aria-hidden
          className="size-3 text-(--priority-urgent)"
        />
        {t("maintenance:tools.state.overdue")}
      </Badge>
    );
  }
  if (tool.state === "out") {
    return (
      <Badge variant="outline" className="gap-1.5 font-medium">
        <span
          aria-hidden
          className="size-1.5 rounded-full bg-(--status-started)"
        />
        {t("maintenance:tools.state.out")}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className="size-1.5 rounded-full bg-(--status-completed)"
      />
      {t("maintenance:tools.state.in")}
    </Badge>
  );
}

/** Who holds a checkout; a work order in a hidden project has no name. */
export function useHolderName() {
  const { t } = useTranslation();
  return (holder: { name: string | null }) =>
    holder.name ?? t("maintenance:tools.hiddenHolder");
}

// ---------------------------------------------------------------------------
// Pickers

type Ref = { id: string; number: string; name: string };

function ToolItemPicker({
  workspaceId,
  id,
  value,
  initial,
  onChange,
}: {
  workspaceId: string;
  id: string;
  value: string | null;
  initial: Ref | null;
  onChange: (item: Ref | null) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useItems(
    workspaceId,
    { kind: "tool", limit: 25, ...(q ? { q } : {}) },
    open,
  );
  const options: Ref[] = (list.data?.items ?? []).map((item) => ({
    id: item.id,
    number: item.number,
    name: item.name,
  }));
  return (
    <SearchSelect<Ref>
      id={id}
      value={value}
      chosen={options.find((one) => one.id === value) ?? initial}
      options={options}
      state={open ? stateOf(list) : "ready"}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={onChange}
      text={(one) => `${one.number} · ${one.name}`}
      row={(one) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{one.name}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground">
            {one.number}
          </span>
        </span>
      )}
      placeholder={t("maintenance:tools.pickers.item")}
      searchLabel={t("maintenance:tools.pickers.itemSearch")}
      emptyText={
        q
          ? t("maintenance:tools.pickers.noMatch")
          : t("maintenance:tools.pickers.itemEmpty")
      }
      noneLabel={t("maintenance:tools.noItem")}
    />
  );
}

function GaugePicker({
  workspaceId,
  id,
  value,
  initial,
  onChange,
}: {
  workspaceId: string;
  id: string;
  value: string | null;
  initial: Ref | null;
  onChange: (gauge: Ref | null) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useGauges(workspaceId, q ? { q } : {}, open);
  const options: Ref[] = (list.data?.gauges ?? []).map((gauge) => ({
    id: gauge.registerItemId,
    number: gauge.number,
    name: gauge.name,
  }));
  return (
    <SearchSelect<Ref>
      id={id}
      value={value}
      chosen={options.find((one) => one.id === value) ?? initial}
      options={options}
      state={open ? stateOf(list) : "ready"}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={onChange}
      text={(one) => `${one.number} · ${one.name}`}
      row={(one) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{one.name}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground">
            {one.number}
          </span>
        </span>
      )}
      placeholder={t("maintenance:tools.pickers.gauge")}
      searchLabel={t("maintenance:tools.pickers.gaugeSearch")}
      emptyText={
        q
          ? t("maintenance:tools.pickers.noMatch")
          : t("maintenance:tools.pickers.gaugeEmpty")
      }
      noneLabel={t("maintenance:tools.noGauge")}
    />
  );
}

type ContractorRef = { id: string; name: string; company: string | null };

function ContractorPicker({
  workspaceId,
  id,
  value,
  onChange,
}: {
  workspaceId: string;
  id: string;
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<ContractorRef | null>(null);
  const q = useDeferredValue(search.trim());
  const list = useContractorOptions(workspaceId, q, true);
  const options: ContractorRef[] = (list.data ?? []).map((one) => ({
    id: one.id,
    name: one.name,
    company: one.company,
  }));
  return (
    <SearchSelect<ContractorRef>
      id={id}
      value={value}
      chosen={options.find((one) => one.id === value) ?? chosen}
      options={options}
      state={stateOf(list)}
      onOpenChange={() => {}}
      search={search}
      onSearchChange={setSearch}
      onSelect={(one) => {
        setChosen(one);
        onChange(one?.id ?? null);
      }}
      text={(one) => one.name}
      row={(one) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{one.name}</span>
          {one.company && (
            <span className="truncate text-[11px] text-muted-foreground">
              {one.company}
            </span>
          )}
        </span>
      )}
      placeholder={t("maintenance:tools.pickers.contractor")}
      searchLabel={t("maintenance:tools.pickers.contractorSearch")}
      emptyText={
        q
          ? t("maintenance:tools.pickers.noMatch")
          : t("maintenance:tools.pickers.contractorEmpty")
      }
    />
  );
}

// ---------------------------------------------------------------------------
// Add or edit a tool

type FormState = {
  name: string;
  serialNumber: string;
  item: Ref | null;
  gauge: Ref | null;
  siteId: string | null;
  location: string;
  notes: string;
  lifeLimit: string;
};

const MAX_TOOL_LIFE = 100_000_000;

function initialForm(tool: Tool | null | undefined): FormState {
  return {
    name: tool?.name ?? "",
    serialNumber: tool?.serialNumber ?? "",
    item: tool?.item ?? null,
    gauge: tool?.gauge
      ? { id: tool.gauge.id, number: tool.gauge.number, name: tool.gauge.name }
      : null,
    siteId: tool?.site?.id ?? null,
    location: tool?.location ?? "",
    notes: tool?.notes ?? "",
    lifeLimit: tool?.life.limit != null ? String(tool.life.limit) : "",
  };
}

export function ToolFormDialog({
  workspaceId,
  tool,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  tool?: Tool | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const { canReadItems, canReadGauges } = useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  const create = useCreateTool(workspaceId);
  const update = useUpdateTool();
  const [form, setForm] = useState<FormState>(() => initialForm(tool));
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initialForm(tool));
      setError(null);
    }
  }
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  // A picker shows only when its list can load; a link already set stays
  // visible as text so editing never drops it silently.
  const showItems = canReadItems() && apps.isEnabled("items");
  const showGauges = canReadGauges() && apps.isEnabled("quality");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const limitText = form.lifeLimit.trim();
    const lifeLimit = limitText === "" ? null : Number(limitText);
    if (
      lifeLimit !== null &&
      (!Number.isInteger(lifeLimit) ||
        lifeLimit < 1 ||
        lifeLimit > MAX_TOOL_LIFE)
    ) {
      setError(t("maintenance:tools.life.limitInvalid"));
      return;
    }
    const body = {
      name: form.name.trim(),
      serialNumber: form.serialNumber.trim() || null,
      itemId: form.item?.id ?? null,
      gaugeId: form.gauge?.id ?? null,
      siteId: form.siteId,
      location: form.location.trim() || null,
      notes: form.notes.trim() || null,
      lifeLimit,
    };
    try {
      const saved = tool
        ? await update.mutateAsync({ id: tool.id, input: body })
        : await create.mutateAsync(body);
      toast.success(
        tool ? t("maintenance:tools.saved") : t("maintenance:tools.added"),
      );
      onOpenChange(false);
      onSaved?.(saved.id);
    } catch (caught) {
      setError(errorText(caught, t("maintenance:tools.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {tool
                ? t("maintenance:tools.editTitle")
                : t("maintenance:tools.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:tools.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={id("name")}>
                  {t("maintenance:tools.name")}
                </Label>
                <Input
                  id={id("name")}
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => set("name", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("serial")}>
                  {t("maintenance:tools.serial")}
                </Label>
                <Input
                  id={id("serial")}
                  maxLength={80}
                  value={form.serialNumber}
                  onChange={(event) => set("serialNumber", event.target.value)}
                />
              </div>
              {(showItems || form.item) && (
                <div className="space-y-1.5">
                  <Label htmlFor={id("item")}>
                    {t("maintenance:tools.item")}
                  </Label>
                  {showItems ? (
                    <ToolItemPicker
                      workspaceId={workspaceId}
                      id={id("item")}
                      value={form.item?.id ?? null}
                      initial={form.item}
                      onChange={(item) => set("item", item)}
                    />
                  ) : (
                    <p id={id("item")} className="text-sm">
                      {form.item?.number} · {form.item?.name}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs">
                    {t("maintenance:tools.itemHint")}
                  </p>
                </div>
              )}
              {(showGauges || form.gauge) && (
                <div className="space-y-1.5">
                  <Label htmlFor={id("gauge")}>
                    {t("maintenance:tools.gauge")}
                  </Label>
                  {showGauges ? (
                    <GaugePicker
                      workspaceId={workspaceId}
                      id={id("gauge")}
                      value={form.gauge?.id ?? null}
                      initial={form.gauge}
                      onChange={(gauge) => set("gauge", gauge)}
                    />
                  ) : (
                    <p id={id("gauge")} className="text-sm">
                      {form.gauge?.number} · {form.gauge?.name}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs">
                    {t("maintenance:tools.gaugeHint")}
                  </p>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor={id("site")}>
                  {t("maintenance:tools.site")}
                </Label>
                <SitePicker
                  id={id("site")}
                  workspaceId={workspaceId}
                  value={form.siteId}
                  onChange={(siteId) => set("siteId", siteId)}
                  noneLabel={t("maintenance:tools.noSite")}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("location")}>
                  {t("maintenance:tools.location")}
                </Label>
                <Input
                  id={id("location")}
                  maxLength={120}
                  value={form.location}
                  onChange={(event) => set("location", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("life")}>
                  {t("maintenance:tools.life.limit")}
                </Label>
                <Input
                  id={id("life")}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_TOOL_LIFE}
                  step={1}
                  value={form.lifeLimit}
                  aria-describedby={id("life-hint")}
                  onChange={(event) => set("lifeLimit", event.target.value)}
                />
                <p
                  id={id("life-hint")}
                  className="text-muted-foreground text-xs"
                >
                  {t("maintenance:tools.life.limitHint")}
                </p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id("notes")}>
                {t("maintenance:tools.notes")}
              </Label>
              <Textarea
                id={id("notes")}
                maxLength={2000}
                value={form.notes}
                onChange={(event) => set("notes", event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("maintenance:common.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending || update.isPending}
            >
              {t("maintenance:common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Check out and check in

export function CheckOutDialog({
  workspaceId,
  tool,
  onOpenChange,
}: {
  workspaceId: string;
  /** The tool to hand out; null closes the dialog. */
  tool: Pick<Tool, "id" | "number" | "name" | "life"> | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useToolLabels();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const { canReadPeople, canReadWorkOrders } = useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  const checkOut = useCheckOutTool();
  const open = tool !== null;
  // At its life limit the API refuses it; say so before anyone fills it in.
  const spent = tool?.life.state === "spent";
  const [kind, setKind] = useState<HolderKind>("member");
  const [holderId, setHolderId] = useState<string | null>(null);
  const [dueBack, setDueBack] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setKind("member");
      setHolderId(null);
      setDueBack("");
      setNote("");
      setError(null);
    }
  }
  // Contractors live in the People app, work orders in Production; each
  // choice shows only when its list can load.
  const kinds: HolderKind[] = ["member"];
  if (canReadPeople() && apps.isEnabled("people")) kinds.push("contractor");
  if (canReadWorkOrders() && apps.isEnabled("production"))
    kinds.push("work_order");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tool) return;
    setError(null);
    if (!holderId) {
      setError(t("maintenance:tools.needHolder"));
      return;
    }
    const input: CheckOutInput = {
      holderKind: kind,
      // Only the one that applies: the API takes no null here.
      ...(kind === "member" && { userId: holderId }),
      ...(kind === "contractor" && { contractorId: holderId }),
      ...(kind === "work_order" && { workOrderId: holderId }),
      dueBackAt: fromLocalInput(dueBack),
      note: note.trim() || null,
    };
    try {
      await checkOut.mutateAsync({ id: tool.id, input });
      toast.success(t("maintenance:tools.checkedOut", { number: tool.number }));
      onOpenChange(false);
    } catch (caught) {
      setError(errorText(caught, t("maintenance:tools.checkOutError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("maintenance:tools.checkOutTitle", {
                name: tool?.name ?? "",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:tools.checkOutDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {spent && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
              >
                <TriangleAlert
                  aria-hidden
                  className="mt-0.5 size-4 shrink-0 text-(--priority-urgent)"
                />
                {t("maintenance:tools.life.checkOutSpent")}
              </p>
            )}
            {kinds.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor={id("kind")}>
                  {t("maintenance:tools.holderKindLabel")}
                </Label>
                <OptionSelect
                  id={id("kind")}
                  value={kind}
                  onChange={(value) => {
                    setKind((value as HolderKind | null) ?? "member");
                    setHolderId(null);
                  }}
                  options={kinds.map((value) => ({
                    value,
                    label: labels.holderKind[value],
                  }))}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={id("holder")}>
                {t("maintenance:tools.holder")}
              </Label>
              {kind === "member" && (
                <MemberPicker
                  id={id("holder")}
                  workspaceId={workspaceId}
                  value={holderId}
                  onChange={setHolderId}
                />
              )}
              {kind === "contractor" && (
                <ContractorPicker
                  id={id("holder")}
                  workspaceId={workspaceId}
                  value={holderId}
                  onChange={setHolderId}
                />
              )}
              {kind === "work_order" && (
                <WorkOrderPicker
                  id={id("holder")}
                  workspaceId={workspaceId}
                  value={holderId}
                  onChange={(orderId) => setHolderId(orderId)}
                />
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id("due")}>
                {t("maintenance:tools.dueBack")}
              </Label>
              <Input
                id={id("due")}
                type="datetime-local"
                value={dueBack}
                onChange={(event) => setDueBack(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                {t("maintenance:tools.dueBackHint")}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id("note")}>{t("maintenance:tools.note")}</Label>
              <Textarea
                id={id("note")}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("maintenance:common.cancel")}
            </Button>
            <Button type="submit" disabled={spent} loading={checkOut.isPending}>
              {t("maintenance:tools.checkOut")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CheckInDialog({
  tool,
  onOpenChange,
}: {
  tool: Pick<Tool, "id" | "number" | "name"> | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const checkIn = useCheckInTool();
  const open = tool !== null;
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setNote("");
      setError(null);
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tool) return;
    setError(null);
    try {
      await checkIn.mutateAsync({ id: tool.id, note: note.trim() || null });
      toast.success(t("maintenance:tools.checkedIn", { number: tool.number }));
      onOpenChange(false);
    } catch (caught) {
      setError(errorText(caught, t("maintenance:tools.checkInError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("maintenance:tools.checkInTitle", { name: tool?.name ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:tools.checkInDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${base}-note`}>
                {t("maintenance:tools.note")}
              </Label>
              <Textarea
                id={`${base}-note`}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("maintenance:common.cancel")}
            </Button>
            <Button type="submit" loading={checkIn.isPending}>
              {t("maintenance:tools.checkIn")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
