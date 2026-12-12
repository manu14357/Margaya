import { Link } from "@tanstack/react-router";
import { Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  MetaLine,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { ReasonDialog } from "@/components/purchasing/order-step-dialogs";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { OrderStockDocument } from "@/fetchers/production/materials";
import { useMaterialMutations } from "@/hooks/mutations/production/use-material-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import {
  isMovable,
  type MaterialOrder,
  useDescribeMaterialProblem,
} from "./material-ui";

const SHOWN = 5;

/** A stock document's number, a link when this person can open it. */
export function StockDocumentLink({
  workspaceId,
  id,
  number,
  opens,
}: {
  workspaceId: string;
  id: string;
  number: string;
  opens: boolean;
}) {
  return opens ? (
    <Link
      to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
      params={{ workspaceId, documentId: id }}
      className={`font-medium font-mono text-sm ${TEXT_LINK}`}
    >
      {number}
    </Link>
  ) : (
    <span className="font-medium font-mono text-sm">{number}</span>
  );
}

/**
 * What was issued, returned or received, newest first. A mistake is taken
 * back here; the order's figures follow.
 */
export function StockMoves({
  workspaceId,
  order,
  documents,
  inventory,
  unit,
}: {
  workspaceId: string;
  order: MaterialOrder;
  documents: readonly OrderStockDocument[];
  inventory: boolean;
  /** Finished goods have one unit; material has one for each line. */
  unit?: string;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const format = useFormatQuantity();
  const time = (value: string) =>
    new Date(value).toLocaleTimeString(i18n.language, {
      hour: "2-digit",
      minute: "2-digit",
    });
  const describe = useDescribeMaterialProblem();
  const { canReadStock, canAdjustStock } = useWorkspacePermission();
  const { takeBack, undo } = useMaterialMutations(workspaceId, order.id);
  const [all, setAll] = useState(false);
  const [asked, setAsked] = useState<{
    id: string;
    number: string;
    /** One's own issue of the last hour: undone without stock:adjust. */
    own: boolean;
  } | null>(null);
  const [asking, setAsking] = useState(false);
  if (documents.length === 0) return null;
  const opens = inventory && canReadStock();
  const mayTakeBack = canAdjustStock() && isMovable(order);
  const label = (document: OrderStockDocument) =>
    document.kind === "receipt"
      ? t("production:output.received")
      : document.direction === "in"
        ? t("production:materials.moves.returned")
        : t("production:materials.moves.issued");

  return (
    <>
      <SectionList>
        {(all ? documents : documents.slice(0, SHOWN)).map((document) => (
          <li
            key={document.id}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2"
          >
            <StockDocumentLink
              workspaceId={workspaceId}
              id={document.id}
              number={document.number}
              opens={opens}
            />
            <MetaLine
              className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1"
              parts={[
                label(document),
                unit
                  ? format(document.quantity, unit)
                  : t("production:materials.moves.lines", {
                      count: document.lines,
                    }),
                document.postingDate && day(document.postingDate),
                // Taken by itself with a receipt of finished goods.
                document.kind === "issue" && document.reference,
              ]}
            />
            {document.status === "voided" ? (
              <Badge variant="secondary">
                {t("production:materials.moves.takenBack")}
              </Badge>
            ) : mayTakeBack ? (
              <Button
                variant="ghost"
                size="xs"
                aria-label={t("production:materials.moves.takeBackOne", {
                  number: document.number,
                })}
                onClick={() => {
                  setAsked({
                    id: document.id,
                    number: document.number,
                    own: false,
                  });
                  setAsking(true);
                }}
              >
                <Undo2 aria-hidden />
                {t("production:materials.moves.takeBack")}
              </Button>
            ) : (
              document.undoUntil &&
              isMovable(order) && (
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={t("production:materials.moves.undoOne", {
                    number: document.number,
                  })}
                  title={t("production:materials.moves.undoUntil", {
                    time: time(document.undoUntil),
                  })}
                  onClick={() => {
                    setAsked({
                      id: document.id,
                      number: document.number,
                      own: true,
                    });
                    setAsking(true);
                  }}
                >
                  <Undo2 aria-hidden />
                  {t("production:materials.moves.undo")}
                </Button>
              )
            )}
          </li>
        ))}
        {!all && documents.length > SHOWN && (
          <li className="px-1.5 py-1">
            <Button variant="ghost" size="xs" onClick={() => setAll(true)}>
              {t("production:materials.moves.showAll", {
                count: documents.length,
              })}
            </Button>
          </li>
        )}
      </SectionList>
      <ReasonDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("production:materials.moves.takeBackTitle", {
          number: asked?.number ?? "",
        })}
        description={
          asked?.own
            ? t("production:materials.moves.undoDescription")
            : t("production:materials.moves.takeBackDescription")
        }
        submitLabel={
          asked?.own
            ? t("production:materials.moves.undo")
            : t("production:materials.moves.takeBack")
        }
        required={!asked?.own}
        pending={takeBack.isPending || undo.isPending}
        onSubmit={async (reason) => {
          if (!asked || (!asked.own && !reason)) return;
          try {
            if (asked.own) {
              await undo.mutateAsync({
                documentId: asked.id,
                reason: reason || undefined,
              });
            } else if (reason) {
              await takeBack.mutateAsync({ documentId: asked.id, reason });
            }
          } catch (caught) {
            // There is nothing to accept here: the reasons go in the dialog.
            const refused = readPreflight(caught);
            if (!refused) throw caught;
            throw new HttpError(422, refused.problems.map(describe).join(" "));
          }
          toast.success(
            t("production:materials.moves.takenBackToast", {
              number: asked.number,
            }),
          );
        }}
      />
    </>
  );
}
