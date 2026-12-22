import { compareDecimal } from "@margaya/apps";
import { Package, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { inventoryErrorText } from "@/components/inventory/count-errors";
import { stockItemCode } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { QuantityPad, showWhole } from "@/components/inventory/quantity-pad";
import { PickRow } from "@/components/inventory/scan-choices";
import { ScanField } from "@/components/inventory/scan-field";
import {
  type Notice,
  NoticeBar,
  PRIMARY_BUTTON,
} from "@/components/inventory/scan-floor";
import { LoadError } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type MaterialMatch,
  type OrderMaterial,
  scanOrderMaterial,
} from "@/fetchers/production/materials";
import { useMaterialMutations } from "@/hooks/mutations/production/use-material-mutations";
import { useOrderMaterials } from "@/hooks/queries/production/use-materials";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import {
  byLot,
  useDescribeMaterialProblem,
  useMaterialPosting,
} from "./material-ui";

const isNeeded = (material: OrderMaterial) =>
  compareDecimal(material.remaining, "0") > 0;

/**
 * Takes material for one order by scanning labels: scan, see what it is and
 * how much is needed, tap once. Nothing is taken by the scan alone. Built for
 * gloves: large controls, and messages that stay on the page.
 */
export function ScanIssue({
  workspaceId,
  orderId,
  operationId,
}: {
  workspaceId: string;
  orderId: string;
  /** At one operation: its own material comes first. */
  operationId?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const describe = useDescribeMaterialProblem();
  const query = useOrderMaterials(workspaceId, orderId);
  const { issue } = useMaterialMutations(workspaceId, orderId);
  const posting = useMaterialPosting();
  // The API checks work_order:report too; without it the scan only looks.
  const mayTake = useWorkspacePermission().canReportWorkOrders();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [looking, setLooking] = useState(false);
  const [matches, setMatches] = useState<MaterialMatch[]>([]);
  const [chosen, setChosen] = useState<MaterialMatch | null>(null);
  const [quantity, setQuantity] = useState("");
  // Only the newest scan counts: a slow answer never overtakes it.
  const latest = useRef(0);

  const error = (text: string) => setNotice({ tone: "error", text });
  const choose = (match: MaterialMatch) => {
    setMatches([]);
    if (match.needsLot) {
      setChosen(null);
      error(t("production:materials.scan.needsLot", { item: match.item.name }));
      return;
    }
    setNotice(null);
    setChosen(match);
    setQuantity(
      match.item.tracking === "serial"
        ? "1"
        : compareDecimal(match.quantity, "0") > 0
          ? match.quantity
          : "",
    );
  };

  const onCode = async (code: string) => {
    latest.current += 1;
    const turn = latest.current;
    setLooking(true);
    setNotice(null);
    setMatches([]);
    setChosen(null);
    try {
      const found = await scanOrderMaterial(
        { workspaceId, orderId },
        { code, ...(operationId ? { operationId } : {}) },
      );
      if (turn !== latest.current) return;
      const [first] = found.matches;
      if (!first) {
        error(t("production:materials.scan.notOnOrder", { code }));
      } else if (found.matches.length === 1) {
        choose(first);
      } else {
        setMatches(found.matches);
      }
    } catch (caught) {
      if (turn === latest.current) {
        error(inventoryErrorText(caught, t("production:materials.failed")));
      }
    } finally {
      if (turn === latest.current) setLooking(false);
    }
  };

  const submit = () => {
    if (!mayTake || !chosen || !isQuantity(quantity) || posting.pending) return;
    setNotice(null);
    const line = {
      materialId: chosen.materialId,
      quantity,
      // Without a lot the API may split it over several places.
      ...(chosen.lot
        ? {
            binId: chosen.bin?.id ?? null,
            lots: [{ lotId: chosen.lot.id, quantity }],
            scanned: true,
          }
        : {}),
    };
    const done = t("production:materials.scan.done", {
      quantity: format(quantity, chosen.item.unit),
      item: chosen.item.name,
    });
    void posting.run(
      line,
      async (extra) => {
        const sent = await issue.mutateAsync({
          lines: [line],
          ...extra,
          summary: done,
        });
        navigator.vibrate?.(60);
        setChosen(null);
        setNotice({
          tone: "success",
          text: sent.queued ? `${done} ${t("inventory:savedOnDevice")}` : done,
        });
      },
      error,
    );
  };

  if (query.isError) {
    return <LoadError onRetry={() => void query.refetch()} />;
  }
  if (!query.data) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  const { data } = query;
  const waiting = data.materials.filter(
    (material) =>
      isNeeded(material) &&
      (!operationId ||
        !material.operation ||
        material.operation.id === operationId),
  );
  const blocked = chosen?.problems.some(
    (problem) => problem.severity === "block",
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ScanField
        floor
        label={t("production:materials.scan.label")}
        hint={t("production:materials.scan.hint")}
        pending={looking}
        onCode={(code) => void onCode(code)}
      />
      <NoticeBar notice={notice} />
      {matches.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="font-medium text-base">
            {t("production:materials.scan.which")}
          </p>
          {matches.map((match) => (
            <PickRow
              key={`${match.materialId}-${match.lot?.id ?? ""}`}
              floor
              icon={<Package aria-hidden />}
              title={match.item.name}
              detail={match.lot?.number ?? stockItemCode(match.item)}
              onClick={() => choose(match)}
            />
          ))}
        </div>
      )}
      {chosen ? (
        <form
          className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="break-words font-semibold text-lg leading-snug">
                {chosen.item.name}
              </p>
              <p className="break-words text-base text-muted-foreground">
                {[
                  chosen.lot?.number ?? stockItemCode(chosen.item),
                  chosen.bin &&
                    t("production:materials.scan.from", {
                      bin: chosen.bin.code,
                    }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xl"
              aria-label={t("production:materials.scan.cancel")}
              onClick={() => setChosen(null)}
            >
              <X aria-hidden />
            </Button>
          </div>
          {chosen.problems.map((problem) => (
            <p
              key={problem.code}
              role="alert"
              className="break-words text-base text-destructive-foreground"
            >
              {describe(problem)}
            </p>
          ))}
          {!blocked && mayTake && (
            <>
              {chosen.item.tracking !== "serial" && (
                <QuantityPad
                  id={`${id}-quantity`}
                  label={t("production:materials.scan.quantity")}
                  value={quantity}
                  onChange={setQuantity}
                  decimals={chosen.item.decimals}
                  unit={chosen.item.unit}
                />
              )}
              <Button
                ref={showWhole}
                type="submit"
                className={PRIMARY_BUTTON}
                disabled={!isQuantity(quantity)}
                loading={posting.pending}
              >
                {isQuantity(quantity)
                  ? t("production:materials.scan.take", {
                      quantity: format(quantity, chosen.item.unit),
                    })
                  : t("production:materials.issue")}
              </Button>
            </>
          )}
        </form>
      ) : (
        <section className="flex flex-col gap-2">
          <h3 className="font-medium text-base">
            {t("production:materials.scan.waiting")}
          </h3>
          {waiting.length === 0 ? (
            <p className="text-base text-muted-foreground">
              {t("production:materials.scan.nothing")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {waiting.map((material) => {
                const needsLot = byLot(data, material.item.tracking);
                return (
                  <li key={material.id}>
                    <PickRow
                      floor
                      icon={<Package aria-hidden />}
                      title={material.item.name}
                      detail={[
                        stockItemCode(material.item),
                        material.bin?.code,
                        needsLot && t("production:materials.scan.scanIt"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      value={format(material.remaining, material.item.unit)}
                      onClick={() =>
                        choose({
                          materialId: material.id,
                          item: material.item,
                          lot: null,
                          bin: material.bin,
                          quantity: material.remaining,
                          needsLot,
                          problems: [],
                        })
                      }
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      {posting.dialog}
    </div>
  );
}
