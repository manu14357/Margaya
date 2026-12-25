import {
  Pencil,
  Plus,
  Printer as PrinterIcon,
  Send,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSaveFooter,
  SettingsSection,
} from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  LabelKind,
  Printer,
  PrinterInput,
} from "@/fetchers/printing/printing";
import {
  useDeletePrinter,
  useSavePrinter,
  useSavePrintingSettings,
  useTestPrinter,
} from "@/hooks/mutations/printing/use-printing-mutations";
import { useWorkCenters } from "@/hooks/queries/maintenance/use-maintenance";
import {
  usePrinters,
  usePrintingSettings,
} from "@/hooks/queries/printing/use-printing";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { errorCode } from "@/lib/ai/schedules";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import {
  KIND_KEYS,
  PRINT_TRIGGER_KEYS,
  PRINT_TRIGGERS,
  type PrintTrigger,
  printErrorKey,
} from "./printing-labels";

const ALL_KINDS: LabelKind[] = [
  "item",
  "lot",
  "serial",
  "bin",
  "handling_unit",
  "shipping",
  "work_order",
  "operation",
  "asset",
  "gauge",
  "tool",
];

/**
 * The printers, and the allow-list for those who manage printing: only they
 * are told addresses on the network.
 */
export function PrintersTab({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  return (
    <div className="flex flex-col gap-8">
      <PrinterList workspaceId={workspaceId} canManage={canManage} />
      {canManage && <AllowList workspaceId={workspaceId} />}
    </div>
  );
}

const ALLOW_LIST_ERRORS: Record<string, string> = {
  INVALID_HOST: "printing:allowList.invalid",
  HOST_REFUSED: "printing:allowList.hostRefused",
  PORT_REFUSED: "printing:allowList.portRefused",
};

const PRINTER_ERRORS: Record<string, string> = {
  HOST_NOT_ALLOWED: "printing:errors.HOST_NOT_ALLOWED",
  HOST_REFUSED: "printing:printers.hostRefused",
  PORT_REFUSED: "printing:printers.portRefused",
};

function AllowList({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const settings = usePrintingSettings(workspaceId);
  const save = useSavePrintingSettings(workspaceId);
  const id = useId();
  const saved = (settings.data?.allowedHosts ?? []).join("\n");
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const hosts = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <SettingsSection
      title={t("printing:allowList.title")}
      description={t("printing:allowList.description")}
    >
      <SettingsGroup>
        {settings.isPending ? (
          <SettingsGroupMessage>{t("printing:loading")}</SettingsGroupMessage>
        ) : settings.isError ? (
          <SettingsGroupMessage tone="error">
            {t("printing:loadFailed")}
          </SettingsGroupMessage>
        ) : (
          <>
            <SettingsRow
              label={t("printing:allowList.label")}
              description={t("printing:allowList.hint")}
              htmlFor={id}
              stacked
            >
              <Textarea
                id={id}
                value={text}
                onChange={(event) => setText(event.target.value)}
                rows={4}
                placeholder="192.168.1.50"
                className="font-mono"
              />
            </SettingsRow>
            <SettingsSaveFooter
              dirty={text.trim() !== saved.trim()}
              saving={save.isPending}
              disabled={hosts.length > 50}
              onSave={() =>
                save.mutate(hosts, {
                  onSuccess: () => toast.success(t("printing:allowList.saved")),
                  onError: (error) =>
                    toast.error(
                      t(
                        ALLOW_LIST_ERRORS[errorCode(error) ?? ""] ??
                          "printing:saveFailed",
                      ),
                    ),
                })
              }
            />
          </>
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}

function PrinterList({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const printers = usePrinters(workspaceId);
  const test = useTestPrinter(workspaceId);
  const remove = useDeletePrinter(workspaceId);
  const [editing, setEditing] = useState<Printer | "new" | null>(null);
  const [deleting, setDeleting] = useState<Printer | null>(null);

  const runTest = (printer: Printer) =>
    test.mutate(printer.id, {
      onSuccess: (job) =>
        job.status === "printed"
          ? toast.success(t("printing:printers.testSent"))
          : toast.error(t(printErrorKey(job.error))),
      onError: () => toast.error(t("printing:printers.testFailed")),
    });

  const list = printers.data?.printers ?? [];
  return (
    <SettingsSection
      title={t("printing:printers.title")}
      description={t("printing:printers.description")}
      actions={
        canManage && list.length > 0 ? (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            {t("printing:printers.add")}
          </Button>
        ) : null
      }
    >
      {printers.isPending ? (
        <SettingsGroup>
          <SettingsGroupMessage>{t("printing:loading")}</SettingsGroupMessage>
        </SettingsGroup>
      ) : printers.isError ? (
        <SettingsGroup>
          <SettingsGroupMessage tone="error">
            {t("printing:loadFailed")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : list.length === 0 ? (
        <SettingsEmptyState
          icon={<PrinterIcon />}
          title={t("printing:printers.empty")}
          description={t("printing:printers.emptyHint")}
          action={
            canManage ? (
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus aria-hidden />
                {t("printing:printers.add")}
              </Button>
            ) : null
          }
        />
      ) : (
        <SettingsGroup>
          {list.map((printer) => (
            <SettingsRow
              key={printer.id}
              label={printer.name}
              badge={
                <>
                  {!printer.active && (
                    <Badge variant="outline">
                      {t("printing:printers.off")}
                    </Badge>
                  )}
                  {!printer.allowed && (
                    <Badge variant="warning">
                      {t("printing:printers.notAllowed")}
                    </Badge>
                  )}
                </>
              }
              description={[
                // Null for people who only print.
                ...(printer.host ? [`${printer.host}:${printer.port}`] : []),
                printer.workCenterName ??
                  printer.siteName ??
                  t("printing:printers.wholeWorkspace"),
                printer.labelKinds.length === 0
                  ? t("printing:printers.allLabels")
                  : printer.labelKinds
                      .map((kind) => t(KIND_KEYS[kind]))
                      .join(", "),
                ...(printer.printOn.length > 0
                  ? [
                      t("printing:printers.printsOn", {
                        triggers: printer.printOn
                          .map((trigger) =>
                            t(PRINT_TRIGGER_KEYS[trigger].short),
                          )
                          .join(", "),
                      }),
                    ]
                  : []),
              ].join(" · ")}
            >
              {canManage && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={test.isPending && test.variables === printer.id}
                    onClick={() => runTest(printer)}
                  >
                    <Send aria-hidden />
                    {t("printing:printers.test")}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("printing:printers.edit", {
                      name: printer.name,
                    })}
                    onClick={() => setEditing(printer)}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("printing:printers.remove", {
                      name: printer.name,
                    })}
                    onClick={() => setDeleting(printer)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </>
              )}
            </SettingsRow>
          ))}
        </SettingsGroup>
      )}
      {editing && (
        <PrinterDialog
          workspaceId={workspaceId}
          printer={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("printing:printers.removeTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("printing:printers.removeDescription", {
                name: deleting?.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("printing:cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                deleting &&
                remove.mutate(deleting.id, {
                  onSuccess: () => {
                    setDeleting(null);
                    toast.success(t("printing:printers.removed"));
                  },
                  onError: () => toast.error(t("printing:saveFailed")),
                })
              }
            >
              {t("printing:printers.removeConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}

const NONE = "__none__";

function PrinterDialog({
  workspaceId,
  printer,
  onClose,
}: {
  workspaceId: string;
  printer: Printer | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const save = useSavePrinter(workspaceId);
  const { canReadWorkCenters } = useWorkspacePermission();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  // Work centers are listed by Maintenance: while it is off the API refuses
  // the list, so the field is left out and a saved one is kept as it is.
  const withCenters = isEnabled("maintenance");
  const sites = useSites(workspaceId);
  const centers = useWorkCenters(
    workspaceId,
    {},
    withCenters && canReadWorkCenters(),
  );
  const [name, setName] = useState(printer?.name ?? "");
  const [host, setHost] = useState(printer?.host ?? "");
  const [port, setPort] = useState(String(printer?.port ?? 9100));
  const [dpi, setDpi] = useState<203 | 300 | 600>(
    (printer?.dpi as 203 | 300 | 600 | undefined) ?? 203,
  );
  const [siteId, setSiteId] = useState(printer?.siteId ?? NONE);
  const [workCenterId, setWorkCenterId] = useState(
    printer?.workCenterId ?? NONE,
  );
  const [kinds, setKinds] = useState<LabelKind[]>(printer?.labelKinds ?? []);
  const [printOn, setPrintOn] = useState<PrintTrigger[]>(
    printer?.printOn ?? [],
  );
  const [active, setActive] = useState(printer?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const ids = {
    name: useId(),
    host: useId(),
    port: useId(),
    dpi: useId(),
    site: useId(),
    center: useId(),
    active: useId(),
  };
  const siteList = sites.data ?? [];
  const centerList = (centers.data?.items ?? []).filter(
    (center) =>
      siteId === NONE ||
      !("siteId" in center) ||
      !center.siteId ||
      center.siteId === siteId,
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const portNumber = Number(port);
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      setError(t("printing:printers.badPort"));
      return;
    }
    const json: PrinterInput = {
      name: name.trim(),
      host: host.trim(),
      port: portNumber,
      dpi,
      siteId: siteId === NONE ? null : siteId,
      workCenterId: workCenterId === NONE ? null : workCenterId,
      labelKinds: kinds,
      printOn,
      active,
    };
    save.mutate(
      { printerId: printer?.id ?? null, json },
      {
        onSuccess: () => {
          toast.success(t("printing:printers.saved"));
          onClose();
        },
        onError: (caught) =>
          setError(
            t(PRINTER_ERRORS[errorCode(caught) ?? ""] ?? "printing:saveFailed"),
          ),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {printer
                ? t("printing:printers.editTitle")
                : t("printing:printers.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("printing:printers.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>{t("printing:printers.name")}</Label>
              <Input
                id={ids.name}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                required
                autoFocus
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6rem_7rem]">
              <div className="space-y-1.5">
                <Label htmlFor={ids.host}>{t("printing:printers.host")}</Label>
                <Input
                  id={ids.host}
                  value={host}
                  onChange={(event) => setHost(event.target.value)}
                  maxLength={253}
                  required
                  className="font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.port}>{t("printing:printers.port")}</Label>
                <Input
                  id={ids.port}
                  inputMode="numeric"
                  value={port}
                  onChange={(event) => setPort(event.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.dpi}>{t("printing:printers.dpi")}</Label>
                <Select
                  value={String(dpi)}
                  onValueChange={(value) => {
                    const next = Number(value);
                    if (next === 203 || next === 300 || next === 600)
                      setDpi(next);
                  }}
                >
                  <SelectTrigger id={ids.dpi} className="w-full min-w-0">
                    <SelectValue>{String(dpi)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {[203, 300, 600].map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        {String(value)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className={cn("grid gap-3", withCenters && "sm:grid-cols-2")}>
              <div className="space-y-1.5">
                <Label htmlFor={ids.site}>{t("printing:printers.site")}</Label>
                <Select
                  value={siteId}
                  onValueChange={(value) => {
                    setSiteId(String(value));
                    setWorkCenterId(NONE);
                  }}
                >
                  <SelectTrigger id={ids.site} className="w-full">
                    <SelectValue>
                      {siteId === NONE
                        ? t("printing:printers.anySite")
                        : (siteList.find((site) => site.id === siteId)?.name ??
                          "")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>
                      {t("printing:printers.anySite")}
                    </SelectItem>
                    {siteList.map((site) => (
                      <SelectItem key={site.id} value={site.id}>
                        {site.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {withCenters && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.center}>
                    {t("printing:printers.workCenter")}
                  </Label>
                  <Select
                    value={workCenterId}
                    onValueChange={(value) => setWorkCenterId(String(value))}
                  >
                    <SelectTrigger id={ids.center} className="w-full">
                      <SelectValue>
                        {workCenterId === NONE
                          ? t("printing:printers.anyWorkCenter")
                          : (centerList.find(
                              (center) => center.id === workCenterId,
                            )?.name ??
                            printer?.workCenterName ??
                            "")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>
                        {t("printing:printers.anyWorkCenter")}
                      </SelectItem>
                      {centerList.map((center) => (
                        <SelectItem key={center.id} value={center.id}>
                          {center.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <fieldset className="space-y-2">
              <legend className="font-medium text-sm">
                {t("printing:printers.kinds")}
              </legend>
              <p className="text-muted-foreground text-xs">
                {t("printing:printers.kindsHint")}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {ALL_KINDS.map((kind) => (
                  <Label
                    key={kind}
                    className="flex items-center gap-2 font-normal"
                  >
                    <Checkbox
                      checked={kinds.includes(kind)}
                      onCheckedChange={(checked) =>
                        setKinds((current) =>
                          checked
                            ? [...current, kind]
                            : current.filter((entry) => entry !== kind),
                        )
                      }
                    />
                    {t(KIND_KEYS[kind])}
                  </Label>
                ))}
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="font-medium text-sm">
                {t("printing:printers.printOn")}
              </legend>
              <p className="text-muted-foreground text-xs">
                {t("printing:printers.printOnHint")}
              </p>
              <div className="flex flex-col gap-2">
                {PRINT_TRIGGERS.map((trigger) => (
                  <Label
                    key={trigger}
                    className="flex items-start gap-2 font-normal"
                  >
                    <Checkbox
                      className="mt-0.5"
                      checked={printOn.includes(trigger)}
                      onCheckedChange={(checked) =>
                        setPrintOn((current) =>
                          checked
                            ? [...current, trigger]
                            : current.filter((entry) => entry !== trigger),
                        )
                      }
                    />
                    {t(PRINT_TRIGGER_KEYS[trigger].long)}
                  </Label>
                ))}
              </div>
            </fieldset>
            <Label
              htmlFor={ids.active}
              className="flex items-center justify-between gap-2 font-normal"
            >
              {t("printing:printers.active")}
              <Switch
                id={ids.active}
                checked={active}
                onCheckedChange={(checked) => setActive(Boolean(checked))}
              />
            </Label>
            {error && <p className="text-destructive text-sm">{error}</p>}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("printing:cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {printer ? t("printing:save") : t("printing:printers.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
