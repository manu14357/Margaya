import {
  KeyRound,
  LogOut,
  MoreHorizontal,
  Power,
  PowerOff,
  Send,
  UserPlus,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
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
import { Label } from "@/components/ui/label";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  PortalAccount,
  PortalInvite,
} from "@/fetchers/purchasing/supplier-portal";
import type { SupplierContact } from "@/fetchers/purchasing/suppliers";
import {
  usePortalAccountMutations,
  usePortalAccounts,
  useSupplierPortalSettings,
} from "@/hooks/queries/purchasing/use-supplier-portal";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { ShareLinkOnce } from "./share-link-once";

// "Portal access" on a supplier's page: which of its contacts may sign in to
// the supplier portal, and the buttons to invite them, send an invite
// again, sign them out and turn them off. It stays hidden while the portal
// is off and nobody has an account, so a workspace that doesn't use it
// never sees it.

/** The words for what the API refuses; the rest is its own text. */
export function usePortalError() {
  const { t } = useTranslation();
  return (caught: unknown): string => {
    if (caught instanceof HttpError) {
      if (caught.status === 403) return t("purchasing:portal.errors.denied");
      if (caught.status === 429) return t("purchasing:portal.errors.tooMany");
      if (
        caught.status === 409 &&
        /portal in the Purchasing/.test(caught.message)
      ) {
        return t("purchasing:portal.errors.portalOff");
      }
      if (caught.status === 422 && /email/.test(caught.message)) {
        return t("purchasing:portal.errors.noEmail");
      }
      if (caught.status === 422) return t("purchasing:portal.errors.blocked");
      if (caught.status === 409) return t("purchasing:portal.errors.taken");
    }
    return t("purchasing:portal.errors.generic");
  };
}

function StatusBadge({ account }: { account: PortalAccount }) {
  const { t } = useTranslation();
  if (account.status === "disabled") {
    return (
      <Badge variant="secondary">
        {t("purchasing:portal.status.disabled")}
      </Badge>
    );
  }
  if (account.lockedUntil) {
    return (
      <Badge variant="warning">{t("purchasing:portal.status.locked")}</Badge>
    );
  }
  if (account.status === "active") {
    return (
      <Badge variant="success">{t("purchasing:portal.status.active")}</Badge>
    );
  }
  return (
    <Badge variant="info">
      {account.inviteExpiresAt
        ? t("purchasing:portal.status.invited")
        : t("purchasing:portal.status.inviteExpired")}
    </Badge>
  );
}

function accountLine(
  account: PortalAccount,
  t: ReturnType<typeof useTranslation>["t"],
) {
  if (account.status === "disabled" && account.disabledAt) {
    return t("purchasing:portal.line.disabled", {
      date: formatDateTime(account.disabledAt),
    });
  }
  if (account.lastSignInAt) {
    return t("purchasing:portal.line.lastSignIn", {
      date: formatDateTime(account.lastSignInAt),
    });
  }
  if (account.inviteExpiresAt) {
    return t("purchasing:portal.line.inviteUntil", {
      date: formatDateTime(account.inviteExpiresAt),
    });
  }
  return t("purchasing:portal.line.neverSignedIn");
}

export function SupplierPortalSection({
  workspaceId,
  supplierId,
  contacts,
}: {
  workspaceId: string;
  supplierId: string;
  contacts: readonly SupplierContact[];
}) {
  const { t } = useTranslation();
  const { canReadSuppliers, canApproveSuppliers, isCheckingPermissions } =
    useWorkspacePermission();
  const mayRead = !isCheckingPermissions && canReadSuppliers();
  const mayManage = mayRead && canApproveSuppliers();
  const settings = useSupplierPortalSettings(workspaceId, mayRead);
  const accounts = usePortalAccounts(workspaceId, supplierId, mayRead);
  const mutations = usePortalAccountMutations(workspaceId, supplierId);
  const explain = usePortalError();
  const [inviting, setInviting] = useState(false);
  const [invite, setInvite] = useState<PortalInvite | null>(null);

  if (!mayRead) return null;
  const sectionId = `supplier-portal-${supplierId}`;
  const title = t("purchasing:portal.section.title");
  if (settings.isPending || accounts.isPending) {
    return (
      <RecordSection id={sectionId} title={title}>
        <Skeleton className="h-12 w-full" />
      </RecordSection>
    );
  }
  if (settings.isError || accounts.isError) {
    return (
      <RecordSection id={sectionId} title={title}>
        <SectionEmpty>
          <span className="flex flex-wrap items-center gap-2">
            {t("purchasing:portal.section.loadError")}
            <Button
              variant="link"
              size="xs"
              onClick={() => {
                void settings.refetch();
                void accounts.refetch();
              }}
            >
              {t("purchasing:portal.section.retry")}
            </Button>
          </span>
        </SectionEmpty>
      </RecordSection>
    );
  }
  const list = accounts.data.accounts;
  const on = settings.data.enabled;
  if (!on && list.length === 0) return null;
  const invitable = contacts.filter(
    (contact) =>
      contact.email &&
      !list.some((account) => account.contactId === contact.id),
  );

  const act = (
    account: PortalAccount,
    action: "disable" | "enable" | "sign-out",
  ) =>
    mutations.change.mutate(
      { accountId: account.id, action },
      {
        onSuccess: () =>
          toast.success(
            action === "disable"
              ? t("purchasing:portal.toast.disabled", {
                  name: account.contactName,
                })
              : action === "enable"
                ? t("purchasing:portal.toast.enabled", {
                    name: account.contactName,
                  })
                : t("purchasing:portal.toast.signedOut", {
                    name: account.contactName,
                  }),
          ),
        onError: (caught) => toast.error(explain(caught)),
      },
    );

  const resend = (account: PortalAccount) =>
    mutations.resend.mutate(account.id, {
      onSuccess: (result) => setInvite(result),
      onError: (caught) => toast.error(explain(caught)),
    });

  return (
    <RecordSection
      id={sectionId}
      title={title}
      actions={
        mayManage &&
        on && (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            data-tip="supplier.portalInvite"
            onClick={() => setInviting(true)}
          >
            <UserPlus aria-hidden className="size-3" />
            {t("purchasing:portal.section.invite")}
          </Button>
        )
      }
    >
      {!on && (
        <p className="text-muted-foreground text-xs">
          {t("purchasing:portal.section.off")}
        </p>
      )}
      {list.length === 0 ? (
        <SectionEmpty>{t("purchasing:portal.section.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {list.map((account) => {
            const menuLabel = t("purchasing:portal.section.menu", {
              name: account.contactName,
            });
            return (
              <li
                key={account.id}
                className="flex items-start gap-2 px-3 py-2"
                data-testid="portal-account"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-sm">
                    <span className="min-w-0 break-words">
                      {account.contactName}
                    </span>
                    <StatusBadge account={account} />
                  </p>
                  <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
                    <span className="min-w-0 break-all">{account.email}</span>
                    <span>{accountLine(account, t)}</span>
                    {account.sessions > 0 && (
                      <span>
                        {t("purchasing:portal.line.sessions", {
                          count: account.sessions,
                        })}
                      </span>
                    )}
                  </p>
                </div>
                {mayManage && (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={menuLabel}
                          title={menuLabel}
                        />
                      }
                    >
                      <MoreHorizontal aria-hidden />
                    </MenuTrigger>
                    <MenuPopup align="end" className="min-w-52">
                      {account.status !== "disabled" && on && (
                        <MenuItem onClick={() => resend(account)}>
                          {account.status === "active" ? (
                            <KeyRound aria-hidden />
                          ) : (
                            <Send aria-hidden />
                          )}
                          {account.status === "active"
                            ? t("purchasing:portal.actions.resetPassword")
                            : t("purchasing:portal.actions.resend")}
                        </MenuItem>
                      )}
                      {account.sessions > 0 && (
                        <MenuItem onClick={() => act(account, "sign-out")}>
                          <LogOut aria-hidden />
                          {t("purchasing:portal.actions.signOut")}
                        </MenuItem>
                      )}
                      <MenuSeparator />
                      {account.status === "disabled" ? (
                        <MenuItem onClick={() => act(account, "enable")}>
                          <Power aria-hidden />
                          {t("purchasing:portal.actions.enable")}
                        </MenuItem>
                      ) : (
                        <MenuItem
                          variant="destructive"
                          onClick={() => act(account, "disable")}
                        >
                          <PowerOff aria-hidden />
                          {t("purchasing:portal.actions.disable")}
                        </MenuItem>
                      )}
                    </MenuPopup>
                  </Menu>
                )}
              </li>
            );
          })}
        </SectionList>
      )}
      {mayManage && (
        <InviteDialog
          open={inviting}
          contacts={invitable}
          pending={mutations.invite.isPending}
          onClose={() => setInviting(false)}
          onInvite={(contactId) =>
            mutations.invite.mutate(contactId, {
              onSuccess: (result) => {
                setInviting(false);
                setInvite(result);
              },
              onError: (caught) => toast.error(explain(caught)),
            })
          }
        />
      )}
      <InviteSentDialog invite={invite} onClose={() => setInvite(null)} />
    </RecordSection>
  );
}

function InviteDialog({
  open,
  contacts,
  pending,
  onClose,
  onInvite,
}: {
  open: boolean;
  contacts: readonly SupplierContact[];
  pending: boolean;
  onClose: () => void;
  onInvite: (contactId: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  // The last one invited is off the list by the next time it opens.
  useEffect(() => {
    if (open) setChosen(null);
  }, [open]);
  const contactId =
    contacts.find((contact) => contact.id === chosen)?.id ??
    contacts[0]?.id ??
    null;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("purchasing:portal.invite.title")}</DialogTitle>
          <DialogDescription>
            {t("purchasing:portal.invite.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-2">
          {contacts.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("purchasing:portal.invite.noContacts")}
            </p>
          ) : (
            <>
              <Label htmlFor={id}>
                {t("purchasing:portal.invite.contact")}
              </Label>
              <OptionSelect
                id={id}
                className="w-full"
                value={contactId}
                onChange={setChosen}
                options={contacts.map((contact) => ({
                  value: contact.id,
                  label: `${contact.name} · ${contact.email}`,
                }))}
              />
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("purchasing:portal.invite.cancel")}
          </Button>
          <Button
            disabled={!contactId}
            loading={pending}
            onClick={() => contactId && onInvite(contactId)}
          >
            <Send aria-hidden />
            {t("purchasing:portal.invite.send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InviteSentDialog({
  invite,
  onClose,
}: {
  invite: PortalInvite | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={invite !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("purchasing:portal.sent.title")}</DialogTitle>
          <DialogDescription>
            {invite?.emailed
              ? t("purchasing:portal.sent.emailed", {
                  email: invite.account.email,
                })
              : t("purchasing:portal.sent.notEmailed")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          {invite && (
            <ShareLinkOnce
              url={invite.inviteUrl}
              label={t("purchasing:portal.sent.link")}
            />
          )}
          <p className="text-muted-foreground text-xs">
            {invite &&
              t("purchasing:portal.sent.expires", {
                date: formatDateTime(invite.inviteExpiresAt),
              })}
          </p>
        </DialogPanel>
        <DialogFooter>
          <Button onClick={onClose}>{t("purchasing:portal.sent.done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
