import { Link } from "@tanstack/react-router";
import {
  Package,
  Pencil,
  Plus,
  ShieldAlert,
  Split,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LotLink } from "@/components/lots/lot-status";
import { useSignatureStep } from "@/components/signatures/use-signature-step";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  IssueDetail,
  IssueLine,
  LineInput,
} from "@/fetchers/quality/quality";
import {
  useAddLine,
  useDeleteLine,
  useHoldIssueLots,
  useSetDisposition,
  useSplitLine,
  useUpdateLine,
} from "@/hooks/mutations/quality/use-quality-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { IssueLineStep } from "./issue-line-step";
import {
  EMPTY_LINE,
  type LineDraft,
  LineFields,
  useItemsReadable,
  useLotsReadable,
} from "./line-fields";
import {
  DISPOSITIONS,
  type Disposition,
  useQualityLabels,
} from "./quality-labels";
import { errorText, readQuantity, shortDate } from "./quality-states";
import {
  InlineAddForm,
  MetaLine,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "./quality-ui";

/** A line's form as the API takes it; null when the quantity is not one. */
function lineInput(draft: LineDraft): LineInput | null {
  const quantity = readQuantity(draft.quantity);
  if (quantity === undefined) return null;
  return {
    itemId: draft.itemId,
    description: draft.description.trim(),
    lotOrSerial: draft.lot.trim() || null,
    ...(draft.lotId ? { lotId: draft.lotId } : {}),
    quantity,
    note: draft.note.trim() || null,
  };
}

/**
 * The part a split moves to a new line, and what the line keeps: both above
 * zero, to six decimals. Null when the typed amount does not fit.
 */
export function splitParts(
  text: string,
  whole: number | null,
): { part: number; rest: number } | null {
  const amount = readQuantity(text);
  if (!amount || whole === null) return null;
  const part = Math.round(amount * 1e6) / 1e6;
  const rest = Math.round((whole - part) * 1e6) / 1e6;
  return part > 0 && rest > 0 ? { part, rest } : null;
}

/**
 * The affected material: what, which lot or serial, how many, and the MRB's
 * disposition per line. A decision names who made it and when; pending
 * takes it back. Only pending lines can be changed or removed, so what was
 * decided on stays as it was; its note can always be added to.
 */
export function IssueLinesSection({
  workspaceId,
  issue,
  canEdit,
  canDecide,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
  canDecide: boolean;
}) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const itemsReadable = useItemsReadable(workspaceId);
  const lotsReadable = useLotsReadable(workspaceId);
  const add = useAddLine(workspaceId, issue.id);
  const remove = useDeleteLine(workspaceId, issue.id);
  const decide = useSetDisposition(workspaceId, issue.id);
  const signing = useSignatureStep(workspaceId, "quality_disposition");
  const hold = useHoldIssueLots(workspaceId, issue.id);
  const { canHoldLots } = useWorkspacePermission();
  const suggested = issue.lineItems.some((line) => line.holdSuggested);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<string | null>(null);
  const [draft, setDraft] = useState<LineDraft>(EMPTY_LINE);
  const closed = Boolean(issue.closedAt);
  const mayAdd = canEdit && !closed;

  const reset = () => setDraft(EMPTY_LINE);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const input = lineInput(draft);
    if (!input) {
      toast.error(t("quality:form.quantityInvalid"));
      return;
    }
    try {
      await add.mutateAsync(input);
      reset();
      setAdding(false);
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };

  const setDisposition = async (lineId: string, disposition: Disposition) => {
    try {
      // Taking a decision back to pending is not signed.
      if (disposition === "pending") {
        await decide.mutateAsync({ lineId, body: { disposition } });
      } else {
        await signing.run(["approved"], (signature) =>
          decide.mutateAsync({ lineId, body: { disposition, signature } }),
        );
      }
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };

  return (
    <QualitySection
      id="quality-lines-heading"
      title={t("quality:lines.title")}
      actions={
        mayAdd && !adding ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden className="size-3" />
            {t("quality:lines.addAction")}
          </Button>
        ) : undefined
      }
    >
      {suggested && !closed && (
        <div
          role="status"
          className="flex flex-col gap-2 border-b px-3 py-2 text-[13px] sm:flex-row sm:items-center"
        >
          <ShieldAlert
            aria-hidden
            className="hidden size-4 shrink-0 text-amber-600 sm:block dark:text-amber-400"
          />
          <p className="min-w-0 flex-1 text-muted-foreground">
            {canHoldLots()
              ? t("quality:lines.holdSuggested")
              : t("quality:lines.holdSuggestedAsk")}
          </p>
          {canHoldLots() && (
            <Button
              size="xs"
              variant="outline"
              className="self-start sm:self-auto"
              disabled={hold.isPending}
              onClick={() =>
                hold.mutate(undefined, {
                  onSuccess: () => toast.success(t("quality:lines.lotsHeld")),
                  onError: (caught) =>
                    toast.error(
                      errorText(caught, t("quality:toast.saveError")),
                    ),
                })
              }
            >
              {t("quality:lines.holdLots")}
            </Button>
          )}
        </div>
      )}
      {issue.lineItems.length === 0 ? (
        !adding && <SectionEmpty>{t("quality:lines.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {issue.lineItems.map((line) =>
            editing === line.id && mayAdd ? (
              <li key={line.id}>
                <LineEditor
                  workspaceId={workspaceId}
                  issueId={issue.id}
                  line={line}
                  onDone={() => setEditing(null)}
                />
              </li>
            ) : (
              <li
                key={line.id}
                className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="break-words font-medium text-[13px] leading-[18px]">
                    {line.description}
                    {line.itemId && itemsReadable && (
                      <Link
                        to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                        params={{ workspaceId, itemId: line.itemId }}
                        aria-label={t("quality:lines.openItem", {
                          item: line.description,
                        })}
                        title={t("quality:lines.openItem", {
                          item: line.description,
                        })}
                        className="ms-1.5 inline-flex size-5 items-center justify-center rounded-sm align-[-4px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-9"
                      >
                        <Package aria-hidden className="size-3.5" />
                      </Link>
                    )}
                  </p>
                  <MetaLine
                    parts={[
                      line.lotId && line.lotOrSerial && lotsReadable ? (
                        <LotLink
                          key="lot"
                          workspaceId={workspaceId}
                          lotId={line.lotId}
                          number={line.lotOrSerial}
                          className="font-normal"
                        >
                          {t("quality:lines.lotValue", {
                            lot: line.lotOrSerial,
                          })}
                        </LotLink>
                      ) : line.lotOrSerial ? (
                        t("quality:lines.lotValue", { lot: line.lotOrSerial })
                      ) : null,
                      line.holdSuggested && !closed ? (
                        <span
                          key="hold"
                          className="text-amber-700 dark:text-amber-400"
                        >
                          {t("quality:lines.holdSuggestedBadge")}
                        </span>
                      ) : null,
                      line.quantity !== null
                        ? t("quality:lines.quantityValue", {
                            quantity: line.quantity,
                          })
                        : null,
                      line.decidedAt
                        ? t("quality:lines.decidedBy", {
                            name: line.decidedBy?.name ?? t("quality:someone"),
                            date: shortDate(line.decidedAt, i18n.language),
                          })
                        : null,
                    ]}
                  />
                  {line.note && (
                    <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
                      {line.note}
                    </p>
                  )}
                  <IssueLineStep
                    workspaceId={workspaceId}
                    issueId={issue.id}
                    line={line}
                    closed={closed}
                    canDecide={canDecide}
                  />
                  {splitting === line.id && mayAdd && (
                    <LineSplitter
                      workspaceId={workspaceId}
                      issueId={issue.id}
                      line={line}
                      onDone={() => setSplitting(null)}
                    />
                  )}
                </div>
                <div className="flex items-center gap-1.5 pointer-coarse:gap-3">
                  {canDecide && !closed ? (
                    <Select
                      value={line.disposition}
                      onValueChange={(value) =>
                        value &&
                        void setDisposition(line.id, value as Disposition)
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        className="h-8 min-w-0 flex-1 text-sm sm:h-7 sm:w-48 sm:flex-none"
                        aria-label={t("quality:lines.disposition", {
                          line: line.description,
                        })}
                      >
                        <SelectValue>
                          {labels.disposition[line.disposition]}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {DISPOSITIONS.map((value) => (
                          <SelectItem key={value} value={value}>
                            {labels.disposition[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span
                      className={
                        line.disposition === "pending"
                          ? "text-muted-foreground text-xs"
                          : "font-medium text-xs"
                      }
                    >
                      {labels.disposition[line.disposition]}
                    </span>
                  )}
                  {mayAdd && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label={t("quality:lines.edit", {
                        line: line.description,
                      })}
                      title={t("quality:lines.edit", {
                        line: line.description,
                      })}
                      onClick={() => setEditing(line.id)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                  )}
                  {mayAdd &&
                    line.disposition === "pending" &&
                    (line.quantity ?? 0) > 0 && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-muted-foreground hover:text-foreground"
                        aria-label={t("quality:lines.split.action", {
                          line: line.description,
                        })}
                        title={t("quality:lines.split.action", {
                          line: line.description,
                        })}
                        aria-expanded={splitting === line.id}
                        onClick={() =>
                          setSplitting(splitting === line.id ? null : line.id)
                        }
                      >
                        <Split aria-hidden />
                      </Button>
                    )}
                  {mayAdd && line.disposition === "pending" && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label={t("quality:lines.remove", {
                        line: line.description,
                      })}
                      title={t("quality:lines.remove", {
                        line: line.description,
                      })}
                      onClick={() =>
                        remove.mutate(line.id, {
                          onError: (caught) =>
                            toast.error(
                              errorText(caught, t("quality:toast.saveError")),
                            ),
                        })
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  )}
                </div>
              </li>
            ),
          )}
        </SectionList>
      )}
      {mayAdd && adding && (
        <InlineAddForm
          label={t("quality:lines.addTitle")}
          onSubmit={submit}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  reset();
                  setAdding(false);
                }}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="submit"
                size="sm"
                loading={add.isPending}
                disabled={!draft.description.trim()}
              >
                {t("quality:lines.add")}
              </Button>
            </>
          }
        >
          <LineFields
            workspaceId={workspaceId}
            value={draft}
            onChange={setDraft}
          />
        </InlineAddForm>
      )}
      {signing.dialog}
    </QualitySection>
  );
}

/** Moves part of a pending line's quantity to a new line. */
function LineSplitter({
  workspaceId,
  issueId,
  line,
  onDone,
}: {
  workspaceId: string;
  issueId: string;
  line: IssueLine;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const split = useSplitLine(workspaceId, issueId);
  const [amount, setAmount] = useState("");
  const parts = splitParts(amount, line.quantity);
  const inputId = `quality-split-${line.id}`;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!parts) return;
    try {
      await split.mutateAsync({ lineId: line.id, quantity: parts.part });
      toast.success(t("quality:lines.split.done"));
      onDone();
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };

  return (
    <form
      aria-label={t("quality:lines.split.title")}
      onSubmit={submit}
      className="mt-2 flex flex-col gap-2 rounded-md border bg-muted/30 p-2 sm:flex-row sm:items-end"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <label htmlFor={inputId} className="font-medium text-xs">
          {t("quality:lines.split.quantity")}
        </label>
        <Input
          id={inputId}
          inputMode="decimal"
          autoFocus
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className="h-8 sm:w-40"
          aria-describedby={`${inputId}-hint`}
        />
        <p id={`${inputId}-hint`} className="text-muted-foreground text-xs">
          {parts
            ? t("quality:lines.split.result", {
                part: parts.part,
                rest: parts.rest,
              })
            : t("quality:lines.split.hint", { quantity: line.quantity })}
        </p>
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          {t("common:actions.cancel")}
        </Button>
        <Button
          type="submit"
          size="sm"
          loading={split.isPending}
          disabled={!parts}
        >
          {t("quality:lines.split.submit")}
        </Button>
      </div>
    </form>
  );
}

/** Changes one line in place; a decided one only in its note. */
function LineEditor({
  workspaceId,
  issueId,
  line,
  onDone,
}: {
  workspaceId: string;
  issueId: string;
  line: IssueLine;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const update = useUpdateLine(workspaceId, issueId);
  const decided = line.disposition !== "pending";
  const [draft, setDraft] = useState<LineDraft>({
    itemId: line.itemId,
    description: line.description,
    lotId: line.lotId,
    lot: line.lotOrSerial ?? "",
    quantity: line.quantity === null ? "" : String(line.quantity),
    note: line.note ?? "",
  });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const input = lineInput(draft);
    if (!input) {
      toast.error(t("quality:form.quantityInvalid"));
      return;
    }
    // Only what changed is sent: the item needs rights the rest does not.
    const { itemId, lotId = null, ...body } = input;
    try {
      await update.mutateAsync({
        lineId: line.id,
        body: decided
          ? { note: body.note }
          : {
              ...body,
              ...(itemId !== line.itemId ? { itemId } : {}),
              ...(lotId !== line.lotId ? { lotId } : {}),
            },
      });
      onDone();
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };

  return (
    <form
      aria-label={t("quality:lines.editTitle")}
      onSubmit={submit}
      className="flex flex-col gap-3 p-3"
    >
      <LineFields
        workspaceId={workspaceId}
        value={draft}
        onChange={setDraft}
        noteOnly={decided}
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          {t("common:actions.cancel")}
        </Button>
        <Button
          type="submit"
          size="sm"
          loading={update.isPending}
          disabled={!draft.description.trim()}
        >
          {t("quality:lines.save")}
        </Button>
      </div>
    </form>
  );
}
