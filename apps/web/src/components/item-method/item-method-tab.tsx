import {
  CheckCircle2,
  Copy,
  Download,
  FilePlus2,
  History,
  Trash2,
  Workflow,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  EmptyState,
  HeaderAction,
  type MoreAction,
  MoreActions,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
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
  exportItemBom,
  type ItemMethodSummary,
  type ItemPickerItem,
} from "@/fetchers/item-method/item-method";
import {
  useActivateItemMethod,
  useCopyItemMethod,
  useCreateItemMethod,
  useDeleteItemMethod,
} from "@/hooks/mutations/item-method/use-item-method-mutations";
import { useItemMethods } from "@/hooks/queries/item-method/use-item-methods";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { ItemMethodEditor } from "./item-method-editor";
import {
  ConfirmMethodDelete,
  MethodLoadError,
  MethodRowsSkeleton,
  MethodStatusBadge,
  useDescribeMethodProblem,
  useItemMethodLabels,
  useMethodErrorText,
} from "./item-method-ui";
import { ItemPicker } from "./item-picker";

/** The version a tab opens on: the active one, else the newest. */
export function defaultVersion(methods: readonly ItemMethodSummary[]) {
  return (
    methods.find((method) => method.status === "active") ?? methods[0] ?? null
  );
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * The item page's Method tab: a version menu (switch version, start a
 * draft, activate, copy, delete a draft, export the BOM) above the editor
 * of the chosen version. Lane G mounts it on the item record page.
 */
export function ItemMethodTab({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useItemMethodLabels();
  const errorText = useMethodErrorText();
  const describe = useDescribeMethodProblem();
  const { canUpdateItemMethods, canReleaseItemMethods, isCheckingPermissions } =
    useWorkspacePermission();
  const canUpdate = !isCheckingPermissions && canUpdateItemMethods();
  const canRelease = !isCheckingPermissions && canReleaseItemMethods();
  const list = useItemMethods(workspaceId, itemId);
  const create = useCreateItemMethod(workspaceId, itemId);
  const activate = useActivateItemMethod(workspaceId);
  const remove = useDeleteItemMethod(workspaceId);
  const activation = usePreflight();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (list.isPending) return <MethodRowsSkeleton rows={4} />;
  if (list.isError) {
    return <MethodLoadError onRetry={() => void list.refetch()} />;
  }

  const methods = list.data.methods;
  const selected =
    methods.find((method) => method.id === chosenId) ?? defaultVersion(methods);

  const startDraft = async (fromMethodId: string | null) => {
    try {
      const detail = await create.mutateAsync({ fromMethodId });
      setChosenId(detail.method.id);
      toast.success(t("itemMethods:versions.draftCreated"));
    } catch (error) {
      toast.error(errorText(error));
    }
  };

  const runActivate = (methodId: string) =>
    activation
      .run((acknowledgedWarnings) =>
        activate.mutateAsync(
          { methodId, acknowledgedWarnings },
          {
            onSuccess: (result) =>
              toast.success(
                result.repointedLineCount > 0
                  ? t("itemMethods:versions.activatedRepointed", {
                      count: result.repointedLineCount,
                    })
                  : t("itemMethods:versions.activated"),
              ),
            onError: (error) => {
              if (!readPreflight(error)) toast.error(errorText(error));
            },
          },
        ),
      )
      .catch(() => undefined);

  if (!selected) {
    return (
      <EmptyState
        icon={<Workflow aria-hidden />}
        title={t("itemMethods:versions.emptyTitle")}
        description={
          canUpdate
            ? t("itemMethods:versions.emptyDescription")
            : t("itemMethods:versions.emptyReadOnly")
        }
        action={
          canUpdate && (
            <Button loading={create.isPending} onClick={() => startDraft(null)}>
              <FilePlus2 aria-hidden />
              {t("itemMethods:versions.newDraft")}
            </Button>
          )
        }
      />
    );
  }

  const plainDraft = selected.status === "draft" && !selected.changeRequest;
  const primary =
    plainDraft && canRelease
      ? {
          icon: CheckCircle2,
          label: t("itemMethods:versions.activate"),
          onClick: () => void runActivate(selected.id),
          loading: activate.isPending,
        }
      : selected.status !== "draft" && canUpdate
        ? {
            icon: FilePlus2,
            label: t("itemMethods:versions.newDraftFrom"),
            onClick: () => void startDraft(selected.id),
            loading: create.isPending,
          }
        : null;

  const more: MoreAction[] = [
    ...(canUpdate
      ? [
          {
            id: "blank",
            label: t("itemMethods:versions.newBlankDraft"),
            icon: FilePlus2,
            onSelect: () => void startDraft(null),
          },
          ...(selected.status === "draft"
            ? [
                {
                  id: "from",
                  label: t("itemMethods:versions.newDraftFrom"),
                  icon: FilePlus2,
                  onSelect: () => void startDraft(selected.id),
                },
              ]
            : []),
          {
            id: "copy",
            label: t("itemMethods:versions.copyTo"),
            icon: Copy,
            onSelect: () => setCopyOpen(true),
          },
        ]
      : []),
    ...(selected.status === "archived" && canRelease
      ? [
          {
            id: "restore",
            label: t("itemMethods:versions.restore"),
            icon: History,
            onSelect: () => void runActivate(selected.id),
          },
        ]
      : []),
    {
      id: "export",
      label: t("itemMethods:versions.exportBom"),
      icon: Download,
      onSelect: () =>
        void exportItemBom(itemId, { methodId: selected.id })
          .then(({ blob, fileName }) => downloadBlob(blob, fileName))
          .catch(() => toast.error(t("itemMethods:errors.generic"))),
    },
    ...(plainDraft && canUpdate
      ? [
          {
            id: "delete",
            label: t("itemMethods:versions.deleteDraft"),
            icon: Trash2,
            destructive: true,
            onSelect: () => setDeleteOpen(true),
          },
        ]
      : []),
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${id}-version`} className="sr-only">
          {t("itemMethods:versions.label")}
        </Label>
        <OptionSelect
          id={`${id}-version`}
          size="sm"
          value={selected.id}
          onChange={(value) => value && setChosenId(value)}
          options={methods.map((method) => ({
            value: method.id,
            label: t("itemMethods:versions.option", {
              version: method.version,
              status: labels.status[method.status],
            }),
          }))}
        />
        <MethodStatusBadge status={selected.status} />
        {selected.changeRequest && (
          <span className="text-muted-foreground text-xs">
            {t("itemMethods:editor.changeRequest", {
              number: selected.changeRequest.number,
            })}
          </span>
        )}
        <div className="ms-auto flex items-center gap-1">
          {primary && (
            <HeaderAction
              icon={primary.icon}
              label={primary.label}
              onClick={primary.onClick}
              loading={primary.loading}
            />
          )}
          <MoreActions actions={more} />
        </div>
      </div>
      <ItemMethodEditor
        key={selected.id}
        workspaceId={workspaceId}
        itemId={itemId}
        methodId={selected.id}
        mode={selected.changeRequest ? "draft-of-change" : "edit"}
      />
      <PreflightDialog {...activation.dialogProps} describe={describe} />
      <CopyMethodDialog
        workspaceId={workspaceId}
        itemId={itemId}
        methodId={selected.id}
        version={selected.version}
        open={copyOpen}
        onOpenChange={setCopyOpen}
        canRelease={canRelease}
      />
      <ConfirmMethodDelete
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("itemMethods:versions.deleteTitle", {
          version: selected.version,
        })}
        description={t("itemMethods:versions.deleteDescription")}
        pending={remove.isPending}
        onConfirm={async () => {
          try {
            await remove.mutateAsync({ methodId: selected.id });
            setChosenId(null);
            setDeleteOpen(false);
            toast.success(t("itemMethods:versions.deleted"));
          } catch (error) {
            toast.error(errorText(error));
          }
        }}
      />
    </div>
  );
}

function CopyMethodDialog({
  workspaceId,
  itemId,
  methodId,
  version,
  open,
  onOpenChange,
  canRelease,
}: {
  workspaceId: string;
  itemId: string;
  methodId: string;
  version: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canRelease: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const errorText = useMethodErrorText();
  const describe = useDescribeMethodProblem();
  const copy = useCopyItemMethod(workspaceId);
  const preflight = usePreflight();
  const [target, setTarget] = useState<ItemPickerItem | null>(null);
  const [status, setStatus] = useState<"draft" | "active">("draft");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setTarget(null);
      setStatus("draft");
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!target) return;
    await preflight
      .run((acknowledgedWarnings) =>
        copy.mutateAsync(
          {
            methodId,
            input: { toItemId: target.id, status, acknowledgedWarnings },
          },
          {
            onSuccess: () => {
              toast.success(
                t("itemMethods:versions.copied", { number: target.number }),
              );
              onOpenChange(false);
            },
            onError: (error) => {
              if (!readPreflight(error)) toast.error(errorText(error));
            },
          },
        ),
      )
      .catch(() => undefined);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("itemMethods:versions.copyTitle")}</DialogTitle>
            <DialogDescription>
              {t("itemMethods:versions.copyDescription", { version })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <ItemPicker
              workspaceId={workspaceId}
              kinds={["part", "material", "consumable"]}
              excludeIds={[itemId]}
              value={target}
              onChange={setTarget}
              label={t("itemMethods:versions.copyTarget")}
            />
            {canRelease && (
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-status`}>
                  {t("itemMethods:versions.copyAs")}
                </Label>
                <OptionSelect
                  id={`${id}-status`}
                  value={status}
                  onChange={(value) =>
                    setStatus(value === "active" ? "active" : "draft")
                  }
                  options={[
                    {
                      value: "draft",
                      label: t("itemMethods:versions.copyAsDraft"),
                    },
                    {
                      value: "active",
                      label: t("itemMethods:versions.copyAsActive"),
                    },
                  ]}
                />
              </div>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("itemMethods:common.cancel")}
            </Button>
            <Button type="submit" disabled={!target} loading={copy.isPending}>
              {t("itemMethods:versions.copy")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </Dialog>
  );
}
