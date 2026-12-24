import { Link, useBlocker } from "@tanstack/react-router";
import { AlertTriangle, Info, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  DocumentReading,
  MatchInput,
  ReadPlace,
  ReadValue,
} from "@/fetchers/ai-extract/readings";
import { useDraftFromReading } from "@/hooks/mutations/ai-extract/use-reading-mutations";
import { useReadingMatch } from "@/hooks/queries/ai-extract/use-readings";
import { useSites } from "@/hooks/queries/site/use-sites";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { DocumentView } from "./document-view";
import { clearEdits, loadEdits, saveEdits } from "./reading-edits";
import { useReadingError } from "./reading-error";
import {
  checkTotals,
  draftBody,
  type FieldDef,
  formProblems,
  initialForm,
  KINDS,
  missingPart,
  type ReadingForm,
  ratesWithoutCode,
  shownFields,
  valueProblem,
  withMatch,
} from "./reading-form";

/**
 * The review: the document beside what was read from it. Focusing a field
 * outlines where it was found; nothing is made until "Create draft".
 */
export function ReadingReview({
  workspaceId,
  reading,
}: {
  workspaceId: string;
  reading: DocumentReading;
}) {
  const { t } = useTranslation();
  const problemOf = useReadingError();
  const spec = KINDS[reading.kind];
  // What was typed before a refresh of this tab.
  const [kept] = useState(() => loadEdits(reading));
  const [form, setForm] = useState<ReadingForm>(
    () => kept?.form ?? initialForm(reading),
  );
  const [edited, setEdited] = useState(kept !== null);
  const [matchInput, setMatchInput] = useState<MatchInput>(
    kept?.matchInput ?? {},
  );
  const [place, setPlace] = useState<ReadPlace | null>(null);
  const [page, setPage] = useState(1);
  const match = useReadingMatch(workspaceId, reading.id, matchInput, true);
  const draft = useDraftFromReading(workspaceId, reading.id);
  const preflight = usePreflight();
  const sites = useSites(
    reading.kind === "packing_slip" ? workspaceId : undefined,
  );
  const [partyName, setPartyName] = useState<string | null>(
    kept?.partyName ?? null,
  );
  /** A change of the person's own; what code matched is no edit. */
  const edit = (change: (current: ReadingForm) => ReadingForm) => {
    setEdited(true);
    setForm(change);
  };
  useEffect(() => {
    if (edited) saveEdits(reading, { form, matchInput, partyName });
  }, [edited, reading, form, matchInput, partyName]);
  const leave = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      edited && current.pathname !== next.pathname,
    enableBeforeUnload: () => edited,
    withResolver: true,
  });

  useEffect(() => {
    if (match.data) {
      const data = match.data;
      setForm((current) => withMatch(current, data));
    }
  }, [match.data]);

  const prices = match.data?.prices ?? false;
  const fields = shownFields(spec.fields, prices);
  const lineFields = shownFields(spec.lines, prices);
  const read = new Map(reading.fields.map((field) => [field.key, field]));
  const problems = formProblems(reading.kind, form);
  const taxRates = match.data?.taxRates ?? [];
  const totals = prices ? checkTotals(reading.kind, form, taxRates) : null;
  const uncoded =
    reading.kind === "supplier_bill" && match.data
      ? ratesWithoutCode(form, taxRates)
      : [];
  const order = match.data?.order;
  const orderLines = order?.details?.lines ?? [];
  const showSite = reading.kind === "packing_slip" && !form.orderId;
  const missing = missingPart(reading.kind, form);

  const show = (target: ReadPlace | null) => {
    setPlace(target);
    if (target) setPage(target.page);
  };
  const setValue = (key: string, value: string) =>
    edit((current) => ({
      ...current,
      values: { ...current.values, [key]: value },
    }));
  const setLine = (
    index: number,
    patch: Partial<ReadingForm["lines"][number]>,
  ) =>
    edit((current) => ({
      ...current,
      lines: current.lines.map((line, at) =>
        at === index ? { ...line, ...patch } : line,
      ),
    }));
  const chooseParty = (partyId: string | null, name: string | null) => {
    setPartyName(name);
    edit((current) => ({
      ...current,
      partyId,
      orderId: null,
      lines: current.lines.map((line) => ({ ...line, orderLineId: null })),
    }));
    setMatchInput({ partyId: partyId ?? "" });
  };
  const chooseOrder = (orderId: string | null) => {
    edit((current) => ({
      ...current,
      orderId,
      lines: current.lines.map((line) => ({ ...line, orderLineId: null })),
    }));
    setMatchInput({ partyId: form.partyId ?? "", orderId: orderId ?? "" });
  };

  const create = async () => {
    const body = draftBody(reading.kind, form, { prices, partyName });
    try {
      const result = await preflight.run((acknowledgedWarnings) =>
        draft.mutateAsync(
          acknowledgedWarnings.length > 0
            ? { ...body, acknowledgedWarnings }
            : body,
        ),
      );
      if (result) {
        clearEdits(reading.id);
        setEdited(false);
        toast.success(t("ai:extract.review.created"));
      }
    } catch (caught) {
      toast.error(problemOf(caught, t("ai:extract.review.createFailed")));
    }
  };

  const party =
    spec.party === "supplier" ? (
      <SupplierPicker
        workspaceId={workspaceId}
        id="reading-party"
        value={form.partyId}
        noneLabel={
          reading.kind === "packing_slip"
            ? t("ai:extract.review.noParty")
            : undefined
        }
        onChange={(id, option) => chooseParty(id, option?.name ?? null)}
      />
    ) : (
      <CustomerPicker
        workspaceId={workspaceId}
        id="reading-party"
        value={form.partyId}
        onChange={(id, option) => chooseParty(id, option?.name ?? null)}
      />
    );
  const suggested = (match.data?.party.candidates ?? []).filter(
    (candidate) => candidate.id !== form.partyId,
  );

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
      <div className="sticky top-0 z-10 -mx-4 bg-background px-4 pb-2 sm:-mx-6 sm:px-6 lg:top-4 lg:mx-0 lg:px-0 [&_[data-testid=document-view]]:max-h-[35dvh] lg:[&_[data-testid=document-view]]:max-h-[calc(100dvh-10rem)]">
        <DocumentView
          workspaceId={workspaceId}
          readingId={reading.id}
          pageCount={reading.pageCount ?? reading.pages.length}
          page={page}
          onPage={setPage}
          place={place}
        />
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        <Notices
          workspaceId={workspaceId}
          reading={reading}
          existing={match.data?.existing ?? []}
        />

        <Section title={t(`ai:extract.party.${spec.party}`)}>
          <div className="space-y-1.5">
            <Label htmlFor="reading-party" className="sr-only">
              {t(`ai:extract.party.${spec.party}`)}
            </Label>
            {party}
            {form.partyId &&
              form.partyId === match.data?.party.id &&
              match.data.party.source && (
                <Badge variant="secondary" size="sm">
                  {t(`ai:extract.source.${match.data.party.source}`)}
                </Badge>
              )}
            {suggested.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-muted-foreground text-xs">
                  {t("ai:extract.review.alike")}
                </span>
                {suggested.map((candidate) => (
                  <Button
                    key={candidate.id}
                    size="xs"
                    variant="outline"
                    onClick={() => chooseParty(candidate.id, candidate.name)}
                  >
                    {candidate.number} · {candidate.name}
                  </Button>
                ))}
              </div>
            )}
          </div>
          {spec.order && (order?.candidates.length ?? 0) > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="reading-order">
                {t(`ai:extract.order.${reading.kind}`)}
              </Label>
              <OptionSelect
                id="reading-order"
                value={form.orderId}
                onChange={chooseOrder}
                noneLabel={t("ai:extract.order.none")}
                options={(order?.candidates ?? []).map((candidate) => ({
                  value: candidate.id,
                  label: [candidate.number, candidate.title]
                    .filter(Boolean)
                    .join(" · "),
                }))}
              />
              {reading.kind === "packing_slip" && form.orderId && (
                <p className="text-muted-foreground text-xs">
                  {t("ai:extract.order.slipOnOrder")}
                </p>
              )}
            </div>
          )}
          {showSite && (
            <div className="space-y-1.5">
              <Label htmlFor="reading-site">
                {t("ai:extract.review.site")}
              </Label>
              <OptionSelect
                id="reading-site"
                value={form.siteId}
                onChange={(siteId) =>
                  edit((current) => ({ ...current, siteId }))
                }
                noneLabel={t("ai:extract.review.chooseSite")}
                options={(sites.data ?? []).map((site) => ({
                  value: site.id,
                  label: site.name,
                }))}
              />
            </div>
          )}
        </Section>

        <Section title={t("ai:extract.review.fields")}>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((field) => (
              <ValueField
                key={field.key}
                id={`reading-field-${field.key}`}
                field={field}
                value={form.values[field.key] ?? ""}
                read={read.get(field.key)}
                onChange={(value) => setValue(field.key, value)}
                onFocus={() => show(read.get(field.key)?.place ?? null)}
              />
            ))}
          </div>
        </Section>

        {reading.kind === "certificate" && (
          <Section title={t("ai:extract.review.lots")}>
            {(match.data?.lots.length ?? 0) === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t("ai:extract.review.noLots")}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border bg-card">
                {match.data?.lots.map((lot) => (
                  <li key={lot.id}>
                    <Label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 font-normal">
                      <Checkbox
                        checked={form.lotIds.includes(lot.id)}
                        onCheckedChange={(checked) =>
                          edit((current) => ({
                            ...current,
                            lotIds: checked
                              ? [...current.lotIds, lot.id]
                              : current.lotIds.filter((id) => id !== lot.id),
                          }))
                        }
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {lot.number}
                        {lot.supplierLot ? ` (${lot.supplierLot})` : ""} ·{" "}
                        {lot.itemNumber} {lot.itemName}
                      </span>
                    </Label>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        <Section
          title={t("ai:extract.review.lines", { count: form.lines.length })}
        >
          {form.lines.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("ai:extract.review.noLines")}
            </p>
          ) : (
            <ol className="flex flex-col gap-3">
              {form.lines.map((line, index) => {
                const readLine = reading.lines[index];
                const cells = new Map(
                  (readLine?.cells ?? []).map((cell) => [cell.key, cell]),
                );
                const found = match.data?.lines[index];
                const check = totals?.lines[index];
                return (
                  <li
                    key={line.key}
                    className={cn(
                      "rounded-lg border bg-card p-3",
                      !line.include && "opacity-60",
                    )}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <Label className="flex cursor-pointer items-center gap-2 font-medium text-sm">
                        <Checkbox
                          checked={line.include}
                          onCheckedChange={(checked) =>
                            setLine(index, { include: Boolean(checked) })
                          }
                        />
                        {t("ai:extract.review.line", { number: index + 1 })}
                      </Label>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => show(readLine?.place ?? null)}
                        disabled={!readLine?.place}
                      >
                        {t("ai:extract.review.showOnPage")}
                      </Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`reading-line-${index}-item`}>
                          {t("ai:extract.review.item")}
                        </Label>
                        <OptionSelect
                          id={`reading-line-${index}-item`}
                          value={line.itemId}
                          onChange={(itemId) => setLine(index, { itemId })}
                          noneLabel={t("ai:extract.review.noItem")}
                          options={(found?.items ?? []).map((item) => ({
                            value: item.id,
                            label: `${item.number} · ${item.name}`,
                          }))}
                        />
                      </div>
                      {form.orderId && orderLines.length > 0 && (
                        <div className="space-y-1.5">
                          <Label htmlFor={`reading-line-${index}-order`}>
                            {t("ai:extract.review.orderLine")}
                          </Label>
                          <OptionSelect
                            id={`reading-line-${index}-order`}
                            value={line.orderLineId}
                            onChange={(orderLineId) =>
                              setLine(index, { orderLineId })
                            }
                            noneLabel={t("ai:extract.review.noOrderLine")}
                            options={orderLines.map((orderLine) => ({
                              value: orderLine.id,
                              label: [
                                orderLine.itemNumber ?? orderLine.partNumber,
                                orderLine.description,
                                `× ${Number(orderLine.outstanding) > 0 ? orderLine.outstanding : orderLine.quantity}`,
                              ]
                                .filter(Boolean)
                                .join(" · "),
                            }))}
                          />
                        </div>
                      )}
                      {lineFields.map((field) => (
                        <ValueField
                          key={field.key}
                          id={`reading-line-${index}-${field.key}`}
                          field={field}
                          value={line.values[field.key] ?? ""}
                          read={cells.get(field.key)}
                          disabled={!line.include}
                          onChange={(value) =>
                            setLine(index, {
                              values: { ...line.values, [field.key]: value },
                            })
                          }
                          onFocus={() =>
                            show(
                              cells.get(field.key)?.place ??
                                readLine?.place ??
                                null,
                            )
                          }
                        />
                      ))}
                    </div>
                    {check?.differs && check.computed && (
                      <p className="mt-2 flex items-center gap-1.5 text-warning-foreground text-xs">
                        <AlertTriangle aria-hidden className="size-3.5" />
                        {t("ai:extract.totals.lineDiffers", {
                          computed: check.computed,
                        })}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </Section>

        {totals && (
          <Section title={t("ai:extract.totals.title")}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted-foreground text-xs">
                  <th className="py-1 text-start font-normal">
                    <span className="sr-only">
                      {t("ai:extract.totals.what")}
                    </span>
                  </th>
                  <th className="py-1 text-end font-normal">
                    {t("ai:extract.totals.printed")}
                  </th>
                  <th className="py-1 text-end font-normal">
                    {t("ai:extract.totals.computed")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {totals.rows.map((row) => (
                  <tr key={row.key} data-differs={row.differs || undefined}>
                    <th scope="row" className="py-1.5 text-start font-normal">
                      {t(`ai:extract.totals.${row.key}`)}
                    </th>
                    <td className="py-1.5 text-end tabular-nums">
                      {row.printed ?? "–"}
                    </td>
                    <td
                      className={cn(
                        "py-1.5 text-end tabular-nums",
                        row.differs && "font-medium text-warning-foreground",
                      )}
                    >
                      {row.differs && (
                        <span className="sr-only">
                          {t("ai:extract.totals.differs")}
                        </span>
                      )}
                      {row.computed}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {uncoded.length > 0 && (
              <p className="flex items-start gap-1.5 text-warning-foreground text-xs">
                <AlertTriangle aria-hidden className="mt-0.5 size-3.5" />
                {t("ai:extract.totals.noTaxCode", {
                  rates: uncoded.map((rate) => `${rate}%`).join(", "),
                })}
              </p>
            )}
            {totals.rows.some((row) => row.differs) && (
              <p className="flex items-start gap-1.5 text-warning-foreground text-xs">
                <AlertTriangle aria-hidden className="mt-0.5 size-3.5" />
                {t("ai:extract.totals.check")}
              </p>
            )}
          </Section>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="reading-notes">{t("ai:extract.review.notes")}</Label>
          <Textarea
            id="reading-notes"
            value={form.notes}
            maxLength={2000}
            onChange={(event) =>
              edit((current) => ({ ...current, notes: event.target.value }))
            }
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
          {(problems.length > 0 || missing) && (
            <p className="me-auto text-muted-foreground text-xs">
              {problems.length > 0
                ? t("ai:extract.review.fixFields")
                : t(`ai:extract.review.${missing ?? "missing"}`)}
            </p>
          )}
          <Button
            onClick={() => void create()}
            loading={draft.isPending}
            disabled={
              problems.length > 0 || missing !== null || match.isPending
            }
            data-testid="reading-create"
          >
            <Sparkles aria-hidden />
            {t(`ai:extract.create.${reading.kind}`)}
          </Button>
        </div>
      </div>
      <PreflightDialog {...preflight.dialogProps} />
      <AlertDialog
        open={leave.status === "blocked"}
        onOpenChange={(open) => !open && leave.reset?.()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("ai:extract.leave.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("ai:extract.leave.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("ai:extract.leave.stay")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                clearEdits(reading.id);
                leave.proceed?.();
              }}
            >
              {t("ai:extract.leave.leave")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <h2 id={id} className="font-medium text-sm">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Notices({
  workspaceId,
  reading,
  existing,
}: {
  workspaceId: string;
  reading: DocumentReading;
  existing: {
    id: string;
    number: string | null;
    title: string;
    path: string;
  }[];
}) {
  const { t } = useTranslation();
  const notes: { key: string; note: ReactNode }[] = [];
  if (reading.looksLike) {
    notes.push({
      key: "kind",
      note: t("ai:extract.notice.notThisKind", {
        kind: t(`ai:extract.kind.${reading.kind}`),
      }),
    });
  }
  if (reading.truncated) {
    notes.push({ key: "truncated", note: t("ai:extract.notice.truncated") });
  }
  for (const record of existing) {
    notes.push({
      key: `existing-${record.id}`,
      note: (
        <>
          {t("ai:extract.notice.existing")}{" "}
          <Link
            to={`/dashboard/workspace/${workspaceId}/${record.path}`}
            className="underline underline-offset-4"
          >
            {record.number ?? record.title}
          </Link>
        </>
      ),
    });
  }
  for (const record of reading.earlier) {
    notes.push({
      key: `earlier-${record.id}`,
      note: (
        <>
          {t("ai:extract.notice.earlier")}{" "}
          <Link
            to={`/dashboard/workspace/${workspaceId}/${record.path}`}
            className="underline underline-offset-4"
          >
            {record.number ?? record.title}
          </Link>
        </>
      ),
    });
  }
  if (notes.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1.5" data-testid="reading-notices">
      {notes.map(({ key, note }) => (
        <li
          key={key}
          className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-sm"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{note}</span>
        </li>
      ))}
    </ul>
  );
}

function ValueField({
  id,
  field,
  value,
  read,
  disabled,
  onChange,
  onFocus,
}: {
  id: string;
  field: FieldDef;
  value: string;
  read: ReadValue | undefined;
  disabled?: boolean;
  onChange: (value: string) => void;
  onFocus: () => void;
}) {
  const { t } = useTranslation();
  const problem = valueProblem(field.type, value, field.key);
  const hintId = `${id}-hint`;
  // The printed text helps where reading it could go wrong: a date's order,
  // a field to check, or a value the person changed.
  const printed =
    read?.text &&
    read.text !== value &&
    (read.check || field.type === "date" || value !== (read.value ?? ""))
      ? read.text
      : null;
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} className="min-w-0 truncate">
          {t(`ai:extract.field.${field.key}`)}
        </Label>
        {read?.check && (
          <Badge
            variant={read.check === "not_found" ? "error" : "warning"}
            size="sm"
          >
            {t(`ai:extract.check.${read.check}`)}
          </Badge>
        )}
      </div>
      <Input
        id={id}
        type={field.type === "date" ? "date" : "text"}
        inputMode={
          field.type === "number" || field.type === "percent"
            ? "decimal"
            : field.type === "days"
              ? "numeric"
              : undefined
        }
        value={value}
        disabled={disabled}
        aria-invalid={problem ? true : undefined}
        aria-describedby={printed || problem ? hintId : undefined}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
      />
      {(printed || problem) && (
        <p
          id={hintId}
          className={cn(
            "truncate text-xs",
            problem ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          {problem
            ? t(`ai:extract.problem.${problem}`)
            : t("ai:extract.review.printed", { text: printed })}
        </p>
      )}
    </div>
  );
}
