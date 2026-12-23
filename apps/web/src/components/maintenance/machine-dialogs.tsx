import { Check, Copy } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Switch } from "@/components/ui/switch";
import { getApiUrl } from "@/fetchers/get-api-url";
import type { Machine } from "@/fetchers/maintenance/machines";
import {
  useCreateMachine,
  useUpdateMachine,
} from "@/hooks/mutations/maintenance/use-machine-mutations";
import { useWorkCenters } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { toast } from "@/lib/toast";
import { useMachineStateLabels } from "./machine-state";
import { errorText, OptionSelect } from "./maintenance-common";

const DEFAULT_OFFLINE = "15";
const DEFAULT_REQUEST = "15";

type FormState = {
  workCenterId: string | null;
  name: string;
  offlineAfter: string;
  attributeTime: boolean;
  requests: boolean;
  requestAfter: string;
};

const initialState = (machine: Machine | null): FormState => ({
  workCenterId: machine?.workCenter.id ?? null,
  name: machine?.name ?? "",
  offlineAfter: String(machine?.offlineAfterMinutes ?? DEFAULT_OFFLINE),
  attributeTime: machine?.attributeTime ?? false,
  requests: (machine?.requestAfterMinutes ?? null) !== null,
  requestAfter: String(machine?.requestAfterMinutes ?? DEFAULT_REQUEST),
});

/** Adds a machine (its key comes back once) or changes its settings. */
export function MachineFormDialog({
  workspaceId,
  machine,
  taken,
  requestsPossible,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  machine: Machine | null;
  /** Work centers whose machine already sends signals. */
  taken: readonly string[];
  requestsPossible: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (key: string) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const production = isEnabled("production");
  const centers = useWorkCenters(
    workspaceId,
    { active: "true" },
    open && !machine,
  );
  const free = (centers.data?.items ?? []).filter(
    (center) => !taken.includes(center.id),
  );
  const create = useCreateMachine(workspaceId);
  const update = useUpdateMachine(workspaceId);
  const [form, setForm] = useState(() => initialState(machine));
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initialState(machine));
      setError(null);
    }
  }
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  // What is on stays shown, even when it can't do its work any more.
  const canAttribute = production || form.attributeTime;
  const canRequest = requestsPossible || form.requests;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!machine && !form.workCenterId) {
      setError(t("maintenance:machines.form.pickWorkCenter"));
      return;
    }
    const settings = {
      name: form.name.trim(),
      offlineAfterMinutes: Number(form.offlineAfter),
      attributeTime: form.attributeTime,
      requestAfterMinutes: form.requests ? Number(form.requestAfter) : null,
    };
    try {
      if (machine) {
        await update.mutateAsync({ id: machine.id, json: settings });
        toast.success(t("maintenance:machines.form.saved"));
        onOpenChange(false);
      } else {
        const { key } = await create.mutateAsync({
          ...settings,
          workCenterId: form.workCenterId ?? "",
        });
        onOpenChange(false);
        onCreated(key);
      }
    } catch (caught) {
      setError(errorText(caught, t("maintenance:machines.form.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {machine
                ? t("maintenance:machines.form.editTitle")
                : t("maintenance:machines.form.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:machines.form.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {machine ? null : (
              <div className="space-y-1.5">
                <Label htmlFor={id("center")}>
                  {t("maintenance:detail.workCenter")}
                </Label>
                <OptionSelect
                  id={id("center")}
                  value={form.workCenterId}
                  onChange={(value) => set("workCenterId", value)}
                  noneLabel={t("maintenance:machines.form.chooseWorkCenter")}
                  options={free.map((center) => ({
                    value: center.id,
                    label: center.name,
                  }))}
                />
                {centers.data && free.length === 0 && (
                  <p className="text-muted-foreground text-xs">
                    {t("maintenance:machines.form.noWorkCenter")}
                  </p>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={id("name")}>
                {t("maintenance:machines.form.name")}
              </Label>
              <Input
                id={id("name")}
                required
                maxLength={120}
                value={form.name}
                placeholder={t("maintenance:machines.form.namePlaceholder")}
                onChange={(event) => set("name", event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={id("offline")}>
                {t("maintenance:machines.form.offlineAfter")}
              </Label>
              <Input
                id={id("offline")}
                required
                type="number"
                inputMode="numeric"
                min={1}
                max={1440}
                value={form.offlineAfter}
                onChange={(event) => set("offlineAfter", event.target.value)}
                className="sm:max-w-40"
              />
              <p className="text-muted-foreground text-xs">
                {t("maintenance:machines.form.offlineHint")}
              </p>
            </div>
            <Choice
              id={id("time")}
              label={t("maintenance:machines.form.attributeTime")}
              hint={
                canAttribute
                  ? t("maintenance:machines.form.attributeHint")
                  : t("maintenance:machines.form.needsProduction")
              }
              checked={form.attributeTime}
              disabled={!canAttribute}
              onChange={(checked) => set("attributeTime", checked)}
            />
            <Choice
              id={id("request")}
              label={t("maintenance:machines.form.requests")}
              hint={
                canRequest
                  ? t("maintenance:machines.form.requestsHint")
                  : t("maintenance:machines.form.needsProject")
              }
              checked={form.requests}
              disabled={!canRequest}
              onChange={(checked) => set("requests", checked)}
            >
              {form.requests && (
                <div className="flex flex-col gap-1.5 pt-1">
                  <Label htmlFor={id("after")}>
                    {t("maintenance:machines.form.requestAfter")}
                  </Label>
                  <Input
                    id={id("after")}
                    required
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10080}
                    value={form.requestAfter}
                    onChange={(event) =>
                      set("requestAfter", event.target.value)
                    }
                    className="sm:max-w-40"
                  />
                </div>
              )}
            </Choice>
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
              {machine
                ? t("maintenance:common.save")
                : t("maintenance:machines.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A switch with a sentence that says what it does, or why it can't. */
function Choice({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
  children,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <Switch
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        onCheckedChange={(value) => onChange(Boolean(value))}
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
        {children}
      </div>
    </div>
  );
}

function CopyButton({
  text,
  onCopied,
}: {
  text: string;
  onCopied?: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await copyToClipboard(text)) {
      setCopied(true);
    } else {
      toast.error(t("maintenance:machines.key.copyFailed"));
    }
    // A failed copy counts as well: the text can be selected by hand.
    onCopied?.();
  };
  return (
    <Button type="button" variant="outline" size="xs" onClick={copy}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {copied
        ? t("maintenance:machines.key.copied")
        : t("maintenance:machines.key.copy")}
    </Button>
  );
}

const PLACEHOLDER_KEY = "YOUR_KEY";

/** The address machines send to, whole, so it can be pasted anywhere. */
const pushUrl = () =>
  new URL(getApiUrl("machine-push"), window.location.href).href;

/**
 * How to send signals. With `machineKey` it also shows the new key, for the
 * only time, and closes only after it was copied.
 */
export function MachineGuideDialog({
  machineKey,
  open,
  onClose,
}: {
  machineKey?: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const labels = useMachineStateLabels();
  const [copied, setCopied] = useState(false);
  const mayClose = !machineKey || copied;
  // The example never holds the real key: people paste examples in chats.
  const example = [
    `curl -X POST ${pushUrl()} \\`,
    `  -H "Authorization: Bearer ${PLACEHOLDER_KEY}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"id": "signal-1", "state": "running"}'`,
  ].join("\n");
  const close = () => {
    setCopied(false);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && mayClose) close();
      }}
    >
      <DialogContent className="sm:max-w-xl" showCloseButton={mayClose}>
        <DialogHeader>
          <DialogTitle>
            {machineKey
              ? t("maintenance:machines.key.title")
              : t("maintenance:machines.guide.title")}
          </DialogTitle>
          <DialogDescription>
            {machineKey
              ? t("maintenance:machines.key.description")
              : t("maintenance:machines.guide.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {machineKey && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={machineKey}
                  aria-label={t("maintenance:machines.key.label")}
                  onFocus={(event) => event.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-md border border-border bg-sidebar px-2.5 py-2 font-mono text-foreground text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <CopyButton
                  text={machineKey}
                  onCopied={() => setCopied(true)}
                />
              </div>
              <Alert variant="warning">
                <AlertDescription>
                  {t("maintenance:machines.key.warning")}
                </AlertDescription>
              </Alert>
            </div>
          )}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-medium text-sm">
                {t("maintenance:machines.guide.example")}
              </h3>
              <CopyButton text={example} />
            </div>
            <pre
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a long line scrolls sideways
              tabIndex={0}
              className="overflow-x-auto rounded-md border border-border bg-sidebar p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {example}
            </pre>
          </section>
          <section className="space-y-2 text-sm">
            <h3 className="font-medium">
              {t("maintenance:machines.guide.states")}
            </h3>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              {(
                [
                  ["running", t("maintenance:machines.guide.running")],
                  ["idle", t("maintenance:machines.guide.idle")],
                  ["down", t("maintenance:machines.guide.down")],
                  ["offline", t("maintenance:machines.guide.offline")],
                ] as const
              ).map(([state, text]) => (
                <div key={state} className="contents">
                  <dt>
                    <code className="font-mono text-xs">{state}</code>
                  </dt>
                  <dd className="text-muted-foreground">
                    {`${labels[state]}: ${text}`}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="space-y-2 text-sm">
            <h3 className="font-medium">
              {t("maintenance:machines.guide.rules")}
            </h3>
            <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
              <li>{t("maintenance:machines.guide.ruleId")}</li>
              <li>{t("maintenance:machines.guide.ruleAlive")}</li>
              <li>{t("maintenance:machines.guide.ruleTime")}</li>
              <li>{t("maintenance:machines.guide.ruleNote")}</li>
              <li>{t("maintenance:machines.guide.ruleBatch")}</li>
            </ul>
          </section>
        </DialogPanel>
        <DialogFooter>
          <Button onClick={close} disabled={!mayClose}>
            {mayClose
              ? t("maintenance:machines.key.done")
              : t("maintenance:machines.key.copyFirst")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
