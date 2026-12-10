import {
  Archive,
  ArchiveRestore,
  MapPin,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsReadOnlyNotice,
  SettingsSection,
} from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { Site } from "@/fetchers/site/site";
import {
  useCreateSite,
  useDeleteSite,
  useUpdateSite,
} from "@/hooks/mutations/site/use-site-mutations";
import { useAssets } from "@/hooks/queries/asset-register/use-assets";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

const NO_LOCATION = "__none__";

function timeZones(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
}

/** Settings → Sites: the plants, warehouses and offices work happens at. */
export function SitesSettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const [showArchived, setShowArchived] = useState(false);
  const sites = useSites(workspaceId, showArchived);
  const update = useUpdateSite(workspaceId);
  const remove = useDeleteSite(workspaceId);
  const [editing, setEditing] = useState<Site | "new" | null>(null);
  const [deleting, setDeleting] = useState<Site | null>(null);
  const { canReadAssets } = useWorkspacePermission();
  const locations = useAssets(
    workspaceId,
    { kind: "location", parentId: "none", limit: 500 },
    canReadAssets(),
  );
  const locationNames = useMemo(
    () =>
      new Map(
        (locations.data?.items ?? []).map((item) => [item.id, item.name]),
      ),
    [locations.data],
  );
  const archivedToggleId = useId();

  const setArchived = (site: Site, archived: boolean) =>
    update.mutate(
      { siteId: site.id, json: { archived } },
      {
        onSuccess: () =>
          toast.success(
            archived ? t("apps:sites.archived") : t("apps:sites.restored"),
            { description: site.name },
          ),
        onError: () => toast.error(t("apps:sites.saveFailed")),
      },
    );

  const confirmDelete = () => {
    if (!deleting) return;
    const site = deleting;
    remove.mutate(site.id, {
      onSuccess: () => {
        setDeleting(null);
        toast.success(t("apps:sites.deleted"), { description: site.name });
      },
      onError: (error) => {
        setDeleting(null);
        toast.error(
          error instanceof HttpError && error.status === 409
            ? t("apps:sites.inUse")
            : t("apps:sites.deleteFailed"),
        );
      },
    });
  };

  return (
    <>
      {!canManage && (
        <SettingsReadOnlyNotice>
          {t("apps:sites.readOnly")}
        </SettingsReadOnlyNotice>
      )}
      <SettingsSection
        title={t("apps:sites.listTitle")}
        description={t("apps:sites.listDescription")}
        actions={
          <>
            <div className="flex items-center gap-2 pe-2">
              <Switch
                id={archivedToggleId}
                checked={showArchived}
                onCheckedChange={setShowArchived}
              />
              <Label
                htmlFor={archivedToggleId}
                className="font-normal text-muted-foreground text-xs"
              >
                {t("apps:sites.showArchived")}
              </Label>
            </div>
            {canManage && (
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus aria-hidden />
                {t("apps:sites.add")}
              </Button>
            )}
          </>
        }
      >
        {sites.isPending ? (
          <SettingsGroup>
            {[0, 1].map((row) => (
              <div key={row} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-4 flex-1" />
              </div>
            ))}
          </SettingsGroup>
        ) : sites.isError ? (
          <SettingsGroup>
            <SettingsGroupMessage tone="error">
              {t("apps:sites.loadError")}{" "}
              <Button
                variant="link"
                size="xs"
                onClick={() => void sites.refetch()}
              >
                {t("apps:gate.retry")}
              </Button>
            </SettingsGroupMessage>
          </SettingsGroup>
        ) : sites.data.length === 0 ? (
          <SettingsEmptyState
            icon={<MapPin aria-hidden />}
            title={t("apps:sites.emptyTitle")}
            description={t("apps:sites.emptyDescription")}
            action={
              canManage ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing("new")}
                >
                  <Plus aria-hidden />
                  {t("apps:sites.add")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <SettingsGroup>
            <ul aria-label={t("apps:sites.listTitle")}>
              {sites.data.map((site) => {
                const location = site.registerItemId
                  ? locationNames.get(site.registerItemId)
                  : undefined;
                return (
                  <li
                    key={site.id}
                    className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0"
                  >
                    <code className="max-w-24 shrink-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                      {site.code}
                    </code>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            "min-w-0 truncate font-medium text-sm",
                            site.archivedAt && "text-muted-foreground",
                          )}
                        >
                          {site.name}
                        </span>
                        {site.archivedAt && (
                          <Badge variant="outline" size="sm">
                            {t("apps:sites.archivedBadge")}
                          </Badge>
                        )}
                      </div>
                      <p className="truncate text-muted-foreground text-xs">
                        {[site.timezone, location]
                          .filter(Boolean)
                          .join(" · ") || t("apps:sites.noDetails")}
                      </p>
                    </div>
                    {canManage && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("apps:sites.editAria", {
                            name: site.name,
                          })}
                          onClick={() => setEditing(site)}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={
                            site.archivedAt
                              ? t("apps:sites.restoreAria", { name: site.name })
                              : t("apps:sites.archiveAria", { name: site.name })
                          }
                          onClick={() => setArchived(site, !site.archivedAt)}
                        >
                          {site.archivedAt ? (
                            <ArchiveRestore aria-hidden />
                          ) : (
                            <Archive aria-hidden />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive-foreground"
                          aria-label={t("apps:sites.deleteAria", {
                            name: site.name,
                          })}
                          onClick={() => setDeleting(site)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </SettingsGroup>
        )}
      </SettingsSection>

      {editing !== null && (
        <SiteDialog
          workspaceId={workspaceId}
          site={editing === "new" ? null : editing}
          locations={locations.data?.items ?? []}
          onClose={() => setEditing(null)}
        />
      )}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("apps:sites.deleteTitle", { name: deleting?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("apps:sites.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t("apps:settings.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={confirmDelete}
            >
              {t("apps:sites.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SiteDialog({
  workspaceId,
  site,
  locations,
  onClose,
}: {
  workspaceId: string;
  site: Site | null;
  locations: { id: string; name: string }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const create = useCreateSite(workspaceId);
  const update = useUpdateSite(workspaceId);
  const [code, setCode] = useState(site?.code ?? "");
  const [name, setName] = useState(site?.name ?? "");
  const [timezone, setTimezone] = useState(site?.timezone ?? "");
  const [locationId, setLocationId] = useState(
    site?.registerItemId ?? NO_LOCATION,
  );
  const [error, setError] = useState<string | null>(null);
  const ids = {
    code: useId(),
    name: useId(),
    timezone: useId(),
    zones: useId(),
    location: useId(),
    error: useId(),
  };
  const zones = useMemo(timeZones, []);
  const pending = create.isPending || update.isPending;
  const locationName =
    locationId === NO_LOCATION
      ? t("apps:sites.noLocation")
      : (locations.find((item) => item.id === locationId)?.name ??
        t("apps:sites.unknownLocation"));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const body = {
      code: code.trim(),
      name: name.trim(),
      timezone: timezone.trim() || null,
      registerItemId: locationId === NO_LOCATION ? null : locationId,
    };
    try {
      if (site) {
        await update.mutateAsync({ siteId: site.id, json: body });
      } else {
        await create.mutateAsync(body);
      }
      toast.success(site ? t("apps:sites.saved") : t("apps:sites.created"));
      onClose();
    } catch (caught) {
      setError(
        caught instanceof HttpError && caught.status === 409
          ? t("apps:sites.taken")
          : caught instanceof HttpError && caught.status === 400
            ? t("apps:sites.invalid")
            : t("apps:sites.saveFailed"),
      );
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {site ? t("apps:sites.editTitle") : t("apps:sites.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("apps:sites.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
              <div className="space-y-1.5">
                <Label htmlFor={ids.code}>{t("apps:sites.code")}</Label>
                <Input
                  id={ids.code}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  maxLength={20}
                  pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"
                  required
                  autoFocus
                  aria-describedby={error ? ids.error : undefined}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.name}>{t("apps:sites.name")}</Label>
                <Input
                  id={ids.name}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.timezone}>{t("apps:sites.timezone")}</Label>
              <Input
                id={ids.timezone}
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
                list={ids.zones}
                placeholder={t("apps:sites.timezonePlaceholder")}
                autoComplete="off"
              />
              <datalist id={ids.zones}>
                {zones.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
            </div>
            {locations.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor={ids.location}>{t("apps:sites.location")}</Label>
                <Select
                  value={locationId}
                  onValueChange={(value) => setLocationId(value ?? NO_LOCATION)}
                >
                  <SelectTrigger id={ids.location} className="w-full">
                    <SelectValue>{locationName}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_LOCATION}>
                      {t("apps:sites.noLocation")}
                    </SelectItem>
                    {locations.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-muted-foreground text-xs">
                  {t("apps:sites.locationHint")}
                </p>
              </div>
            )}
            {error && (
              <p
                id={ids.error}
                role="alert"
                className="text-destructive text-sm"
              >
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("apps:settings.cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {site ? t("apps:sites.save") : t("apps:sites.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
