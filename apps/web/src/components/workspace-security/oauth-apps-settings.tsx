import { AppWindow } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsReadOnlyNotice,
  SettingsSection,
} from "@/components/settings-layout";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { getApiUrl } from "@/fetchers/get-api-url";
import type { OAuthApp } from "@/fetchers/workspace-security/workspace-security";
import {
  useCreateOAuthApp,
  useDeleteOAuthApp,
  useRotateOAuthAppSecret,
  useUpdateOAuthApp,
} from "@/hooks/mutations/workspace-security/use-workspace-security-mutations";
import { useOAuthApps } from "@/hooks/queries/workspace-security/use-workspace-security";
import { formatRelativeTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { CopyField } from "./copy-field";

// Settings → OAuth apps: apps a workspace's admins register so people can
// sign in to them with their Margaya account. An app works inside this
// workspace only, with the person's rights.

type Editing = { app: OAuthApp | null } | null;
type Confirm = {
  kind: "rotate" | "turnOff" | "delete";
  app: OAuthApp;
} | null;
type Secret = { app: OAuthApp; clientSecret: string; created: boolean } | null;

function urisOf(text: string) {
  return text
    .split(/\s+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function OAuthAppsSettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useOAuthApps(workspaceId, canManage);
  const updateApp = useUpdateOAuthApp(workspaceId);
  const rotate = useRotateOAuthAppSecret(workspaceId);
  const deleteApp = useDeleteOAuthApp(workspaceId);
  const [editing, setEditing] = useState<Editing>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [secret, setSecret] = useState<Secret>(null);

  if (!canManage) {
    return (
      <SettingsReadOnlyNotice>
        {t("settings:oauthApps.noAccess")}
      </SettingsReadOnlyNotice>
    );
  }

  const turnOn = async (app: OAuthApp) => {
    try {
      await updateApp.mutateAsync({ appId: app.id, enabled: true });
      toast.success(t("settings:oauthApps.turnedOn"));
    } catch {
      toast.error(t("settings:oauthApps.error"));
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    try {
      if (confirm.kind === "rotate") {
        const result = await rotate.mutateAsync(confirm.app.id);
        setSecret({ ...result, created: false });
      } else if (confirm.kind === "turnOff") {
        await updateApp.mutateAsync({ appId: confirm.app.id, enabled: false });
        toast.success(t("settings:oauthApps.turnedOff"));
      } else {
        await deleteApp.mutateAsync(confirm.app.id);
        toast.success(t("settings:oauthApps.deleted"));
      }
      setConfirm(null);
    } catch {
      toast.error(t("settings:oauthApps.error"));
    }
  };

  const confirming =
    rotate.isPending || deleteApp.isPending || updateApp.isPending;

  const registerButton = (
    <Button size="sm" onClick={() => setEditing({ app: null })}>
      {t("settings:oauthApps.register")}
    </Button>
  );

  return (
    <>
      <div data-tip="oauthApps.list">
        <SettingsSection
          title={t("settings:oauthApps.listTitle")}
          description={t("settings:oauthApps.listDescription")}
          actions={data && data.length > 0 ? registerButton : undefined}
        >
          {isLoading ? (
            <SettingsGroup>
              <div className="space-y-2 p-4" aria-busy="true">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            </SettingsGroup>
          ) : isError || !data ? (
            <SettingsGroup>
              <SettingsGroupMessage tone="error">
                {t("settings:oauthApps.loadError")}
              </SettingsGroupMessage>
            </SettingsGroup>
          ) : data.length === 0 ? (
            <SettingsEmptyState
              icon={<AppWindow />}
              title={t("settings:oauthApps.emptyTitle")}
              description={t("settings:oauthApps.emptyDescription")}
              action={registerButton}
            />
          ) : (
            <SettingsGroup>
              {data.map((app) => (
                <div
                  key={app.id}
                  className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                  data-slot="settings-row"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="break-words font-medium text-sm">
                        {app.name}
                      </span>
                      {app.enabled ? null : (
                        <Badge variant="outline" size="sm">
                          {t("settings:oauthApps.off")}
                        </Badge>
                      )}
                      <Badge
                        variant={app.allowWrite ? "warning" : "secondary"}
                        size="sm"
                      >
                        {app.allowWrite
                          ? t("settings:oauthApps.canChange")
                          : t("settings:oauthApps.readOnly")}
                      </Badge>
                    </div>
                    <p className="break-all font-mono text-muted-foreground text-xs">
                      {app.clientId}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {[
                        t("settings:oauthApps.connections", {
                          count: app.connections,
                        }),
                        app.lastUsedAt
                          ? t("settings:oauthApps.lastUsed", {
                              date: formatRelativeTime(app.lastUsedAt),
                            })
                          : t("settings:oauthApps.neverUsed"),
                        t("settings:oauthApps.secretEnds", {
                          preview: app.secretPreview,
                        }),
                      ].join(" · ")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing({ app })}
                    >
                      {t("settings:oauthApps.edit")}
                    </Button>
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t("settings:oauthApps.moreAria", {
                              name: app.name,
                            })}
                          />
                        }
                      >
                        {t("settings:oauthApps.more")}
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem
                          onClick={() =>
                            // Turning off ends every connection, so it asks.
                            app.enabled
                              ? setConfirm({ kind: "turnOff", app })
                              : void turnOn(app)
                          }
                        >
                          {app.enabled
                            ? t("settings:oauthApps.turnOff")
                            : t("settings:oauthApps.turnOn")}
                        </MenuItem>
                        <MenuItem
                          onClick={() => setConfirm({ kind: "rotate", app })}
                        >
                          {t("settings:oauthApps.rotate")}
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem
                          variant="destructive"
                          onClick={() => setConfirm({ kind: "delete", app })}
                        >
                          {t("settings:oauthApps.delete")}
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  </div>
                </div>
              ))}
            </SettingsGroup>
          )}
        </SettingsSection>
      </div>

      <div data-tip="oauthApps.endpoints">
        <SettingsSection
          title={t("settings:oauthApps.endpointsTitle")}
          description={t("settings:oauthApps.endpointsDescription")}
        >
          <SettingsGroup>
            <div className="grid gap-3 p-4 md:grid-cols-2">
              <CopyField
                label={t("settings:oauthApps.authorizeUrl")}
                value={getApiUrl("/mcp/authorize")}
              />
              <CopyField
                label={t("settings:oauthApps.tokenUrl")}
                value={getApiUrl("/mcp/token")}
              />
              <CopyField
                label={t("settings:oauthApps.sessionUrl")}
                value={getApiUrl("/oauth/app-session")}
              />
              <CopyField
                label={t("settings:oauthApps.apiUrl")}
                value={getApiUrl("/")}
              />
            </div>
          </SettingsGroup>
        </SettingsSection>
      </div>

      {editing ? (
        <AppDialog
          workspaceId={workspaceId}
          app={editing.app}
          onClose={() => setEditing(null)}
          onCreated={(result) => setSecret({ ...result, created: true })}
        />
      ) : null}

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && !confirming && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "rotate"
                ? t("settings:oauthApps.rotateTitle")
                : confirm?.kind === "turnOff"
                  ? t("settings:oauthApps.turnOffTitle")
                  : t("settings:oauthApps.deleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "rotate"
                ? t("settings:oauthApps.rotateDescription", {
                    name: confirm.app.name,
                  })
                : confirm?.kind === "turnOff"
                  ? t("settings:oauthApps.turnOffDescription", {
                      name: confirm.app.name,
                    })
                  : t("settings:oauthApps.deleteDescription", {
                      name: confirm?.app.name ?? "",
                    })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              disabled={confirming}
              onClick={() => setConfirm(null)}
            >
              {t("settings:oauthApps.cancel")}
            </Button>
            <Button
              variant={confirm?.kind === "rotate" ? "default" : "destructive"}
              loading={confirming}
              onClick={() => void runConfirm()}
            >
              {confirm?.kind === "rotate"
                ? t("settings:oauthApps.rotate")
                : confirm?.kind === "turnOff"
                  ? t("settings:oauthApps.turnOff")
                  : t("settings:oauthApps.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={secret !== null}
        onOpenChange={(open) => !open && setSecret(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {secret?.created
                ? t("settings:oauthApps.createdTitle")
                : t("settings:oauthApps.rotatedTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("settings:oauthApps.secretDescription", {
                name: secret?.app.name ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {secret ? (
              <div className="space-y-3">
                <CopyField
                  label={t("settings:oauthApps.clientId")}
                  value={secret.app.clientId}
                />
                <CopyField
                  label={t("settings:oauthApps.clientSecret")}
                  value={secret.clientSecret}
                />
                <Alert variant="warning">
                  <AlertDescription>
                    {t("settings:oauthApps.secretOnce")}
                  </AlertDescription>
                </Alert>
              </div>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button onClick={() => setSecret(null)}>
              {t("settings:oauthApps.done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AppDialog({
  workspaceId,
  app,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  app: OAuthApp | null;
  onClose: () => void;
  onCreated: (result: { app: OAuthApp; clientSecret: string }) => void;
}) {
  const { t } = useTranslation();
  const createApp = useCreateOAuthApp(workspaceId);
  const updateApp = useUpdateOAuthApp(workspaceId);
  const [name, setName] = useState(app?.name ?? "");
  const [uris, setUris] = useState(app?.redirectUris.join("\n") ?? "");
  const [allowWrite, setAllowWrite] = useState(app?.allowWrite ?? false);
  const nameId = useId();
  const urisId = useId();
  const writeId = useId();
  const pending = createApp.isPending || updateApp.isPending;
  const redirectUris = urisOf(uris);
  const valid =
    name.trim().length > 0 &&
    redirectUris.length > 0 &&
    redirectUris.length <= 10;

  const submit = async () => {
    try {
      if (app) {
        await updateApp.mutateAsync({
          appId: app.id,
          name: name.trim(),
          redirectUris,
          allowWrite,
        });
        toast.success(t("settings:oauthApps.saved"));
      } else {
        const result = await createApp.mutateAsync({
          name: name.trim(),
          redirectUris,
          allowWrite,
        });
        onCreated(result);
      }
      onClose();
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 0;
      toast.error(
        status === 400
          ? t("settings:oauthApps.invalidRedirect")
          : status === 422
            ? t("settings:oauthApps.limit")
            : status === 429
              ? t("settings:oauthApps.tooMany")
              : t("settings:oauthApps.error"),
      );
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {app
                ? t("settings:oauthApps.editTitle")
                : t("settings:oauthApps.registerTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("settings:oauthApps.registerDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor={nameId}>{t("settings:oauthApps.name")}</Label>
                <Input
                  id={nameId}
                  value={name}
                  maxLength={80}
                  placeholder={t("settings:oauthApps.namePlaceholder")}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={urisId}>
                  {t("settings:oauthApps.redirectUris")}
                </Label>
                <Textarea
                  id={urisId}
                  value={uris}
                  rows={3}
                  placeholder="https://app.example.com/callback"
                  onChange={(event) => setUris(event.target.value)}
                />
                <p className="text-muted-foreground text-xs">
                  {t("settings:oauthApps.redirectUrisHint")}
                </p>
              </div>
              <div className="flex items-start gap-3">
                <Switch
                  id={writeId}
                  checked={allowWrite}
                  onCheckedChange={setAllowWrite}
                />
                <div className="space-y-0.5">
                  <Label htmlFor={writeId}>
                    {t("settings:oauthApps.allowWrite")}
                  </Label>
                  <p className="text-muted-foreground text-xs">
                    {app?.allowWrite
                      ? t("settings:oauthApps.allowWriteOffHint")
                      : t("settings:oauthApps.allowWriteHint")}
                  </p>
                </div>
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              {t("settings:oauthApps.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!valid}>
              {app
                ? t("settings:oauthApps.save")
                : t("settings:oauthApps.register")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
