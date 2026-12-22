import { CalendarCheck } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { DocumentDetail } from "@/fetchers/quality/documents";
import { useReviewDocument } from "@/hooks/mutations/quality/use-documents-mutations";
import { toast } from "@/lib/toast";
import { errorText, shortDate } from "../quality-states";
import { PropertyRow } from "../quality-ui";

/** The intervals offered, in months; another one set through the API shows too. */
export const REVIEW_INTERVALS = [6, 12, 24, 36] as const;

/** The intervals to list: the offered ones plus the document's own. */
export function intervalOptions(current: number | null): number[] {
  return [
    ...new Set([...REVIEW_INTERVALS, ...(current ? [current] : [])]),
  ].sort((a, b) => a - b);
}

/** Periodic review rows of the document's properties. */
export function ReviewProperties({
  document,
  canEdit,
  onInterval,
}: {
  document: DocumentDetail;
  canEdit: boolean;
  onInterval: (months: number | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { review } = document;
  const every = (months: number) =>
    t("quality:documents.review.every", { count: months });
  return (
    <>
      <PropertyRow label={t("quality:documents.review.interval")} htmlFor={id}>
        {canEdit ? (
          <Select
            value={review.intervalMonths ? String(review.intervalMonths) : ""}
            onValueChange={(next) => onInterval(next ? Number(next) : null)}
          >
            <SelectTrigger
              id={id}
              size="sm"
              className="h-8 w-full min-w-0 text-sm sm:h-7"
            >
              <SelectValue>
                {review.intervalMonths
                  ? every(review.intervalMonths)
                  : t("quality:documents.review.none")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">
                {t("quality:documents.review.none")}
              </SelectItem>
              {intervalOptions(review.intervalMonths).map((months) => (
                <SelectItem key={months} value={String(months)}>
                  {every(months)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-[13px]">
            {review.intervalMonths
              ? every(review.intervalMonths)
              : t("quality:documents.review.none")}
          </span>
        )}
      </PropertyRow>
      {review.dueOn && (
        <PropertyRow label={t("quality:documents.review.next")}>
          <span className="flex flex-wrap items-center gap-1.5 text-[13px]">
            {shortDate(`${review.dueOn}T00:00:00`, i18n.language)}
            {review.due && (
              <Badge variant="warning" className="px-1.5 text-[11px]">
                {t("quality:documents.review.dueBadge")}
              </Badge>
            )}
          </span>
        </PropertyRow>
      )}
      {review.lastReviewedAt && (
        <PropertyRow label={t("quality:documents.review.last")}>
          <span className="text-[13px]">
            {review.lastReviewedBy?.name
              ? t("quality:documents.review.lastBy", {
                  date: shortDate(review.lastReviewedAt, i18n.language),
                  name: review.lastReviewedBy.name,
                })
              : shortDate(review.lastReviewedAt, i18n.language)}
          </span>
        </PropertyRow>
      )}
    </>
  );
}

/** The notice that the periodic review day has come, for those who may review. */
export function ReviewDueAlert({
  document,
  onReview,
}: {
  document: DocumentDetail;
  onReview: () => void;
}) {
  const { t, i18n } = useTranslation();
  if (!document.review.due || !document.review.dueOn) return null;
  return (
    <Alert variant="warning">
      <CalendarCheck aria-hidden />
      <AlertTitle>{t("quality:documents.review.dueTitle")}</AlertTitle>
      <AlertDescription>
        <p>
          {t("quality:documents.review.dueDescription", {
            date: shortDate(`${document.review.dueOn}T00:00:00`, i18n.language),
          })}
        </p>
        <Button size="sm" className="mt-1 self-start" onClick={onReview}>
          {t("quality:documents.review.action")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** Records the review with an optional note. */
export function ReviewDialog({
  workspaceId,
  document,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  document: DocumentDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const review = useReviewDocument(workspaceId, document.id);
  const [note, setNote] = useState("");
  const id = useId();
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await review.mutateAsync(note.trim() || null);
      toast.success(t("quality:documents.review.saved"));
      setNote("");
      onOpenChange(false);
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("quality:documents.review.dialogTitle", {
                number: document.number,
              })}
            </DialogTitle>
            <DialogDescription>
              {t("quality:documents.review.dialogDescription", {
                revision: document.effective?.revision ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={id}>{t("quality:documents.review.note")}</Label>
              <Textarea
                id={id}
                value={note}
                maxLength={2000}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={review.isPending}>
              {t("quality:documents.review.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
