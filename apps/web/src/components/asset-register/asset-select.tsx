import { useTranslation } from "react-i18next";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAssets } from "@/hooks/queries/asset-register/use-assets";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { AssetKindIcon } from "./asset-badges";

const NONE = "__none__";

/**
 * Picks one asset or location offered in a project, or none. Renders nothing
 * for people who can't read the register.
 */
export function AssetSelect({
  workspaceId,
  projectId,
  value,
  onChange,
  id,
  className,
  label,
}: {
  workspaceId: string;
  projectId: string;
  value: string | null;
  onChange: (value: string | null) => void;
  id?: string;
  className?: string;
  /** Accessible name when no visible label points at `id`. */
  label?: string;
}) {
  const { t } = useTranslation();
  const { canReadAssets } = useWorkspacePermission();
  const readable = canReadAssets();
  const { data } = useAssets(workspaceId, { projectId }, readable);
  if (!readable) return null;
  const items = (data?.items ?? []).filter(
    (item) => item.status !== "retired" || item.id === value,
  );
  const chosen = items.find((item) => item.id === value);

  return (
    <Select
      value={value ?? NONE}
      onValueChange={(next) =>
        onChange(!next || next === NONE ? null : String(next))
      }
    >
      <SelectTrigger
        id={id}
        aria-label={label}
        className={cn("w-full", className)}
      >
        <SelectValue>
          {chosen ? `${chosen.code} · ${chosen.name}` : t("assets:select.none")}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{t("assets:select.none")}</SelectItem>
        {items.map((item) => (
          <SelectItem key={item.id} value={item.id}>
            <span className="flex min-w-0 items-center gap-2">
              <AssetKindIcon kind={item.kind} />
              <span className="font-mono text-muted-foreground text-xs">
                {item.code}
              </span>
              <span className="truncate">{item.name}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
