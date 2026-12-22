import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ReasonSelect,
  useHasReasons,
} from "@/components/inventory/document-fields";
import { StockItemPicker } from "@/components/inventory/pickers";
import { warningCodes } from "@/components/production/batches-tab";
import { useExplainPosting } from "@/components/production/explain-posting";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { useConvertUnit } from "@/hooks/mutations/production/use-extras-mutations";
import { toast } from "@/lib/toast";

// A serial unit in stock becomes a unit of another serial item with
// the same number (a variant, a rework into another part). One adjustment,
// and the genealogy keeps the link between the two.

export function ConvertUnitDialog({
  workspaceId,
  lot,
  open,
  onOpenChange,
  onDone,
}: {
  workspaceId: string;
  lot: { id: string; number: string; item: { id: string } };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Instead of opening the new unit's lot page, as the floor does. */
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const explain = useExplainPosting();
  const id = useId();
  const navigate = useNavigate();
  const convert = useConvertUnit(workspaceId);
  const [toItemId, setToItemId] = useState<string | null>(null);
  const hasReasons = useHasReasons(workspaceId);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setToItemId(null);
    setReasonId(null);
    setNote("");
    setWarnings([]);
    setError(null);
    onOpenChange(false);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      title={t("lots:convert.title", { number: lot.number })}
      description={t("lots:convert.description")}
      submitLabel={t("lots:convert.submit")}
      submitDisabled={
        !toItemId ||
        toItemId === lot.item.id ||
        !(hasReasons ? reasonId : note.trim())
      }
      pending={convert.isPending}
      error={error}
      onSubmit={() => {
        if (!toItemId) return;
        setError(null);
        convert.mutate(
          {
            lotId: lot.id,
            toItemId,
            reasonId,
            note: note.trim() || null,
            acknowledgedWarnings: warnings,
          },
          {
            onSuccess: (done) => {
              toast.success(t("lots:convert.done", { number: done.number }));
              close();
              if (onDone) {
                onDone();
                return;
              }
              void navigate({
                to: "/dashboard/workspace/$workspaceId/lots/lot/$lotId",
                params: { workspaceId, lotId: done.lotId },
              });
            },
            onError: (caught) => {
              const codes = warningCodes(caught);
              if (codes.length > 0) setWarnings(codes);
              setError(explain(caught));
            },
          },
        );
      }}
    >
      <FormField id={`${id}-item`} label={t("lots:convert.item")}>
        <StockItemPicker
          id={`${id}-item`}
          workspaceId={workspaceId}
          value={toItemId}
          onChange={(itemId) => {
            setToItemId(itemId);
            setWarnings([]);
          }}
        />
      </FormField>
      {hasReasons && (
        <FormField
          id={`${id}-reason`}
          label={t("inventory:documents.line.reason")}
        >
          <ReasonSelect
            id={`${id}-reason`}
            workspaceId={workspaceId}
            value={reasonId}
            onChange={setReasonId}
            scrap={false}
          />
        </FormField>
      )}
      <FormField
        id={`${id}-note`}
        label={
          hasReasons
            ? t("lots:convert.note")
            : t("inventory:documents.line.why")
        }
      >
        <Input
          id={`${id}-note`}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
