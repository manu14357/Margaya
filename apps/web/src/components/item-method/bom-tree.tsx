import { ChevronDown, ChevronRight, Download, Repeat } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SectionEmpty } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  exportItemBom,
  type ItemBomNode,
} from "@/fetchers/item-method/item-method";
import { useItemBom } from "@/hooks/queries/item-method/use-item-methods";
import { toast } from "@/lib/toast";
import {
  itemCode,
  MethodLoadError,
  MethodRowsSkeleton,
  MethodStatusBadge,
  useItemMethodLabels,
} from "./item-method-ui";

/** The nodes left showing once the collapsed keys hide their subtrees. */
export function visibleNodes(
  nodes: readonly ItemBomNode[],
  collapsed: ReadonlySet<string>,
) {
  const hidden = new Set<string>();
  return nodes.filter((node) => {
    if (
      node.parentKey &&
      (hidden.has(node.parentKey) || collapsed.has(node.parentKey))
    ) {
      hidden.add(node.key);
      return false;
    }
    return true;
  });
}

/**
 * "How it is made": the exploded BOM as an indented tree, quantities per one
 * unit of the item (with scrap), made parts expandable. A loop is flagged,
 * not walked, and a cap says when the tree was cut short.
 */
export function BomTree({
  workspaceId,
  itemId,
  methodId,
  onOpenItem,
}: {
  workspaceId: string;
  itemId: string;
  /** A version other than the active one, such as a change's draft. */
  methodId?: string;
  onOpenItem?: (itemId: string) => void;
}) {
  const { t } = useTranslation();
  const labels = useItemMethodLabels();
  const query = methodId ? { methodId } : {};
  const { data, isPending, isError, refetch } = useItemBom(
    workspaceId,
    itemId,
    query,
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const nodes = useMemo(
    () => visibleNodes(data?.nodes ?? [], collapsed),
    [data, collapsed],
  );

  if (isPending) return <MethodRowsSkeleton rows={5} />;
  if (isError) return <MethodLoadError onRetry={() => void refetch()} />;
  if (!data.method) {
    return <SectionEmpty>{t("itemMethods:tree.noMethod")}</SectionEmpty>;
  }
  if (data.nodes.length === 0) {
    return <SectionEmpty>{t("itemMethods:tree.empty")}</SectionEmpty>;
  }

  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          {t("itemMethods:tree.summary", {
            version: data.method.version,
            count: data.nodes.length,
          })}
        </p>
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            void exportItemBom(itemId, query)
              .then(({ blob, fileName }) => {
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = fileName;
                link.click();
                URL.revokeObjectURL(url);
              })
              .catch(() => toast.error(t("itemMethods:errors.generic")))
          }
        >
          <Download aria-hidden className="size-3" />
          {t("itemMethods:tree.export")}
        </Button>
      </div>
      {data.truncated && (
        <p role="note" className="text-muted-foreground text-xs">
          {t("itemMethods:tree.truncated")}
        </p>
      )}
      <ul
        aria-label={t("itemMethods:tree.label")}
        className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-md border border-border bg-card"
      >
        {nodes.map((node) => {
          const open = !collapsed.has(node.key);
          return (
            <li
              key={node.key}
              className="flex min-h-10 items-start gap-1.5 py-1.5 pe-3 text-sm pointer-coarse:min-h-11"
              // Indent by level, capped so deep trees stay readable on phones.
              style={{
                paddingInlineStart: `${0.5 + Math.min(node.level - 1, 8) * 0.875}rem`,
              }}
            >
              {node.hasChildren && !node.cycle ? (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-expanded={open}
                  aria-label={
                    open
                      ? t("itemMethods:tree.collapse", { name: node.name })
                      : t("itemMethods:tree.expand", { name: node.name })
                  }
                  onClick={() => toggle(node.key)}
                >
                  {open ? (
                    <ChevronDown aria-hidden />
                  ) : (
                    <ChevronRight aria-hidden />
                  )}
                </Button>
              ) : (
                <span aria-hidden className="inline-block size-6 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {onOpenItem ? (
                    <button
                      type="button"
                      className="font-mono text-primary text-xs underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                      onClick={() => onOpenItem(node.itemId)}
                    >
                      {itemCode(node)}
                    </button>
                  ) : (
                    <span className="font-mono text-muted-foreground text-xs">
                      {itemCode(node)}
                    </span>
                  )}
                  <span className="min-w-0 break-words">{node.name}</span>
                  {node.method?.status === "draft" && (
                    <MethodStatusBadge status="draft" />
                  )}
                  {node.cycle && (
                    <Badge variant="error" size="sm" className="gap-1">
                      <Repeat aria-hidden className="size-3" />
                      {t("itemMethods:tree.loop")}
                    </Badge>
                  )}
                </div>
                <p className="flex flex-wrap gap-x-2 text-muted-foreground text-xs">
                  <span>
                    {labels.lineType[
                      node.lineType as keyof typeof labels.lineType
                    ] ?? node.lineType}
                  </span>
                  {node.operationName && <span>{node.operationName}</span>}
                </p>
              </div>
              <span className="shrink-0 text-end tabular-nums">
                {node.extendedWithScrap}
                <span className="ms-1 text-muted-foreground text-xs">
                  {node.unitCode ?? ""}
                </span>
                {node.extendedWithScrap !== node.extendedQuantity && (
                  <span className="block text-muted-foreground text-xs">
                    {t("itemMethods:tree.withoutScrap", {
                      quantity: node.extendedQuantity,
                    })}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
