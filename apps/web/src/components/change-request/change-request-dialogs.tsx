import { Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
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
import { Textarea } from "@/components/ui/textarea";
import type { ChangeRequest } from "@/fetchers/change-request/change-request";
import {
  useCreateCategory,
  useCreateChangeRequest,
  useDeleteCategory,
  useRenameCategory,
} from "@/hooks/mutations/change-request/use-change-request-mutations";
import { useChangeRequestCategories } from "@/hooks/queries/change-request/use-change-requests";
import { toast } from "@/lib/toast";
import { errorMessage } from "./change-request-ui";

/**
 * Raises a change request: a task in the Engineering changes project (made
 * from its template the first time) in draft, optionally with an item to
 * change right away (raised from an item's page).
 */
export function CreateChangeRequestDialog({
  workspaceId,
  open,
  onOpenChange,
  item,
  onCreated,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Raised from an item: it is added at once with this change type. */
  item?: { id: string; label: string; supply?: string } | null;
  onCreated?: (changeRequest: ChangeRequest) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const create = useCreateChangeRequest(workspaceId);
  const categories = useChangeRequestCategories(workspaceId, open);
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [changeType, setChangeType] = useState<"version" | "revision">(
    "revision",
  );
  const [error, setError] = useState<string | null>(null);

  const close = (next: boolean) => {
    if (!next) {
      setTitle("");
      setReason("");
      setCategoryId(null);
      setError(null);
    }
    onOpenChange(next);
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    setError(null);
    create.mutate(
      {
        title: title.trim(),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(categoryId ? { categoryId } : {}),
        ...(item ? { items: [{ itemId: item.id, changeType }] } : {}),
      },
      {
        onSuccess: (created) => {
          toast.success(
            t("changeRequests:toast.created", { number: created.number }),
          );
          close(false);
          onCreated?.(created);
        },
        onError: (caught) =>
          setError(errorMessage(caught, t("changeRequests:toast.saveError"))),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("changeRequests:create.title")}</DialogTitle>
            <DialogDescription>
              {item
                ? t("changeRequests:create.forItem", { item: item.label })
                : t("changeRequests:create.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-title`}>
                {t("changeRequests:create.name")}
              </Label>
              <Input
                id={`${id}-title`}
                value={title}
                maxLength={500}
                autoFocus
                placeholder={t("changeRequests:create.namePlaceholder")}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-reason`}>
                {t("changeRequests:fields.reason")}
              </Label>
              <Textarea
                id={`${id}-reason`}
                value={reason}
                rows={3}
                maxLength={10000}
                placeholder={t("changeRequests:fields.reasonPlaceholder")}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-category`}>
                  {t("changeRequests:fields.category")}
                </Label>
                <OptionSelect
                  id={`${id}-category`}
                  value={categoryId}
                  noneLabel={t("changeRequests:fields.noCategory")}
                  options={(categories.data?.categories ?? []).map(
                    (category) => ({
                      value: category.id,
                      label: category.name,
                    }),
                  )}
                  onChange={setCategoryId}
                />
              </div>
              {item && (
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-type`}>
                    {t("changeRequests:add.type")}
                  </Label>
                  <OptionSelect
                    id={`${id}-type`}
                    value={changeType}
                    options={[
                      {
                        value: "revision",
                        label: t("changeRequests:changeTypes.revision"),
                      },
                      // A bought item has no method to version.
                      ...(item.supply === undefined || item.supply === "make"
                        ? [
                            {
                              value: "version",
                              label: t("changeRequests:changeTypes.version"),
                            },
                          ]
                        : []),
                    ]}
                    onChange={(value) =>
                      setChangeType(
                        value === "version" ? "version" : "revision",
                      )
                    }
                  />
                </div>
              )}
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => close(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending}
              disabled={!title.trim()}
            >
              {t("changeRequests:create.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The workspace's change request categories: add, rename, delete. */
export function ChangeRequestCategoriesEditor({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { data, isPending, isError, refetch } =
    useChangeRequestCategories(workspaceId);
  const create = useCreateCategory(workspaceId);
  const rename = useRenameCategory(workspaceId);
  const remove = useDeleteCategory(workspaceId);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(
    null,
  );
  const fail = (caught: unknown) =>
    toast.error(errorMessage(caught, t("changeRequests:toast.saveError")));

  if (isPending) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("changeRequests:categories.loading")}
      </p>
    );
  }
  if (isError || !data) {
    return (
      <div role="alert" className="flex items-center gap-2 text-sm">
        {t("changeRequests:categories.loadError")}
        <Button variant="outline" size="xs" onClick={() => void refetch()}>
          {t("changeRequests:list.retry")}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          create.mutate(name.trim(), {
            onSuccess: () => setName(""),
            onError: fail,
          });
        }}
      >
        <Label htmlFor={`${id}-new`} className="sr-only">
          {t("changeRequests:categories.newLabel")}
        </Label>
        <Input
          id={`${id}-new`}
          value={name}
          maxLength={80}
          placeholder={t("changeRequests:categories.newPlaceholder")}
          onChange={(event) => setName(event.target.value)}
        />
        <Button
          type="submit"
          loading={create.isPending}
          disabled={!name.trim()}
        >
          <Plus aria-hidden />
          {t("changeRequests:categories.add")}
        </Button>
      </form>
      {data.categories.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("changeRequests:categories.empty")}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.categories.map((category) => (
            <li
              key={category.id}
              className="flex min-h-11 items-center gap-2 px-3 py-1.5 text-sm"
            >
              {editing?.id === category.id ? (
                <form
                  className="flex flex-1 gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!editing.name.trim()) return;
                    rename.mutate(
                      { categoryId: category.id, name: editing.name.trim() },
                      { onSuccess: () => setEditing(null), onError: fail },
                    );
                  }}
                >
                  <Input
                    aria-label={t("changeRequests:categories.renameLabel", {
                      name: category.name,
                    })}
                    value={editing.name}
                    maxLength={80}
                    autoFocus
                    onChange={(event) =>
                      setEditing({ id: category.id, name: event.target.value })
                    }
                  />
                  <Button type="submit" size="sm" loading={rename.isPending}>
                    {t("changeRequests:categories.save")}
                  </Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate">
                    {category.name}
                  </span>
                  <span className="shrink-0 text-muted-foreground text-xs">
                    {t("changeRequests:categories.inUse", {
                      count: category.inUse,
                    })}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("changeRequests:categories.rename", {
                      name: category.name,
                    })}
                    onClick={() =>
                      setEditing({ id: category.id, name: category.name })
                    }
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("changeRequests:categories.delete", {
                      name: category.name,
                    })}
                    onClick={() =>
                      remove.mutate(category.id, { onError: fail })
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ChangeRequestCategoriesDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("changeRequests:categories.title")}</DialogTitle>
          <DialogDescription>
            {t("changeRequests:categories.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {open && <ChangeRequestCategoriesEditor workspaceId={workspaceId} />}
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
