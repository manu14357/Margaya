import { MapPin, Package } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type {
  AssetKind,
  AssetStatus,
} from "@/fetchers/asset-register/asset-register";
import { cn } from "@/lib/cn";

export function AssetKindIcon({
  kind,
  className,
}: {
  kind: AssetKind;
  className?: string;
}) {
  const Icon = kind === "location" ? MapPin : Package;
  return (
    <Icon
      aria-hidden
      className={cn("size-3.5 shrink-0 text-muted-foreground", className)}
    />
  );
}

export function useAssetLabels() {
  const { t } = useTranslation();
  return {
    kind: {
      asset: t("assets:kind.asset"),
      location: t("assets:kind.location"),
    } satisfies Record<AssetKind, string>,
    status: {
      in_service: t("assets:status.in_service"),
      out_of_service: t("assets:status.out_of_service"),
      retired: t("assets:status.retired"),
    } satisfies Record<AssetStatus, string>,
  };
}

/** The status in words; colour only adds to it. In service shows nothing. */
export function AssetStatusBadge({
  status,
  always = false,
}: {
  status: AssetStatus;
  /** Show "In service" too, on the asset page. */
  always?: boolean;
}) {
  const labels = useAssetLabels();
  if (status === "in_service" && !always) return null;
  return (
    <Badge
      variant={
        status === "out_of_service"
          ? "warning"
          : status === "retired"
            ? "secondary"
            : "success"
      }
    >
      {labels.status[status]}
    </Badge>
  );
}
