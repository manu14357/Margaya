import { Link, useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2,
  Ellipsis,
  FileDown,
  Link2,
  Send,
  Trash2,
} from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { ShareLinkDialog } from "@/components/purchasing/share-link-dialog";
import { RecordFiles } from "@/components/record-page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  ScarDetail,
  ScarStatus,
  UpdateScarInput,
} from "@/fetchers/quality/supplier-quality";
import {
  useCloseScar,
  useDecideScar,
  useDeleteScar,
  useSendScar,
  useUpdateScar,
} from "@/hooks/mutations/quality/use-supplier-quality-mutations";
import { useScar } from "@/hooks/queries/quality/use-supplier-quality";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { errorText, shortDate } from "../quality-states";
import {
  MetaLine,
  PropertyPanel,
  PropertyRow,
  QualitySection,
  SavedDateInput,
  SectionEmpty,
} from "../quality-ui";
import {
  QualityBack,
  QualityRecordBody,
  QualityRecordFrame,
  QualityRecordHeader,
} from "../record-frame";
import { SCAR_SECTIONS, ScarStatusChip, useScarLabels } from "./scar-ui";

const RECORD = "supplier_car";

/** A supplier corrective action request: what we ask, and their answer. */
export default function ScarPage({
  workspaceId,
  scarId,
}: {
  workspaceId: string;
  scarId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <AppGate workspaceId={workspaceId} appKey="purchasing">
        <ScarContent workspaceId={workspaceId} scarId={scarId} />
      </AppGate>
    </AppGate>
  );
}

/** Inside the gates, so nothing is fetched while an app is off. */
function ScarContent(props: { workspaceId: string; scarId: string }) {
  const { t } = useTranslation();
  const query = useScar(props.workspaceId, props.scarId);
  const back = (
    <QualityBack
      workspaceId={props.workspaceId}
      tab="suppliers"
      label={t("quality:tabs.suppliers")}
    />
  );
  return (
    <QualityRecordFrame query={query} back={back}>
      {(scar) => (
        <ScarView workspaceId={props.workspaceId} scar={scar} back={back} />
      )}
    </QualityRecordFrame>
  );
}

function ScarView({
  workspaceId,
  scar,
  back,
}: {
  workspaceId: string;
  scar: ScarDetail;
  back: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useScarLabels();
  const can = useWorkspacePermission();
  const known = !can.isCheckingPermissions;
  const canUpdate = known && can.canUpdateQualityIssues();
  const canClose = known && can.canCloseQualityIssues();
  const isDraft = scar.status === "draft";
  const withSupplier = scar.status === "sent" || scar.status === "rejected";
  const canEdit = canUpdate && (isDraft || withSupplier);

  const query = useScar(workspaceId, scar.id);
  const update = useUpdateScar(workspaceId, scar.id);
  const send = useSendScar(workspaceId, scar.id);
  const decide = useDecideScar(workspaceId, scar.id);
  const close = useCloseScar(workspaceId, scar.id);
  const remove = useDeleteScar(workspaceId, scar.id);
  const pdf = useRecordPdfDownload({
    workspaceId,
    recordType: RECORD,
    recordId: scar.id,
    document: "report",
  });
  const [dialog, setDialog] = useState<
    "links" | "sendBack" | "close" | "delete" | null
  >(null);
  const toggle = (name: typeof dialog) => (open: boolean) =>
    setDialog(open ? name : null);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));
  const save = (patch: UpdateScarInput) =>
    // Not `onError` here: a second save would drop the first one's message.
    void update.mutateAsync(patch).catch(failed);
  const mayShare = canUpdate && (isDraft || withSupplier);
  const request = useRef<HTMLTextAreaElement>(null);
  /** The request is all the supplier learns about the problem. */
  const once = (step: () => void) => () => {
    // What is typed may still be on its way to the server.
    if (scar.request?.trim() || request.current?.value.trim()) {
      step();
      return;
    }
    toast.error(t("quality:scar.requestMissing"));
    request.current?.focus();
  };

  return (
    <>
      <PageTitle title={`${scar.number} · ${scar.supplier.name}`} />
      <WorkspaceLayout
        title={scar.number}
        back={back}
        headerActions={
          <>
            {mayShare && (
              <Button
                size="xs"
                className="gap-1"
                data-tip="page.primary"
                aria-label={t("quality:scar.actions.sendLink")}
                onClick={once(() => setDialog("links"))}
              >
                <Link2 aria-hidden className="size-3" />
                <TopBarLabel className="hidden sm:inline">
                  {t("quality:scar.actions.sendLink")}
                </TopBarLabel>
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("common:actions.moreActions")}
                    title={t("common:actions.moreActions")}
                  />
                }
              >
                <Ellipsis aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                <DropdownMenuItem
                  disabled={pdf.busy}
                  onClick={() => void pdf.download()}
                >
                  <FileDown aria-hidden />
                  {t("quality:scar.actions.pdf")}
                </DropdownMenuItem>
                {canUpdate && !mayShare && (
                  <DropdownMenuItem onClick={() => setDialog("links")}>
                    <Link2 aria-hidden />
                    {t("quality:scar.actions.links")}
                  </DropdownMenuItem>
                )}
                {canUpdate && isDraft && (
                  <DropdownMenuItem
                    disabled={send.isPending}
                    onClick={once(() =>
                      send.mutate(undefined, {
                        onSuccess: () =>
                          toast.success(t("quality:scar.sentToast")),
                        onError: failed,
                      }),
                    )}
                  >
                    <Send aria-hidden />
                    {t("quality:scar.actions.markSent")}
                  </DropdownMenuItem>
                )}
                {canClose && !isDraft && scar.status !== "closed" && (
                  <DropdownMenuItem onClick={() => setDialog("close")}>
                    <CheckCircle2 aria-hidden />
                    {scar.status === "accepted"
                      ? t("quality:scar.actions.close")
                      : t("quality:scar.actions.withdraw")}
                  </DropdownMenuItem>
                )}
                {canUpdate && isDraft && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setDialog("delete")}
                    >
                      <Trash2 aria-hidden />
                      {t("quality:scar.actions.delete")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <QualityRecordBody
          header={
            <QualityRecordHeader
              number={scar.number}
              chips={<ScarStatusChip status={scar.status} />}
              title={t("quality:scar.heading", {
                supplier: scar.supplier.name,
              })}
              sub={scar.issue.title}
            />
          }
          properties={
            <ScarProperties
              workspaceId={workspaceId}
              scar={scar}
              canEdit={canEdit}
              onSave={save}
            />
          }
        >
          <RequestSection
            input={request}
            scar={scar}
            canEdit={canEdit}
            saving={update.isPending}
            onSave={save}
          />

          <QualitySection
            id="scar-answer"
            title={t("quality:scar.answer")}
            badge={
              scar.responseCount > 1 ? (
                <span className="text-muted-foreground text-xs">
                  {t("quality:scar.answerCount", { count: scar.responseCount })}
                </span>
              ) : undefined
            }
          >
            {scar.respondedAt ? (
              <div className="flex flex-col gap-4 rounded-md border border-border bg-card p-3 sm:p-4">
                <MetaLine
                  parts={[
                    t("quality:scar.answeredBy", {
                      name: scar.responderName ?? t("quality:someone"),
                      date: shortDate(scar.respondedAt, i18n.language),
                    }),
                  ]}
                />
                <dl className="space-y-3">
                  {scar.sections.map((section) => (
                    <div key={section} className="space-y-0.5">
                      <dt className="font-medium text-sm">
                        {labels.section[section]}
                      </dt>
                      <dd className="whitespace-pre-wrap break-words text-sm">
                        {scar.responses[section] || "–"}
                      </dd>
                    </div>
                  ))}
                </dl>
                {scar.status === "responded" && canClose && (
                  <div
                    className="flex flex-wrap items-center gap-2"
                    data-tip="quality.scar.decide"
                  >
                    <Button
                      size="sm"
                      loading={decide.isPending}
                      onClick={() =>
                        decide.mutate(
                          { decision: "accept" },
                          {
                            onSuccess: () =>
                              toast.success(t("quality:scar.acceptedToast")),
                            onError: failed,
                          },
                        )
                      }
                    >
                      {t("quality:scar.actions.accept")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDialog("sendBack")}
                    >
                      {t("quality:scar.actions.sendBack")}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <SectionEmpty>
                {isDraft
                  ? t("quality:scar.notSent")
                  : t("quality:scar.pdf.noAnswer")}
              </SectionEmpty>
            )}
            {scar.decidedAt && (
              <div className="space-y-1 text-sm">
                <MetaLine
                  parts={[
                    scar.status === "rejected"
                      ? t("quality:scar.sentBackBy", {
                          name: scar.decidedBy?.name ?? t("quality:someone"),
                          date: shortDate(scar.decidedAt, i18n.language),
                        })
                      : t("quality:scar.acceptedBy", {
                          name: scar.decidedBy?.name ?? t("quality:someone"),
                          date: shortDate(scar.decidedAt, i18n.language),
                        }),
                  ]}
                />
                {scar.decisionNote && (
                  <p className="whitespace-pre-wrap break-words">
                    {scar.decisionNote}
                  </p>
                )}
              </div>
            )}
          </QualitySection>

          <RecordFiles
            workspaceId={workspaceId}
            recordType={RECORD}
            recordId={scar.id}
            canEdit={canUpdate}
            compact
          />
          <ScarHistory workspaceId={workspaceId} scarId={scar.id} />
        </QualityRecordBody>
      </WorkspaceLayout>

      <ShareLinkDialog
        workspaceId={workspaceId}
        recordType={RECORD}
        recordId={scar.id}
        kind="scar"
        wording={{
          title: t("quality:scar.links.title"),
          description: t("quality:scar.links.description"),
          canCreate: mayShare,
          cannotCreate: t("quality:scar.links.answered"),
        }}
        open={dialog === "links"}
        onOpenChange={(open) => {
          toggle("links")(open);
          // Making the first link sends the request.
          if (!open) void query.refetch();
        }}
      />
      <SendBackDialog
        open={dialog === "sendBack"}
        onOpenChange={toggle("sendBack")}
        pending={decide.isPending}
        onConfirm={(note) =>
          decide.mutate(
            { decision: "reject", note },
            { onSuccess: () => setDialog(null), onError: failed },
          )
        }
      />
      <ConfirmDelete
        name={scar.number}
        title={t("quality:scar.closeTitle", { number: scar.number })}
        action={
          scar.status === "accepted"
            ? t("quality:scar.actions.close")
            : t("quality:scar.actions.withdraw")
        }
        description={
          scar.status === "accepted"
            ? t("quality:scar.closeDescription")
            : t("quality:scar.withdrawDescription")
        }
        open={dialog === "close"}
        onOpenChange={toggle("close")}
        pending={close.isPending}
        onConfirm={() =>
          close.mutate(undefined, {
            onSuccess: () => setDialog(null),
            onError: failed,
          })
        }
      />
      <ConfirmDelete
        name={scar.number}
        description={t("quality:scar.deleteDescription")}
        open={dialog === "delete"}
        onOpenChange={toggle("delete")}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality/issues/$issueId",
                params: { workspaceId, issueId: scar.issue.id },
              }),
            onError: failed,
          })
        }
      />
    </>
  );
}

function ScarProperties({
  workspaceId,
  scar,
  canEdit,
  onSave,
}: {
  workspaceId: string;
  scar: ScarDetail;
  canEdit: boolean;
  onSave: (patch: UpdateScarInput) => void;
}) {
  const { t, i18n } = useTranslation();
  const dueId = useId();
  const linkClass =
    "min-w-0 break-words rounded-sm text-[13px] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <PropertyPanel title={t("quality:record.details")}>
      <PropertyRow label={t("quality:scar.fields.supplier")}>
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing/suppliers/$supplierId"
          params={{ workspaceId, supplierId: scar.supplier.id }}
          className={linkClass}
        >
          {scar.supplier.name}
        </Link>
      </PropertyRow>
      <PropertyRow label={t("quality:scar.fields.ncr")}>
        <Link
          to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
          params={{ workspaceId, issueId: scar.issue.id }}
          className={linkClass}
        >
          {scar.issue.number}
        </Link>
      </PropertyRow>
      <PropertyRow label={t("quality:scar.fields.dueDate")} htmlFor={dueId}>
        {canEdit ? (
          <SavedDateInput
            id={dueId}
            value={scar.dueDate}
            onSave={(dueDate) => onSave({ dueDate })}
          />
        ) : (
          <span className="text-[13px]">
            {scar.dueDate
              ? shortDate(`${scar.dueDate}T00:00:00`, i18n.language)
              : "–"}
          </span>
        )}
      </PropertyRow>
      {scar.sentAt && (
        <PropertyRow label={t("quality:scar.fields.sent")}>
          <span className="text-[13px]">
            {shortDate(scar.sentAt, i18n.language)}
          </span>
        </PropertyRow>
      )}
      {scar.closedAt && (
        <PropertyRow label={t("quality:scar.status.closed")}>
          <span className="text-[13px]">
            {shortDate(scar.closedAt, i18n.language)}
          </span>
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}

/** What the supplier reads, and the parts they must answer. */
function RequestSection({
  input,
  scar,
  canEdit,
  saving,
  onSave,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  scar: ScarDetail;
  canEdit: boolean;
  saving: boolean;
  onSave: (patch: UpdateScarInput) => void;
}) {
  const { t } = useTranslation();
  const labels = useScarLabels();
  const base = useId();
  const saved = scar.request ?? "";
  const [draft, setDraft] = useState(saved);
  // A live change never overwrites what is being typed.
  useEffect(() => {
    if (document.activeElement !== input.current) setDraft(saved);
  }, [saved, input]);
  // Ticks show at once; the saved parts come back when nothing is on its way.
  const [sections, setSections] = useState(scar.sections);
  useEffect(() => {
    if (!saving) setSections(scar.sections);
  }, [saving, scar.sections]);
  const toggleSection = (
    section: (typeof SCAR_SECTIONS)[number],
    on: boolean,
  ) => {
    const next = SCAR_SECTIONS.filter((one) =>
      one === section ? on : sections.includes(one),
    );
    setSections(next);
    onSave({ sections: next });
  };
  return (
    <QualitySection id="scar-request" title={t("quality:scar.fields.request")}>
      {canEdit ? (
        <div className="flex flex-col gap-4" data-tip="quality.scar.request">
          <Textarea
            ref={input}
            aria-labelledby="scar-request"
            rows={4}
            maxLength={8000}
            value={draft}
            placeholder={t("quality:scar.requestPlaceholder")}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              if (draft.trim() !== saved) {
                onSave({ request: draft.trim() || null });
              }
            }}
          />
          <fieldset className="space-y-1.5">
            <legend className="font-medium text-sm">
              {t("quality:scar.asks")}
            </legend>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {SCAR_SECTIONS.map((section) => {
                const checked = sections.includes(section);
                return (
                  <label
                    key={section}
                    htmlFor={`${base}-${section}`}
                    className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
                  >
                    <Checkbox
                      id={`${base}-${section}`}
                      checked={checked}
                      // At least one part stays.
                      disabled={checked && sections.length === 1}
                      onCheckedChange={(on) =>
                        toggleSection(section, on === true)
                      }
                    />
                    {labels.section[section]}
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>
      ) : saved ? (
        <p className="whitespace-pre-wrap break-words text-sm">{saved}</p>
      ) : (
        <SectionEmpty>{t("quality:scar.noRequest")}</SectionEmpty>
      )}
    </QualitySection>
  );
}

function SendBackDialog({
  open,
  onOpenChange,
  onConfirm,
  pending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (note: string) => void;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) setNote("");
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (note.trim()) onConfirm(note.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("quality:scar.sendBackTitle")}</DialogTitle>
          </DialogHeader>
          <DialogPanel className="space-y-1.5">
            <Label htmlFor={id}>{t("quality:scar.sendBackNote")}</Label>
            <Textarea
              id={id}
              rows={3}
              maxLength={8000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              {t("quality:scar.sendBackHint")}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" disabled={!note.trim()} loading={pending}>
              {t("quality:scar.actions.sendBack")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ScarHistory({
  workspaceId,
  scarId,
}: {
  workspaceId: string;
  scarId: string;
}) {
  const { t } = useTranslation();
  const labels = useScarLabels();
  const actions: Record<string, string> = {
    sent: t("quality:scar.history.sent"),
    supplier_answered: t("quality:scar.history.answered"),
    closed: t("quality:scar.history.closed"),
  };
  const fields: Record<string, string> = {
    status: t("quality:scar.fields.status"),
    request: t("quality:scar.fields.request"),
    dueDate: t("quality:scar.fields.dueDate"),
    sections: t("quality:scar.asks"),
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType={RECORD}
      recordId={scarId}
      describeAction={(action) => actions[action] ?? null}
      describeField={(field) => fields[field] ?? null}
      describeValue={(field, value) =>
        field === "status" ? (labels.status[value as ScarStatus] ?? null) : null
      }
    />
  );
}
