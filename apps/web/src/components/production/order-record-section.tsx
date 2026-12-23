import { CircleCheck, Download, Eye, FileClock, FilePlus2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import {
  errorText,
  LoadError,
  MetaLine,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  downloadRecordPdf,
  getRecord,
  type OrderRecords,
} from "@/fetchers/production/costs";
import {
  useCostMutations,
  useOrderRecord,
  useOrderRecords,
} from "@/hooks/queries/production/use-costs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { RECORD_SECTIONS, recordCsv } from "./record-export";
import { RecordChanges, RecordFactsView, useRecordLabels } from "./record-ui";

type Version = OrderRecords["versions"][number];
type Place = { workspaceId: string; orderId: string };

const DONE = ["completed", "closed"];

function VersionBadge({ status }: { status: Version["status"] }) {
  const { t } = useTranslation();
  switch (status) {
    case "confirmed":
      return (
        <Badge variant="success">
          <CircleCheck aria-hidden />
          {t("production:records.status.confirmed")}
        </Badge>
      );
    case "reviewed":
      return (
        <Badge variant="info">{t("production:records.status.reviewed")}</Badge>
      );
    case "superseded":
      return (
        <Badge variant="outline">
          {t("production:records.status.superseded")}
        </Badge>
      );
    default:
      return (
        <Badge variant="warning">{t("production:records.status.draft")}</Badge>
      );
  }
}

/** Who saved and checked a version, and when. */
function useVersionLines() {
  const { t, i18n } = useTranslation();
  const name = (value: string | null) =>
    value ?? t("production:records.removedPerson");
  const date = (value: string | null) =>
    value ? formatDateTime(value, i18n.language) : "";
  return (version: Version) => [
    t("production:records.savedLine", {
      name: name(version.createdByName),
      date: date(version.createdAt),
    }),
    version.reviewedAt &&
      t("production:records.reviewedLine", {
        name: name(version.reviewedByName),
        date: date(version.reviewedAt),
      }),
    version.confirmedAt &&
      t("production:records.confirmedLine", {
        name: name(version.confirmedByName),
        date: date(version.confirmedAt),
      }),
  ];
}

/**
 * "Production record" of a work order: saved copies of what was made, by
 * whom and from what, that people check by name. It never shows a cost.
 */
export function OrderRecordSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: { id: string; status: string };
}) {
  const { t } = useTranslation();
  const query = useOrderRecords(workspaceId, order.id);
  const { canCompleteWorkOrders } = useWorkspacePermission();
  const { save } = useCostMutations(workspaceId, order.id);
  const submission = useSubmissionKey();
  const [correcting, setCorrecting] = useState(false);
  const [opened, setOpened] = useState<number | null>(null);
  const [viewing, setViewing] = useState(false);
  const { data } = query;
  const latest = data?.versions[0];
  const corrects = latest?.status === "confirmed";
  const place = { workspaceId, orderId: order.id };

  const saved = ({ version }: { version: number }) => {
    submission.settle();
    toast.success(t("production:records.saved", { version }));
    setCorrecting(false);
  };
  const send = (correctionReason?: string) => {
    const body = correctionReason ? { correctionReason } : {};
    // The version it follows: pressed again after another save, it is new.
    const key = submission.keyFor(JSON.stringify([latest?.version ?? 0, body]));
    return { ...body, idempotencyKey: key };
  };
  const open = (version: number) => {
    setOpened(version);
    setViewing(true);
  };

  return (
    <RecordSection
      id="order-record"
      title={t("production:records.title")}
      actions={
        data?.canSave &&
        canCompleteWorkOrders() && (
          <Button
            variant="ghost"
            size="xs"
            loading={save.isPending && !correcting}
            onClick={() => {
              if (corrects) {
                setCorrecting(true);
                return;
              }
              save.mutate(send(), {
                onSuccess: saved,
                onError: (caught) => {
                  submission.settle(caught);
                  toast.error(
                    errorText(caught, t("production:records.saveError")),
                  );
                },
              });
            }}
          >
            <FilePlus2 aria-hidden />
            {corrects
              ? t("production:records.correct")
              : latest
                ? t("production:records.saveNew")
                : t("production:records.save")}
          </Button>
        )
      }
    >
      {query.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : !latest || !data ? (
        <SectionEmpty>
          {t("production:records.description")}{" "}
          {DONE.includes(order.status)
            ? t("production:records.noneYet")
            : t("production:records.notYet")}
        </SectionEmpty>
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          <Latest
            place={place}
            version={latest}
            data={data}
            onOpen={() => open(latest.version)}
          />
          {data.versions.length > 1 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <h3 className="font-medium text-muted-foreground text-xs">
                {t("production:records.older")}
              </h3>
              <SectionList>
                {data.versions.slice(1).map((version) => (
                  <OlderVersion
                    key={version.version}
                    place={place}
                    version={version}
                    onOpen={() => open(version.version)}
                  />
                ))}
              </SectionList>
            </div>
          )}
        </div>
      )}
      <CorrectDialog
        open={correcting}
        onOpenChange={setCorrecting}
        pending={save.isPending}
        onSubmit={(reason, fail) =>
          save.mutate(send(reason), {
            onSuccess: saved,
            onError: (caught) => {
              submission.settle(caught);
              fail(errorText(caught, t("production:records.saveError")));
            },
          })
        }
      />
      <VersionDialog
        place={place}
        version={opened}
        open={viewing}
        onOpenChange={setViewing}
      />
    </RecordSection>
  );
}

/** A version as PDF for people, CSV for a spreadsheet or JSON as saved. */
function DownloadMenu({
  place,
  version,
  compact = false,
}: {
  place: Place;
  version: number;
  compact?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const labels = useRecordLabels();
  const [busy, setBusy] = useState(false);
  const run = async (make: () => Promise<void>, failed: string) => {
    setBusy(true);
    try {
      await make();
    } catch (caught) {
      toast.error(errorText(caught, failed));
    } finally {
      setBusy(false);
    }
  };
  const pdf = () =>
    run(async () => {
      const file = await downloadRecordPdf(place, version, i18n.language);
      saveFile(file.blob, file.fileName);
    }, t("production:records.pdfError"));
  const data = (format: "csv" | "json") =>
    run(async () => {
      const saved = await getRecord(place, version);
      const name = `production-record-${saved.facts.order.number}-v${version}.${format}`;
      if (format === "json") {
        saveFile(
          new Blob([JSON.stringify(saved, null, 2)], {
            type: "application/json",
          }),
          name,
        );
        return;
      }
      const fields: Record<string, string> = {
        ...labels.field,
        item: t("production:records.fields.item"),
      };
      const text = recordCsv(saved.facts, {
        header: [
          t("production:records.csv.section"),
          t("production:records.fields.operation"),
          t("production:records.csv.what"),
          t("production:records.csv.value"),
          t("production:records.fields.lot"),
          t("production:records.fields.person"),
          t("production:records.fields.when"),
        ],
        section: Object.fromEntries(
          RECORD_SECTIONS.map((section) => [section, labels.section[section]]),
        ) as Record<(typeof RECORD_SECTIONS)[number], string>,
        field: (name) => fields[name] ?? name,
        report: labels.report,
        inspection: (outcome, status) =>
          (outcome && labels.outcome[outcome]) ||
          (labels.operationStatus[status] ?? status),
        yes: t("production:records.values.yes"),
        no: t("production:records.values.no"),
      });
      saveFile(new Blob([text], { type: "text/csv;charset=utf-8" }), name);
    }, t("production:records.download.error"));
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant={compact ? "ghost" : "outline"}
            size={compact ? "icon-xs" : "xs"}
            loading={busy}
            aria-label={t("production:records.download.version", { version })}
          />
        }
      >
        <Download aria-hidden />
        {!compact && t("production:records.download.label")}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => void pdf()}>
          {t("production:records.pdf")}
        </MenuItem>
        <MenuItem onClick={() => void data("csv")}>
          {t("production:records.download.csv")}
        </MenuItem>
        <MenuItem onClick={() => void data("json")}>
          {t("production:records.download.json")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function Latest({
  place,
  version,
  data,
  onOpen,
}: {
  place: Place;
  version: Version;
  data: OrderRecords;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const lines = useVersionLines();
  const { canCompleteWorkOrders, canCloseWorkOrders } =
    useWorkspacePermission();
  const { sign } = useCostMutations(place.workspaceId, place.orderId);
  const [confirming, setConfirming] = useState(false);
  const [showing, setShowing] = useState(false);
  // Out of date: only a new version can be signed.
  const signable = !data.changed;
  const reviews =
    signable && version.status === "draft" && canCompleteWorkOrders();
  const confirms =
    signable &&
    (version.status === "draft" || version.status === "reviewed") &&
    canCloseWorkOrders();

  const put = (step: "review" | "confirm") =>
    sign.mutate(
      { version: version.version, step },
      {
        onSuccess: () => {
          toast.success(
            step === "review"
              ? t("production:records.reviewed")
              : t("production:records.confirmed"),
          );
          setConfirming(false);
        },
        onError: (caught) => {
          toast.error(errorText(caught, t("production:records.signError")));
          setConfirming(false);
        },
      },
    );

  return (
    <div className="overflow-hidden rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 px-3 py-3">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
            {t("production:records.version", { version: version.version })}
            <VersionBadge status={version.status} />
          </p>
          <MetaLine parts={lines(version)} />
          {version.correctionReason && (
            <p className="break-words text-muted-foreground text-xs">
              {t("production:records.correctionReason")}:{" "}
              {version.correctionReason}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pointer-coarse:gap-2">
          <Button variant="outline" size="xs" onClick={onOpen}>
            <Eye aria-hidden />
            {t("production:records.open")}
          </Button>
          <DownloadMenu place={place} version={version.version} />
          {reviews && (
            <Button
              variant="outline"
              size="xs"
              loading={sign.isPending && !confirming}
              onClick={() => put("review")}
            >
              {t("production:records.review")}
            </Button>
          )}
          {confirms && (
            <Button size="xs" onClick={() => setConfirming(true)}>
              {t("production:records.confirm")}
            </Button>
          )}
        </div>
      </div>
      {data.changed && (
        <div className="border-border border-t px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="inline-flex min-w-0 items-center gap-2">
              <FileClock
                aria-hidden
                className="size-4 shrink-0 text-warning-foreground"
              />
              {t("production:records.changed", {
                count: data.changes.length,
                version: version.version,
              })}
            </p>
            <Button
              variant="ghost"
              size="xs"
              aria-expanded={showing}
              onClick={() => setShowing((value) => !value)}
            >
              {showing
                ? t("production:records.hideChanges")
                : t("production:records.showChanges")}
            </Button>
          </div>
          {showing && (
            <div className="mt-2">
              <RecordChanges changes={data.changes} />
            </div>
          )}
        </div>
      )}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("production:records.confirmTitle", {
                version: version.version,
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("production:records.confirmDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("production:records.cancel")}
            </AlertDialogClose>
            <Button loading={sign.isPending} onClick={() => put("confirm")}>
              {t("production:records.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function OlderVersion({
  place,
  version,
  onOpen,
}: {
  place: Place;
  version: Version;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const lines = useVersionLines();
  return (
    <li className="flex items-center gap-2 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[13px]">
          {t("production:records.version", { version: version.version })}
          <VersionBadge status={version.status} />
        </p>
        <MetaLine parts={lines(version)} />
      </div>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("production:records.openVersion", {
          version: version.version,
        })}
        onClick={onOpen}
      >
        <Eye aria-hidden />
      </Button>
      <DownloadMenu place={place} version={version.version} compact />
    </li>
  );
}

function CorrectDialog({
  open,
  onOpenChange,
  pending,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onSubmit: (reason: string, fail: (message: string) => void) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:records.correctTitle")}
      description={t("production:records.correctDescription")}
      submitLabel={t("production:records.saveNew")}
      dismissLabel={t("production:records.cancel")}
      submitDisabled={!reason.trim()}
      pending={pending}
      error={error}
      onSubmit={() => {
        setError(null);
        onSubmit(reason.trim(), setError);
      }}
      className="sm:max-w-md"
    >
      <FormField id={id} label={t("production:records.correctionReason")}>
        <Textarea
          id={id}
          value={reason}
          maxLength={500}
          rows={3}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

function VersionDialog({
  place,
  version,
  open,
  onOpenChange,
}: {
  place: Place;
  version: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const query = useOrderRecord(place.workspaceId, place.orderId, version);
  const lines = useVersionLines();
  const { data } = query;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {data
              ? `${data.facts.order.number} · ${t("production:records.version", { version })}`
              : t("production:records.version", { version })}
            {data && <VersionBadge status={data.status} />}
          </DialogTitle>
          <DialogDescription>
            {data
              ? lines(data).filter(Boolean).join(" · ")
              : t("production:records.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {query.isError ? (
            <LoadError onRetry={() => void query.refetch()} />
          ) : !data ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <div className="flex min-w-0 flex-col gap-5">
              {data.correctionReason && (
                <p className="break-words text-sm">
                  <span className="text-muted-foreground">
                    {t("production:records.correctionReason")}:{" "}
                  </span>
                  {data.correctionReason}
                </p>
              )}
              {data.changes.length > 0 && (
                <section className="flex min-w-0 flex-col gap-1.5">
                  <h3 className="font-medium text-sm">
                    {t("production:records.changesSince", {
                      version: data.version - 1,
                    })}
                  </h3>
                  <RecordChanges changes={data.changes} />
                </section>
              )}
              <RecordFactsView facts={data.facts} />
            </div>
          )}
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
