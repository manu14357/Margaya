import { statement } from "@margaya/permissions";
import { Copy, KeyRound, Pencil, Plus, Puzzle, Trash2 } from "lucide-react";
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
import type {
  ExtensionPlacement,
  WorkspaceExtension,
} from "@/fetchers/workspace-extension/extensions";
import {
  useCreateExtension,
  useDeleteExtension,
  useExtensions,
  useRotateExtensionSecret,
  useUpdateExtension,
} from "@/hooks/queries/workspace-extension/use-extensions";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

const NAME_MAX = 60;
const EVERYONE = "__everyone__";
const PERMISSION_PATTERN = /^[a-z_]+:[a-z_]+$/;

/** Every `resource:action` the API knows, for the "who sees it" field. */
const PERMISSIONS: string[] = Object.entries(
  statement as Record<string, readonly string[]>,
).flatMap(([resource, actions]) =>
  actions.map((action) => `${resource}:${action}`),
);
const KNOWN_PERMISSIONS = new Set(PERMISSIONS);

export function isKnownPermission(value: string) {
  return PERMISSION_PATTERN.test(value) && KNOWN_PERMISSIONS.has(value);
}

function originOf(url: string) {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/**
 * Settings → Extensions: the workspace's own small apps, shown as a project
 * tab or a task button in a sandboxed frame with a signed context token.
 */
export function ExtensionsSettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const extensions = useExtensions(workspaceId, canManage);
  const update = useUpdateExtension(workspaceId);
  const rotate = useRotateExtensionSecret(workspaceId);
  const remove = useDeleteExtension(workspaceId);
  const [editing, setEditing] = useState<WorkspaceExtension | "new" | null>(
    null,
  );
  const [deleting, setDeleting] = useState<WorkspaceExtension | null>(null);
  const [rotating, setRotating] = useState<WorkspaceExtension | null>(null);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(
    null,
  );

  if (!canManage) {
    return (
      <SettingsReadOnlyNotice>
        {t("settings:extensions.adminsOnly")}
      </SettingsReadOnlyNotice>
    );
  }

  const placementLabel = (placement: ExtensionPlacement) =>
    placement === "project_tab"
      ? t("settings:extensions.placement.projectTab")
      : t("settings:extensions.placement.taskButton");

  const setEnabled = (extension: WorkspaceExtension, enabled: boolean) =>
    update.mutate(
      { extensionId: extension.id, json: { enabled } },
      {
        onSuccess: () =>
          toast.success(
            enabled
              ? t("settings:extensions.turnedOn")
              : t("settings:extensions.turnedOff"),
            { description: extension.name },
          ),
        onError: () => toast.error(t("settings:extensions.saveFailed")),
      },
    );

  const confirmRotate = () => {
    if (!rotating) return;
    const extension = rotating;
    rotate.mutate(extension.id, {
      onSuccess: (result) => {
        setRotating(null);
        setSecret({ name: extension.name, value: result.secret });
      },
      onError: () => {
        setRotating(null);
        toast.error(t("settings:extensions.saveFailed"));
      },
    });
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const extension = deleting;
    remove.mutate(extension.id, {
      onSuccess: () => {
        setDeleting(null);
        toast.success(t("settings:extensions.deleted"), {
          description: extension.name,
        });
      },
      onError: () => {
        setDeleting(null);
        toast.error(t("settings:extensions.deleteFailed"));
      },
    });
  };

  return (
    <>
      <SettingsSection
        title={t("settings:extensions.listTitle")}
        description={t("settings:extensions.listDescription")}
        actions={
          (extensions.data?.length ?? 0) > 0 ? (
            <Button
              size="sm"
              data-tip="extensions.add"
              onClick={() => setEditing("new")}
            >
              <Plus aria-hidden />
              {t("settings:extensions.add")}
            </Button>
          ) : undefined
        }
      >
        {extensions.isPending ? (
          <SettingsGroup>
            {[0, 1].map((row) => (
              <div key={row} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-4 flex-1" />
              </div>
            ))}
          </SettingsGroup>
        ) : extensions.isError ? (
          <SettingsGroup>
            <SettingsGroupMessage tone="error">
              {t("settings:extensions.loadError")}{" "}
              <Button
                variant="link"
                size="xs"
                onClick={() => void extensions.refetch()}
              >
                {t("settings:extensions.retry")}
              </Button>
            </SettingsGroupMessage>
          </SettingsGroup>
        ) : extensions.data.length === 0 ? (
          <SettingsEmptyState
            icon={<Puzzle aria-hidden />}
            title={t("settings:extensions.emptyTitle")}
            description={t("settings:extensions.emptyDescription")}
            action={
              <Button
                size="sm"
                variant="outline"
                data-tip="extensions.add"
                onClick={() => setEditing("new")}
              >
                <Plus aria-hidden />
                {t("settings:extensions.add")}
              </Button>
            }
          />
        ) : (
          <SettingsGroup>
            <ul aria-label={t("settings:extensions.listTitle")}>
              {extensions.data.map((extension) => (
                <li
                  key={extension.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 last:border-b-0 sm:flex-nowrap"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="min-w-0 truncate font-medium text-sm">
                        {extension.name}
                      </span>
                      <Badge variant="outline" size="sm">
                        {placementLabel(extension.placement)}
                      </Badge>
                    </div>
                    <p className="truncate text-muted-foreground text-xs">
                      {originOf(extension.url)} ·{" "}
                      {extension.permission
                        ? t("settings:extensions.seenWith", {
                            permission: extension.permission,
                          })
                        : t("settings:extensions.seenByEveryone")}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Switch
                      checked={extension.enabled}
                      aria-label={t("settings:extensions.enabledAria", {
                        name: extension.name,
                      })}
                      onCheckedChange={(next) => setEnabled(extension, next)}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("settings:extensions.editAria", {
                        name: extension.name,
                      })}
                      onClick={() => setEditing(extension)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("settings:extensions.rotateAria", {
                        name: extension.name,
                      })}
                      title={t("settings:extensions.secretEnding", {
                        last4: extension.secretLast4,
                      })}
                      onClick={() => setRotating(extension)}
                    >
                      <KeyRound aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-destructive-foreground"
                      aria-label={t("settings:extensions.deleteAria", {
                        name: extension.name,
                      })}
                      onClick={() => setDeleting(extension)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </SettingsGroup>
        )}
      </SettingsSection>

      <SettingsSection
        title={t("settings:extensions.howTitle")}
        description={t("settings:extensions.howDescription")}
      >
        <SettingsGroup>
          <ol
            data-tip="extensions.how"
            className="list-decimal space-y-1.5 py-3 ps-9 pe-4 text-muted-foreground text-sm"
          >
            <li>{t("settings:extensions.howStep1")}</li>
            <li>{t("settings:extensions.howStep2")}</li>
            <li>{t("settings:extensions.howStep3")}</li>
          </ol>
        </SettingsGroup>
      </SettingsSection>

      {editing !== null && (
        <ExtensionDialog
          workspaceId={workspaceId}
          extension={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onCreated={(name, value) => setSecret({ name, value })}
        />
      )}

      <SecretDialog secret={secret} onClose={() => setSecret(null)} />

      <AlertDialog
        open={rotating !== null}
        onOpenChange={(open) => {
          if (!open) setRotating(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings:extensions.rotateTitle", {
                name: rotating?.name ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings:extensions.rotateDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setRotating(null)}>
              {t("settings:extensions.cancel")}
            </Button>
            <Button loading={rotate.isPending} onClick={confirmRotate}>
              {t("settings:extensions.rotate")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings:extensions.deleteTitle", {
                name: deleting?.name ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings:extensions.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t("settings:extensions.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={confirmDelete}
            >
              {t("settings:extensions.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ExtensionDialog({
  workspaceId,
  extension,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  extension: WorkspaceExtension | null;
  onClose: () => void;
  onCreated: (name: string, secret: string) => void;
}) {
  const { t } = useTranslation();
  const create = useCreateExtension(workspaceId);
  const update = useUpdateExtension(workspaceId);
  const [name, setName] = useState(extension?.name ?? "");
  const [url, setUrl] = useState(extension?.url ?? "");
  const [placement, setPlacement] = useState<ExtensionPlacement>(
    extension?.placement ?? "project_tab",
  );
  const [audience, setAudience] = useState(
    extension?.permission ? "permission" : EVERYONE,
  );
  const [permission, setPermission] = useState(extension?.permission ?? "");
  const [error, setError] = useState<string | null>(null);
  const ids = {
    name: useId(),
    url: useId(),
    placement: useId(),
    audience: useId(),
    permission: useId(),
    permissions: useId(),
    error: useId(),
  };
  const pending = create.isPending || update.isPending;
  const placements = useMemo(
    () =>
      [
        {
          value: "project_tab",
          label: t("settings:extensions.placement.projectTab"),
        },
        {
          value: "task_button",
          label: t("settings:extensions.placement.taskButton"),
        },
      ] as const,
    [t],
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const chosen = audience === EVERYONE ? null : permission.trim();
    if (chosen !== null && !isKnownPermission(chosen)) {
      setError(t("settings:extensions.unknownPermission"));
      return;
    }
    const body = {
      name: name.trim(),
      url: url.trim(),
      placement,
      permission: chosen,
    };
    try {
      if (extension) {
        await update.mutateAsync({ extensionId: extension.id, json: body });
        toast.success(t("settings:extensions.saved"), {
          description: body.name,
        });
      } else {
        const result = await create.mutateAsync(body);
        onCreated(result.extension.name, result.secret);
      }
      onClose();
    } catch (caught) {
      setError(
        caught instanceof HttpError && caught.status === 400
          ? t("settings:extensions.invalid")
          : caught instanceof HttpError && caught.status === 422
            ? t("settings:extensions.tooMany")
            : t("settings:extensions.saveFailed"),
      );
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {extension
                ? t("settings:extensions.editTitle")
                : t("settings:extensions.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("settings:extensions.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>{t("settings:extensions.name")}</Label>
              <Input
                id={ids.name}
                value={name}
                maxLength={NAME_MAX}
                required
                autoFocus
                placeholder={t("settings:extensions.namePlaceholder")}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.url}>{t("settings:extensions.url")}</Label>
              <Input
                id={ids.url}
                type="url"
                inputMode="url"
                value={url}
                maxLength={2048}
                required
                placeholder="https://"
                onChange={(event) => setUrl(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                {t("settings:extensions.urlHint")}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.placement}>
                {t("settings:extensions.where")}
              </Label>
              <Select
                value={placement}
                onValueChange={(value) =>
                  setPlacement((value ?? "project_tab") as ExtensionPlacement)
                }
              >
                <SelectTrigger id={ids.placement} className="w-full">
                  <SelectValue>
                    {placements.find((option) => option.value === placement)
                      ?.label ?? ""}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {placements.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.audience}>
                {t("settings:extensions.who")}
              </Label>
              <Select
                value={audience}
                onValueChange={(value) => setAudience(value ?? EVERYONE)}
              >
                <SelectTrigger id={ids.audience} className="w-full">
                  <SelectValue>
                    {audience === EVERYONE
                      ? t("settings:extensions.whoEveryone")
                      : t("settings:extensions.whoPermission")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERYONE}>
                    {t("settings:extensions.whoEveryone")}
                  </SelectItem>
                  <SelectItem value="permission">
                    {t("settings:extensions.whoPermission")}
                  </SelectItem>
                </SelectContent>
              </Select>
              {audience !== EVERYONE && (
                <>
                  <Input
                    id={ids.permission}
                    value={permission}
                    list={ids.permissions}
                    required
                    aria-label={t("settings:extensions.permission")}
                    placeholder="task:update"
                    className="font-mono"
                    onChange={(event) => setPermission(event.target.value)}
                  />
                  <datalist id={ids.permissions}>
                    {PERMISSIONS.map((value) => (
                      <option key={value} value={value} />
                    ))}
                  </datalist>
                  <p className="text-muted-foreground text-xs">
                    {t("settings:extensions.permissionHint")}
                  </p>
                </>
              )}
            </div>
            {error && (
              <p
                id={ids.error}
                role="alert"
                className="text-destructive-foreground text-sm"
              >
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              {t("settings:extensions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={pending}
              disabled={!name.trim() || !url.trim()}
            >
              {extension
                ? t("settings:extensions.save")
                : t("settings:extensions.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The signing secret, shown once after create or rotate. */
function SecretDialog({
  secret,
  onClose,
}: {
  secret: { name: string; value: string } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const copy = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret.value);
      toast.success(t("settings:extensions.secretCopied"));
    } catch {
      toast.error(t("settings:extensions.copyFailed"));
    }
  };
  return (
    <Dialog
      open={secret !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("settings:extensions.secretTitle")}</DialogTitle>
          <DialogDescription>
            {t("settings:extensions.secretDescription", {
              name: secret?.name ?? "",
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-1.5">
          <Label htmlFor={inputId}>{t("settings:extensions.secret")}</Label>
          <div className="flex gap-2">
            <Input
              id={inputId}
              readOnly
              value={secret?.value ?? ""}
              className="font-mono"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              variant="outline"
              size="icon"
              aria-label={t("settings:extensions.copySecret")}
              onClick={() => void copy()}
            >
              <Copy aria-hidden />
            </Button>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button onClick={onClose}>{t("settings:extensions.done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
