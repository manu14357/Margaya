import { Pencil, Plus, Search, Trash2, UsersRound } from "lucide-react";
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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import type { WorkspaceGroup } from "@/fetchers/workspace-group/groups";
import {
  useCreateGroup,
  useDeleteGroup,
  useGroups,
  useRenameGroup,
  useSetGroupMembers,
} from "@/hooks/queries/workspace-group/use-groups";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { getInitials } from "@/lib/get-initials";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

type Person = { id: string; name: string; image: string | null };

const NAME_MAX = 80;
const SHOWN_NAMES = 3;

/** Settings → Groups: named sets of people, added together in assignments. */
export function GroupsSettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const groups = useGroups(workspaceId);
  const members = useGetActiveWorkspaceUsers(workspaceId);
  const remove = useDeleteGroup(workspaceId);
  const [editing, setEditing] = useState<WorkspaceGroup | "new" | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceGroup | null>(null);

  const people = useMemo<Person[]>(
    () =>
      (members.data?.members ?? []).map((member) => ({
        id: member.userId,
        name: member.user?.name ?? "",
        image: member.user?.image ?? null,
      })),
    [members.data],
  );
  const byId = useMemo(
    () => new Map(people.map((person) => [person.id, person])),
    [people],
  );

  const summary = (group: WorkspaceGroup) => {
    if (group.memberIds.length === 0) return t("settings:groups.noPeople");
    const names = group.memberIds
      .slice(0, SHOWN_NAMES)
      .map((id) => byId.get(id)?.name || t("settings:groups.unknownPerson"));
    const rest = group.memberIds.length - names.length;
    return rest > 0
      ? t("settings:groups.namesAndMore", {
          names: names.join(", "),
          count: rest,
        })
      : names.join(", ");
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const group = deleting;
    remove.mutate(group.id, {
      onSuccess: () => {
        setDeleting(null);
        toast.success(t("settings:groups.deleted"), {
          description: group.name,
        });
      },
      onError: () => {
        setDeleting(null);
        toast.error(t("settings:groups.deleteFailed"));
      },
    });
  };

  return (
    <>
      {!canManage && (
        <SettingsReadOnlyNotice>
          {t("settings:groups.readOnly")}
        </SettingsReadOnlyNotice>
      )}
      <SettingsSection
        title={t("settings:groups.listTitle")}
        description={t("settings:groups.listDescription")}
        actions={
          canManage && (groups.data?.length ?? 0) > 0 ? (
            <Button
              size="sm"
              data-tip="groups.add"
              onClick={() => setEditing("new")}
            >
              <Plus aria-hidden />
              {t("settings:groups.add")}
            </Button>
          ) : undefined
        }
      >
        {groups.isPending ? (
          <SettingsGroup>
            {[0, 1].map((row) => (
              <div key={row} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="size-8 rounded-full" />
                <Skeleton className="h-4 flex-1" />
              </div>
            ))}
          </SettingsGroup>
        ) : groups.isError ? (
          <SettingsGroup>
            <SettingsGroupMessage tone="error">
              {groups.error instanceof HttpError &&
              (groups.error.status === 403 || groups.error.status === 404)
                ? t("settings:groups.noAccess")
                : t("settings:groups.loadError")}{" "}
              <Button
                variant="link"
                size="xs"
                onClick={() => void groups.refetch()}
              >
                {t("settings:groups.retry")}
              </Button>
            </SettingsGroupMessage>
          </SettingsGroup>
        ) : groups.data.length === 0 ? (
          <SettingsEmptyState
            icon={<UsersRound aria-hidden />}
            title={t("settings:groups.emptyTitle")}
            description={t("settings:groups.emptyDescription")}
            action={
              canManage ? (
                <Button
                  size="sm"
                  variant="outline"
                  data-tip="groups.add"
                  onClick={() => setEditing("new")}
                >
                  <Plus aria-hidden />
                  {t("settings:groups.add")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <SettingsGroup>
            <ul
              aria-label={t("settings:groups.listTitle")}
              data-tip="groups.list"
            >
              {groups.data.map((group) => (
                <li
                  key={group.id}
                  className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
                    <UsersRound className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate font-medium text-sm">
                        {group.name}
                      </span>
                      <span className="shrink-0 text-muted-foreground text-xs">
                        {t("settings:groups.peopleCount", {
                          count: group.memberIds.length,
                        })}
                      </span>
                    </div>
                    <p className="truncate text-muted-foreground text-xs">
                      {summary(group)}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("settings:groups.editAria", {
                          name: group.name,
                        })}
                        onClick={() => setEditing(group)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive-foreground"
                        aria-label={t("settings:groups.deleteAria", {
                          name: group.name,
                        })}
                        onClick={() => setDeleting(group)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </SettingsGroup>
        )}
      </SettingsSection>

      {editing !== null && (
        <GroupDialog
          workspaceId={workspaceId}
          group={editing === "new" ? null : editing}
          people={people}
          peopleLoading={members.isPending}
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
              {t("settings:groups.deleteTitle", { name: deleting?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings:groups.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t("settings:groups.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={confirmDelete}
            >
              {t("settings:groups.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function sameIds(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function GroupDialog({
  workspaceId,
  group,
  people,
  peopleLoading,
  onClose,
}: {
  workspaceId: string;
  group: WorkspaceGroup | null;
  people: Person[];
  peopleLoading: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const create = useCreateGroup(workspaceId);
  const rename = useRenameGroup(workspaceId);
  const setMembers = useSetGroupMembers(workspaceId);
  const [name, setName] = useState(group?.name ?? "");
  const [selected, setSelected] = useState<string[]>(group?.memberIds ?? []);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ids = { name: useId(), search: useId(), error: useId() };
  const pending = create.isPending || rename.isPending || setMembers.isPending;
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? people.filter((person) => person.name.toLowerCase().includes(needle))
    : people;

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) =>
      checked
        ? current.includes(id)
          ? current
          : [...current, id]
        : current.filter((value) => value !== id),
    );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const trimmed = name.trim();
    try {
      if (!group) {
        await create.mutateAsync({ name: trimmed, memberIds: selected });
        toast.success(t("settings:groups.created"), { description: trimmed });
      } else {
        if (trimmed !== group.name) {
          await rename.mutateAsync({ groupId: group.id, name: trimmed });
        }
        if (!sameIds(selected, group.memberIds)) {
          await setMembers.mutateAsync({
            groupId: group.id,
            memberIds: selected,
          });
        }
        toast.success(t("settings:groups.saved"), { description: trimmed });
      }
      onClose();
    } catch (caught) {
      setError(
        caught instanceof HttpError && caught.status === 409
          ? t("settings:groups.taken")
          : caught instanceof HttpError && caught.status === 400
            ? t("settings:groups.invalid")
            : caught instanceof HttpError && caught.status === 422
              ? t("settings:groups.tooMany")
              : t("settings:groups.saveFailed"),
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
              {group
                ? t("settings:groups.editTitle")
                : t("settings:groups.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("settings:groups.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>{t("settings:groups.name")}</Label>
              <Input
                id={ids.name}
                value={name}
                maxLength={NAME_MAX}
                required
                autoFocus
                placeholder={t("settings:groups.namePlaceholder")}
                aria-describedby={error ? ids.error : undefined}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <fieldset className="space-y-1.5">
              <legend className="font-medium text-sm">
                {t("settings:groups.people")}{" "}
                <span className="font-normal text-muted-foreground">
                  {t("settings:groups.selectedCount", {
                    count: selected.length,
                  })}
                </span>
              </legend>
              <div className="relative">
                <Search
                  className="-translate-y-1/2 pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id={ids.search}
                  value={query}
                  className="ps-5"
                  placeholder={t("settings:groups.searchPeople")}
                  aria-label={t("settings:groups.searchPeople")}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="max-h-64 overflow-y-auto rounded-md border">
                {peopleLoading ? (
                  <div className="space-y-2 p-3">
                    <Skeleton className="h-6 w-full" />
                    <Skeleton className="h-6 w-full" />
                  </div>
                ) : shown.length === 0 ? (
                  <p className="px-3 py-2 text-muted-foreground text-xs">
                    {t("settings:groups.noMatches")}
                  </p>
                ) : (
                  <ul>
                    {shown.map((person) => {
                      const checkboxId = `${ids.search}-${person.id}`;
                      return (
                        <li key={person.id}>
                          <label
                            htmlFor={checkboxId}
                            className="flex min-h-10 cursor-pointer items-center gap-2.5 px-3 py-1.5 hover:bg-accent/50"
                          >
                            <Checkbox
                              id={checkboxId}
                              checked={selected.includes(person.id)}
                              onCheckedChange={(checked) =>
                                toggle(person.id, checked === true)
                              }
                            />
                            <Avatar className="size-6 shrink-0">
                              <AvatarImage src={person.image ?? ""} alt="" />
                              <AvatarFallback className="text-xs">
                                {getInitials(person.name)}
                              </AvatarFallback>
                            </Avatar>
                            <span className="min-w-0 truncate text-sm">
                              {person.name ||
                                t("settings:groups.unknownPerson")}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </fieldset>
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
              {t("settings:groups.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!name.trim()}>
              {group ? t("settings:groups.save") : t("settings:groups.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
