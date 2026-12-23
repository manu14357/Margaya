import { Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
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
import { Textarea } from "@/components/ui/textarea";
import type { PurchaseRequest } from "@/fetchers/purchasing/requests";
import { useCreatePurchaseRequest } from "@/hooks/mutations/purchasing/use-purchase-request-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  itemCode,
  type PurchaseItem,
  PurchaseItemPicker,
} from "./purchase-item-picker";
import { SupplierPicker } from "./supplier-picker";
import {
  FormError,
  FormField,
  orNull,
  useGuardedSave,
  usePurchasingError,
  useSupplierProblem,
} from "./supplier-ui";

const MAX_ITEMS = 50;

type Line = { key: number; item: PurchaseItem | null; quantity: string };

/**
 * Asks for something to be bought. Only the first line is needed; items and
 * a supplier save the buyer work, but a plain sentence is enough.
 */
export function RequestFormDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const nextKey = useRef(0);
  const { canReadItems, canReadSuppliers } = useWorkspacePermission();
  const create = useCreatePurchaseRequest(workspaceId);
  const explain = usePurchasingError();
  const describe = useSupplierProblem();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [neededBy, setNeededBy] = useState("");
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Sent again after a lost answer, it still makes one request.
  const submission = useSubmissionKey();
  const guarded = useGuardedSave<PurchaseRequest>((caught) =>
    setError(explain(caught)),
  );

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setDescription("");
    setNeededBy("");
    setSupplierId(null);
    setLines([]);
    setError(null);
    submission.settle();
  }, [open, submission]);

  const patch = (key: number, change: Partial<Line>) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...change } : line)),
    );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const chosen = lines.filter((line) => line.item !== null);
    if (chosen.some((line) => !isQuantity(line.quantity))) {
      setError(t("purchasing:requests.form.quantityMissing"));
      return;
    }
    const what = {
      title: title.trim(),
      description: orNull(description),
      neededBy: neededBy || null,
      supplierId,
      items: chosen.map((line) => ({
        itemId: line.item?.id ?? "",
        quantity: line.quantity,
      })),
    };
    await guarded.save(async (acknowledgedWarnings) => {
      const request = await create.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      toast.success(
        t("purchasing:requests.form.created", { key: request.key }),
      );
      onOpenChange(false);
      return request;
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>{t("purchasing:requests.form.title")}</DialogTitle>
              <DialogDescription>
                {t("purchasing:requests.form.description")}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              <FormField
                id={id("title")}
                label={t("purchasing:requests.form.what")}
              >
                <Input
                  id={id("title")}
                  value={title}
                  required
                  autoFocus
                  maxLength={500}
                  placeholder={t("purchasing:requests.form.whatExample")}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </FormField>
              {canReadItems() && (
                <div className="space-y-2">
                  {lines.map((line, index) => (
                    <div
                      key={line.key}
                      className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-md border border-border/80 p-2.5 sm:grid-cols-[minmax(0,1fr)_8rem_auto] sm:border-0 sm:p-0"
                    >
                      <PurchaseItemPicker
                        workspaceId={workspaceId}
                        className="col-span-2 sm:col-span-1"
                        label={t("purchasing:requests.form.itemOf", {
                          line: index + 1,
                        })}
                        value={line.item}
                        excludeIds={lines
                          .filter((other) => other.key !== line.key)
                          .map((other) => other.item?.id ?? "")}
                        onChange={(item) => patch(line.key, { item })}
                      />
                      <QuantityInput
                        value={line.quantity}
                        unitCode={line.item?.unit.code}
                        label={t("purchasing:requests.form.quantityOf", {
                          item: line.item
                            ? itemCode(line.item)
                            : String(index + 1),
                        })}
                        placeholder={t("purchasing:requests.form.quantity")}
                        onChange={(quantity) => patch(line.key, { quantity })}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground"
                        aria-label={t("purchasing:requests.form.removeItem", {
                          line: index + 1,
                        })}
                        onClick={() =>
                          setLines((current) =>
                            current.filter((other) => other.key !== line.key),
                          )
                        }
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={lines.length >= MAX_ITEMS}
                    onClick={() =>
                      setLines((current) => [
                        ...current,
                        { key: nextKey.current++, item: null, quantity: "1" },
                      ])
                    }
                  >
                    <Plus aria-hidden />
                    {t("purchasing:requests.form.addItem")}
                  </Button>
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id={id("needed")}
                  label={t("purchasing:requests.form.neededBy")}
                >
                  <Input
                    id={id("needed")}
                    type="date"
                    value={neededBy}
                    onChange={(event) => setNeededBy(event.target.value)}
                  />
                </FormField>
                {canReadSuppliers() && (
                  <FormField
                    id={id("supplier")}
                    label={t("purchasing:requests.form.supplier")}
                  >
                    <SupplierPicker
                      id={id("supplier")}
                      workspaceId={workspaceId}
                      value={supplierId}
                      noneLabel={t("purchasing:requests.form.anySupplier")}
                      onChange={setSupplierId}
                    />
                  </FormField>
                )}
              </div>
              <FormField
                id={id("description")}
                label={t("purchasing:requests.form.why")}
              >
                <Textarea
                  id={id("description")}
                  rows={3}
                  maxLength={5_000}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </FormField>
              <FormError>{error}</FormError>
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="submit"
                loading={create.isPending}
                disabled={!title.trim()}
              >
                {t("purchasing:requests.form.submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <PreflightDialog {...guarded.dialogProps} describe={describe} />
    </>
  );
}
