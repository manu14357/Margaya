import { Link } from "@tanstack/react-router";
import { Check, ExternalLink, MapPin, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import type { LinkedAsset } from "@/fetchers/asset-register/asset-register";
import { useSetTaskAssets } from "@/hooks/mutations/asset-register/use-asset-mutations";
import {
  useAssets,
  useTaskAssets,
} from "@/hooks/queries/asset-register/use-assets";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { toast } from "@/lib/toast";
import { AssetKindIcon, AssetStatusBadge } from "./asset-badges";

const MAX_ASSETS_PER_TASK = 20;

const optionClassName =
  "flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent/50 disabled:pointer-events-none disabled:opacity-64";

function matches(query: string, item: { name: string; code: string }) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    item.name.toLowerCase().includes(needle) ||
    item.code.toLowerCase().includes(needle)
  );
}

/**
 * The searchable list a task's assets and locations are picked from. Mounted
 * only while the popover is open, since it loads the project's register.
 */
export function TaskAssetOptions({
  workspaceId,
  projectId,
  linked,
  pending,
  onToggle,
}: {
  workspaceId: string;
  projectId: string;
  linked: LinkedAsset[];
  pending: boolean;
  onToggle: (asset: LinkedAsset, add: boolean) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const { data, isLoading, isError } = useAssets(workspaceId, { projectId });

  useEffect(() => {
    const handle = setTimeout(() => searchRef.current?.focus(), 50);
    return () => clearTimeout(handle);
  }, []);

  const linkedIds = useMemo(
    () => new Set(linked.map((asset) => asset.id)),
    [linked],
  );
  const candidates = useMemo(
    () =>
      (data?.items ?? []).filter(
        (item) =>
          !linkedIds.has(item.id) &&
          item.status !== "retired" &&
          matches(query, item),
      ),
    [data, linkedIds, query],
  );
  const full = linked.length >= MAX_ASSETS_PER_TASK;

  return (
    <>
      <div className="flex items-center gap-2 border-border border-b p-2">
        <Search aria-hidden className="size-3 text-muted-foreground" />
        <Input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("assets:picker.search")}
          aria-label={t("assets:picker.search")}
          className="h-auto border-none p-0 shadow-none focus-visible:ring-0 !bg-transparent"
        />
      </div>
      <div className="max-h-80 overflow-y-auto py-1">
        {linked.filter((asset) => matches(query, asset)).length > 0 && (
          <>
            <p className="px-2 pt-1.5 pb-1 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
              {t("assets:picker.linked")}
            </p>
            {linked
              .filter((asset) => matches(query, asset))
              .map((asset) => (
                <div key={asset.id} className="flex items-center">
                  <button
                    type="button"
                    className={optionClassName}
                    disabled={pending}
                    aria-pressed
                    title={t("assets:picker.unlink", { name: asset.name })}
                    onClick={() => onToggle(asset, false)}
                  >
                    <AssetKindIcon kind={asset.kind} />
                    <span className="shrink-0 font-mono text-muted-foreground">
                      {asset.code}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {asset.name}
                    </span>
                    <Check aria-hidden className="size-3.5 shrink-0" />
                  </button>
                  <Link
                    to="/dashboard/workspace/$workspaceId/assets/$assetId"
                    params={{ workspaceId, assetId: asset.id }}
                    className="mr-1 rounded p-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    aria-label={t("assets:picker.open", { name: asset.name })}
                  >
                    <ExternalLink aria-hidden className="size-3.5" />
                  </Link>
                </div>
              ))}
          </>
        )}
        <p className="px-2 pt-1.5 pb-1 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
          {t("assets:picker.available")}
        </p>
        {isLoading ? (
          <div className="flex flex-col gap-1.5 px-2 py-1">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
          </div>
        ) : isError ? (
          <p
            role="alert"
            className="px-2 py-1.5 text-destructive-foreground text-xs"
          >
            {t("assets:picker.loadError")}
          </p>
        ) : candidates.length === 0 ? (
          <p className="px-2 py-1.5 text-muted-foreground text-xs">
            {t("assets:picker.none")}
          </p>
        ) : (
          candidates.map((item) => (
            <button
              key={item.id}
              type="button"
              className={optionClassName}
              disabled={pending || full}
              onClick={() =>
                onToggle(
                  {
                    id: item.id,
                    kind: item.kind,
                    name: item.name,
                    code: item.code,
                    status: item.status,
                    parentId: item.parentId,
                  },
                  true,
                )
              }
            >
              <AssetKindIcon kind={item.kind} />
              <span className="shrink-0 font-mono text-muted-foreground">
                {item.code}
              </span>
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <AssetStatusBadge status={item.status} />
            </button>
          ))
        )}
        {full && (
          <p className="px-2 py-1.5 text-muted-foreground text-xs">
            {t("assets:picker.full", { count: MAX_ASSETS_PER_TASK })}
          </p>
        )}
      </div>
    </>
  );
}

/**
 * The "Assets" property of the task sidebar: the task's linked assets and
 * locations, and a picker for people who may change them.
 */
export default function TaskAssetsProperty({
  task,
  layout,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { canReadAssets, canUpdateAssets, canUpdateTasks } =
    useWorkspacePermission();
  const readable = canReadAssets();
  const { data } = useTaskAssets(task.id, readable);
  const setAssets = useSetTaskAssets(task.id);
  const linked = data ?? [];
  const stack = layout === "stack";

  if (!readable) return null;
  const editable = canUpdateTasks() && canUpdateAssets();

  const toggle = (asset: LinkedAsset, add: boolean) => {
    const next = add
      ? [...linked.map((item) => item.id), asset.id]
      : linked.filter((item) => item.id !== asset.id).map((item) => item.id);
    setAssets.mutate(next, {
      onError: (error) => {
        toast.error(error.message || t("assets:picker.error"));
      },
    });
  };

  const summary =
    linked.length === 0
      ? !stack
        ? t("assets:picker.chip")
        : editable
          ? t("assets:picker.add")
          : t("assets:picker.noneLinked")
      : stack
        ? linked.map((asset) => asset.code).join(", ")
        : linked.length === 1
          ? (linked[0]?.code ?? "")
          : t("assets:picker.count", { count: linked.length });

  const trigger = (
    <Button
      variant="ghost"
      size="sm"
      disabled={!editable && linked.length === 0}
      title={
        linked.length > 0
          ? linked.map((asset) => `${asset.code} · ${asset.name}`).join("\n")
          : t("assets:picker.label")
      }
      className={cn("h-7 justify-start gap-1.5 px-1.5", stack && "w-full")}
    >
      <MapPin aria-hidden className="size-3.5 text-muted-foreground" />
      <span
        className={cn(
          "min-w-0 truncate font-semibold text-xs",
          linked.length === 0 && "text-muted-foreground",
        )}
      >
        {summary}
      </span>
      <span className="sr-only">{t("assets:picker.label")}</span>
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        className="w-80 max-w-[calc(100vw-2rem)] p-0"
        align="start"
      >
        {open &&
          (editable ? (
            <TaskAssetOptions
              workspaceId={workspaceId}
              projectId={task.projectId}
              linked={linked}
              pending={setAssets.isPending}
              onToggle={toggle}
            />
          ) : (
            <ul className="py-1">
              {linked.map((asset) => (
                <li key={asset.id}>
                  <Link
                    to="/dashboard/workspace/$workspaceId/assets/$assetId"
                    params={{ workspaceId, assetId: asset.id }}
                    className={optionClassName}
                  >
                    <AssetKindIcon kind={asset.kind} />
                    <span className="shrink-0 font-mono text-muted-foreground">
                      {asset.code}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {asset.name}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ))}
      </PopoverContent>
    </Popover>
  );
}
