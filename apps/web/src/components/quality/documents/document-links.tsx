import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { InstructionPicker } from "@/components/production/instruction-picker";
import {
  type PurchaseItem,
  PurchaseItemPicker,
} from "@/components/purchasing/purchase-item-picker";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DocumentDetail } from "@/fetchers/quality/documents";
import { useLinkDocument } from "@/hooks/mutations/quality/use-documents-mutations";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { toast } from "@/lib/toast";
import { OperationSelect } from "../operation-select";
import { errorText } from "../quality-states";
import { InlineAddForm } from "../quality-ui";

type Kind = "item" | "work_instruction";

/**
 * Links a document to an item, to one operation of the item's method, or to
 * a work instruction. The operation is optional: without it the whole item
 * is linked.
 */
export function DocumentLinkForm({
  workspaceId,
  documentId,
  onDone,
}: {
  workspaceId: string;
  documentId: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const ids = { kind: useId(), item: useId(), op: useId(), wi: useId() };
  const apps = useWorkspaceApps(workspaceId);
  const link = useLinkDocument(workspaceId, documentId);
  const [kind, setKind] = useState<Kind>("item");
  const [item, setItem] = useState<PurchaseItem | null>(null);
  const [operationId, setOperationId] = useState<string | null>(null);
  const [instructionId, setInstructionId] = useState<string | null>(null);
  const target =
    kind === "work_instruction"
      ? instructionId && {
          targetType: "work_instruction" as const,
          targetId: instructionId,
        }
      : operationId
        ? { targetType: "operation" as const, targetId: operationId }
        : item && { targetType: "item" as const, targetId: item.id };
  const kinds: Record<Kind, string> = {
    item: t("quality:documents.linkTypes.itemOrOperation"),
    work_instruction: t("quality:documents.linkTypes.workInstruction"),
  };
  return (
    <InlineAddForm
      label={t("quality:documents.addLink")}
      onSubmit={(event) => {
        event.preventDefault();
        if (!target) return;
        link.mutate(target, {
          onSuccess: onDone,
          onError: (caught) =>
            toast.error(errorText(caught, t("quality:toast.saveError"))),
        });
      }}
      footer={
        <>
          <Button type="button" variant="ghost" size="sm" onClick={onDone}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={!target}
            loading={link.isPending}
          >
            {t("quality:documents.addLink")}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {apps.isEnabled("production") && (
          <div className="space-y-1.5 sm:col-span-2 sm:max-w-64">
            <Label htmlFor={ids.kind}>{t("quality:documents.linkTo")}</Label>
            <Select
              value={kind}
              onValueChange={(next) => next && setKind(next as Kind)}
            >
              <SelectTrigger id={ids.kind}>
                <SelectValue>{kinds[kind]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(kinds) as Kind[]).map((value) => (
                  <SelectItem key={value} value={value}>
                    {kinds[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {kind === "item" ? (
          <>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={ids.item}>
                {t("quality:documents.linkTypes.item")}
              </Label>
              <PurchaseItemPicker
                id={ids.item}
                workspaceId={workspaceId}
                value={item}
                onChange={(next) => {
                  setItem(next);
                  setOperationId(null);
                }}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={ids.op}>
                {t("quality:record.operationOptional")}
              </Label>
              <OperationSelect
                id={ids.op}
                workspaceId={workspaceId}
                itemId={item?.id ?? null}
                value={operationId}
                onChange={setOperationId}
                noneLabel={t("quality:record.wholeItem")}
              />
            </div>
          </>
        ) : (
          <div className="min-w-0 space-y-1.5 sm:col-span-2">
            <Label htmlFor={ids.wi}>
              {t("quality:documents.linkTypes.workInstruction")}
            </Label>
            <InstructionPicker
              id={ids.wi}
              workspaceId={workspaceId}
              value={instructionId}
              onChange={(id) => setInstructionId(id)}
            />
          </div>
        )}
      </div>
    </InlineAddForm>
  );
}

/** Opens a link's target; an operation opens on its item's page. */
export function DocumentLinkTarget({
  workspaceId,
  link,
}: {
  workspaceId: string;
  link: DocumentDetail["links"][number];
}) {
  const { t } = useTranslation();
  const className =
    "min-w-0 truncate rounded-sm text-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  if (link.label === null || link.targetId === null) {
    return (
      <span className="min-w-0 truncate text-muted-foreground text-sm">
        {t("quality:links.hidden")}
      </span>
    );
  }
  if (link.targetType === "work_instruction") {
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/production/instructions/$instructionId"
        params={{ workspaceId, instructionId: link.targetId }}
        className={className}
      >
        {link.label}
      </Link>
    );
  }
  if (link.itemId) {
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/items/item/$itemId"
        params={{ workspaceId, itemId: link.itemId }}
        className={className}
      >
        {link.label}
      </Link>
    );
  }
  return <span className="min-w-0 truncate text-sm">{link.label}</span>;
}
