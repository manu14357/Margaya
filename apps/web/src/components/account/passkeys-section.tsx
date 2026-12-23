import { KeyRound } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReauthDialog } from "@/components/instance-admin/reauth-dialog";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  useAddPasskey,
  useRemovePasskey,
  useRenamePasskey,
} from "@/hooks/mutations/user/use-passkey-mutations";
import usePasskeys from "@/hooks/queries/user/use-passkeys";
import { formatDateTime } from "@/lib/format";
import type { PasskeyError, PasskeyRow } from "@/lib/passkeys";
import { ReauthCancelledError } from "@/lib/reauth";
import { toast } from "@/lib/toast";
import { isPasskeyCancel, passkeysSupported } from "@/lib/webauthn";

// Passkeys on the account: add one (the browser's own prompt), rename,
// remove. Signing in with one is on the sign-in screen and the idle lock.

type Dialogs =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "rename"; passkey: PasskeyRow }
  | { kind: "remove"; passkey: PasskeyRow };

export function PasskeysSection() {
  const { t } = useTranslation();
  const supported = passkeysSupported();
  const { data, isLoading, isError } = usePasskeys();
  const addPasskey = useAddPasskey();
  const renamePasskey = useRenamePasskey();
  const removePasskey = useRemovePasskey();
  const [dialog, setDialog] = useState<Dialogs>({ kind: "none" });
  const [name, setName] = useState("");
  const nameId = useId();

  const close = () => {
    setDialog({ kind: "none" });
    setName("");
  };

  const failed = (error: unknown) => {
    if (isPasskeyCancel(error) || error instanceof ReauthCancelledError) return;
    // The session ended, or it isn't the person's own.
    const status = (error as PasskeyError | undefined)?.status;
    toast.error(
      status === 401 || status === 403
        ? t("settings:passkeys.signInAgain")
        : t("settings:passkeys.error"),
    );
  };

  const add = async () => {
    try {
      await addPasskey.mutateAsync(name);
      toast.success(t("settings:passkeys.added"));
      close();
    } catch (error) {
      failed(error);
    }
  };

  const rename = async (passkey: PasskeyRow) => {
    if (!name.trim()) return;
    try {
      await renamePasskey.mutateAsync({ id: passkey.id, name });
      toast.success(t("settings:passkeys.renamed"));
      close();
    } catch (error) {
      failed(error);
    }
  };

  const remove = async (passkey: PasskeyRow) => {
    try {
      await removePasskey.mutateAsync(passkey.id);
      toast.success(t("settings:passkeys.removed"));
      close();
    } catch (error) {
      failed(error);
    }
  };

  const labelOf = (passkey: PasskeyRow) =>
    passkey.name?.trim() || t("settings:passkeys.unnamed");

  return (
    <SettingsSection
      title={t("settings:passkeys.title")}
      description={t("settings:passkeys.description")}
      actions={
        supported ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDialog({ kind: "add" })}
          >
            {t("settings:passkeys.add")}
          </Button>
        ) : undefined
      }
    >
      <SettingsGroup>
        {isLoading ? (
          <div className="space-y-2 p-4" aria-busy="true">
            <Skeleton className="h-10 w-full" />
          </div>
        ) : isError || !data ? (
          <SettingsGroupMessage tone="error">
            {t("settings:passkeys.loadError")}
          </SettingsGroupMessage>
        ) : data.length === 0 ? (
          <SettingsGroupMessage>
            {supported
              ? t("settings:passkeys.empty")
              : t("settings:passkeys.unsupported")}
          </SettingsGroupMessage>
        ) : (
          data.map((passkey) => (
            <SettingsRow
              key={passkey.id}
              label={
                <span className="flex min-w-0 items-center gap-2 font-medium text-sm">
                  <KeyRound
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span className="break-words">{labelOf(passkey)}</span>
                </span>
              }
              badge={
                passkey.backedUp ? (
                  <Badge variant="secondary" size="sm">
                    {t("settings:passkeys.synced")}
                  </Badge>
                ) : null
              }
              description={t("settings:passkeys.addedOn", {
                date: formatDateTime(passkey.createdAt),
              })}
            >
              <Button
                size="sm"
                variant="ghost"
                aria-label={t("settings:passkeys.renameAria", {
                  name: labelOf(passkey),
                })}
                onClick={() => {
                  setName(passkey.name ?? "");
                  setDialog({ kind: "rename", passkey });
                }}
              >
                {t("settings:passkeys.rename")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={t("settings:passkeys.removeAria", {
                  name: labelOf(passkey),
                })}
                onClick={() => setDialog({ kind: "remove", passkey })}
              >
                {t("settings:passkeys.remove")}
              </Button>
            </SettingsRow>
          ))
        )}
      </SettingsGroup>

      <Dialog
        open={dialog.kind === "add" || dialog.kind === "rename"}
        onOpenChange={(open) => !open && close()}
      >
        <DialogContent>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (dialog.kind === "add") void add();
              if (dialog.kind === "rename") void rename(dialog.passkey);
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {dialog.kind === "rename"
                  ? t("settings:passkeys.renameTitle")
                  : t("settings:passkeys.addTitle")}
              </DialogTitle>
              <DialogDescription>
                {dialog.kind === "rename"
                  ? t("settings:passkeys.renameDescription")
                  : t("settings:passkeys.addDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="space-y-2">
                <Label htmlFor={nameId}>{t("settings:passkeys.name")}</Label>
                <Input
                  id={nameId}
                  value={name}
                  maxLength={80}
                  placeholder={t("settings:passkeys.namePlaceholder")}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                {t("settings:passkeys.cancel")}
              </Button>
              <Button
                type="submit"
                loading={addPasskey.isPending || renamePasskey.isPending}
                disabled={dialog.kind === "rename" && !name.trim()}
              >
                {dialog.kind === "rename"
                  ? t("settings:passkeys.save")
                  : t("settings:passkeys.continue")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={dialog.kind === "remove"}
        onOpenChange={(open) => !open && !removePasskey.isPending && close()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings:passkeys.removeTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {dialog.kind === "remove"
                ? t("settings:passkeys.removeDescription", {
                    name: labelOf(dialog.passkey),
                  })
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              disabled={removePasskey.isPending}
              onClick={close}
            >
              {t("settings:passkeys.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={removePasskey.isPending}
              onClick={() =>
                dialog.kind === "remove" && void remove(dialog.passkey)
              }
            >
              {t("settings:passkeys.remove")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Adding and removing may ask for the password first. */}
      <ReauthDialog />
    </SettingsSection>
  );
}
