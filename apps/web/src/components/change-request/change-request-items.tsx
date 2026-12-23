import { Link } from "@tanstack/react-router";
import { ArrowRight, Paperclip, PencilRuler, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemMethodEditor } from "@/components/item-method/item-method-editor";
import { ItemPicker } from "@/components/item-method/item-picker";
import {
  NONE,
  OptionSelect,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetPanel,
  SheetTitle,
} from "@/components/ui/sheet";
import type {
  ChangeRequest,
  ChangeRequestItem,
  ChangeType,
} from "@/fetchers/change-request/change-request";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import {
  useAddChangeItem,
  useRemoveChangeItem,
  useUpdateChangeItem,
} from "@/hooks/mutations/change-request/use-change-request-mutations";
import { toast } from "@/lib/toast";
import {
  errorMessage,
  itemText,
  useChangeRequestLabels,
} from "./change-request-ui";

const ITEM_KINDS = ["part", "material", "tool", "consumable", "service"];
const MODES = ["consume_first", "prefer_new", "stock_only", "no_stock"];

/**
 * The affected items of a change request: what each changes, the draft it
 * made (a method version, a new revision or a new part) and, in draft, the
 * controls to add, edit and remove them.
 */
export function ChangeRequestItems({
  changeRequest,
  workspaceId,
}: {
  changeRequest: ChangeRequest;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ChangeRequestItem | null>(null);
  const editable = changeRequest.canEditItems;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {changeRequest.items.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-muted-foreground text-sm">
          {editable
            ? t("changeRequests:items.emptyEditable")
            : t("changeRequests:items.empty")}
        </p>
      ) : (
        <ul
          aria-label={t("changeRequests:items.title")}
          className="divide-y divide-border/60 rounded-lg border"
        >
          {changeRequest.items.map((item) => (
            <ItemRow
              key={item.id}
              item={item}
              workspaceId={workspaceId}
              editable={editable}
              onEditDraft={() => setEditing(item)}
            />
          ))}
        </ul>
      )}
      {editable && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setAdding(true)}
        >
          <Plus aria-hidden />
          {t("changeRequests:items.add")}
        </Button>
      )}
      <AddItemDialog
        changeRequest={changeRequest}
        workspaceId={workspaceId}
        open={adding}
        onOpenChange={setAdding}
      />
      <DraftSheet
        item={editing}
        workspaceId={workspaceId}
        number={changeRequest.number}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

function ItemRow({
  item,
  workspaceId,
  editable,
  onEditDraft,
}: {
  item: ChangeRequestItem;
  workspaceId: string;
  editable: boolean;
  onEditDraft: () => void;
}) {
  const { t } = useTranslation();
  const labels = useChangeRequestLabels();
  const remove = useRemoveChangeItem(workspaceId);
  const [confirming, setConfirming] = useState(false);
  const target = item.newItem ?? item.item;

  return (
    <li className="flex min-w-0 flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Badge variant="secondary" size="sm">
            {labels.changeType[item.changeType]}
          </Badge>
          {item.releasedAt && (
            <Badge variant="success" size="sm">
              {t("changeRequests:items.released")}
            </Badge>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
          {item.item && <ItemLink workspaceId={workspaceId} item={item.item} />}
          {item.item && item.newItem && (
            <ArrowRight
              aria-label={t("changeRequests:items.becomes")}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          )}
          {item.newItem && (
            <ItemLink workspaceId={workspaceId} item={item.newItem} />
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          {[
            item.draftMethod
              ? t(
                  item.releasedAt
                    ? "changeRequests:items.methodVersion"
                    : "changeRequests:items.draftVersion",
                  { version: item.draftMethod.version },
                )
              : t("changeRequests:items.noMethod"),
            item.baseMethod
              ? t("changeRequests:items.baseVersion", {
                  version: item.baseMethod.version,
                })
              : null,
            item.supersessionMode
              ? t("changeRequests:items.cutoverSummary", {
                  mode: labels.supersession[item.supersessionMode] ?? "",
                })
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {item.note && (
          <p className="whitespace-pre-wrap break-words text-xs">{item.note}</p>
        )}
        {editable && item.changeType === "new_part" && item.item && (
          <CutoverFields item={item} workspaceId={workspaceId} />
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        {item.newItem && (
          <Button
            variant="ghost"
            size="xs"
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                params={{ workspaceId, itemId: item.newItem.id }}
                search={{ view: "files" }}
              />
            }
          >
            <Paperclip aria-hidden />
            {t("changeRequests:items.files")}
          </Button>
        )}
        {item.draftMethod && target && (
          <Button variant="outline" size="xs" onClick={onEditDraft}>
            <PencilRuler aria-hidden />
            {editable
              ? t("changeRequests:items.editDraft")
              : item.releasedAt
                ? t("changeRequests:items.viewMethod")
                : t("changeRequests:items.viewDraft")}
          </Button>
        )}
        {editable &&
          (confirming ? (
            <>
              <Button
                variant="destructive"
                size="xs"
                loading={remove.isPending}
                onClick={() =>
                  remove.mutate(item.id, {
                    onError: (caught) =>
                      toast.error(
                        errorMessage(
                          caught,
                          t("changeRequests:toast.saveError"),
                        ),
                      ),
                    onSettled: () => setConfirming(false),
                  })
                }
              >
                {t("changeRequests:items.confirmRemove")}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setConfirming(false)}
              >
                {t("common:actions.cancel")}
              </Button>
            </>
          ) : (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("changeRequests:items.remove", {
                item: itemText(target),
              })}
              onClick={() => setConfirming(true)}
            >
              <Trash2 aria-hidden />
            </Button>
          ))}
      </div>
    </li>
  );
}

function ItemLink({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: NonNullable<ChangeRequestItem["item"]>;
}) {
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/items/item/$itemId"
      params={{ workspaceId, itemId: item.id }}
      className="min-w-0 truncate rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="font-mono text-xs">
        {item.number}
        {item.revision ? ` ${item.revision}` : ""}
      </span>{" "}
      <span>{item.name}</span>
    </Link>
  );
}

/** When a new part takes over from the item it replaces. */
function CutoverFields({
  item,
  workspaceId,
}: {
  item: ChangeRequestItem;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const labels = useChangeRequestLabels();
  const id = useId();
  const update = useUpdateChangeItem(workspaceId);
  const save = (body: Parameters<typeof update.mutate>[0]["body"]) =>
    update.mutate(
      { changeItemId: item.id, body },
      {
        onError: (caught) =>
          toast.error(
            errorMessage(caught, t("changeRequests:toast.saveError")),
          ),
      },
    );
  return (
    <fieldset className="mt-1 grid gap-2 rounded-md border border-dashed p-2 sm:grid-cols-3">
      <legend className="px-1 text-muted-foreground text-xs">
        {t("changeRequests:cutover.title")}
      </legend>
      <div className="space-y-1">
        <Label htmlFor={`${id}-mode`} className="text-xs">
          {t("changeRequests:cutover.mode")}
        </Label>
        <OptionSelect
          id={`${id}-mode`}
          value={item.supersessionMode ?? null}
          noneLabel={t("changeRequests:cutover.none")}
          options={MODES.map((mode) => ({
            value: mode,
            label: labels.supersession[mode] ?? mode,
          }))}
          onChange={(value) =>
            save({
              supersessionMode:
                value && value !== NONE ? (value as "consume_first") : null,
            })
          }
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-off`} className="text-xs">
          {t("changeRequests:cutover.discontinuedOn")}
        </Label>
        <Input
          id={`${id}-off`}
          type="date"
          defaultValue={item.discontinuedOn ?? ""}
          disabled={!item.supersessionMode}
          onBlur={(event) => {
            const value = event.target.value || null;
            if (value !== item.discontinuedOn) save({ discontinuedOn: value });
          }}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-on`} className="text-xs">
          {t("changeRequests:cutover.effectiveFrom")}
        </Label>
        <Input
          id={`${id}-on`}
          type="date"
          defaultValue={item.effectiveFrom ?? ""}
          disabled={!item.supersessionMode}
          onBlur={(event) => {
            const value = event.target.value || null;
            if (value !== item.effectiveFrom) save({ effectiveFrom: value });
          }}
        />
      </div>
    </fieldset>
  );
}

/** The draft method, in the method editor (frozen outside draft). */
function DraftSheet({
  item,
  workspaceId,
  number,
  onClose,
}: {
  item: ChangeRequestItem | null;
  workspaceId: string;
  number: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const target = item ? (item.newItem ?? item.item) : null;
  return (
    <Sheet open={item !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>
            {item?.releasedAt
              ? itemText(target)
              : t("changeRequests:draft.title", { item: itemText(target) })}
          </SheetTitle>
          <SheetDescription>
            {item?.releasedAt
              ? t("changeRequests:draft.released", { number })
              : t("changeRequests:draft.description", { number })}
          </SheetDescription>
        </SheetHeader>
        <SheetPanel>
          {item?.draftMethod && target && (
            <ItemMethodEditor
              workspaceId={workspaceId}
              itemId={target.id}
              methodId={item.draftMethod.id}
              mode="draft-of-change"
            />
          )}
        </SheetPanel>
      </SheetContent>
    </Sheet>
  );
}

function AddItemDialog({
  changeRequest,
  workspaceId,
  open,
  onOpenChange,
}: {
  changeRequest: ChangeRequest;
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useChangeRequestLabels();
  const id = useId();
  const add = useAddChangeItem(workspaceId, changeRequest.id);
  const [changeType, setChangeType] = useState<ChangeType>("version");
  const [item, setItem] = useState<ItemPickerItem | null>(null);
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const [kind, setKind] = useState("part");
  const [supply, setSupply] = useState<"make" | "buy" | "stock">("make");
  const [error, setError] = useState<string | null>(null);
  const [switched, setSwitched] = useState(false);
  const listed = new Set(
    changeRequest.items.map((row) => row.item?.id).filter(Boolean) as string[],
  );

  // A bought item has no method to version; the server says the same.
  const pick = (next: ItemPickerItem | null) => {
    setItem(next);
    setError(null);
    if (next && next.supply !== "make" && changeType === "version") {
      setChangeType("revision");
      setSwitched(true);
    }
  };
  const reset = () => {
    setSwitched(false);
    setChangeType("version");
    setItem(null);
    setName("");
    setNumber("");
    setKind("part");
    setSupply("make");
    setError(null);
  };
  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };
  const newPart = changeType === "new_part";
  const ready = newPart ? name.trim().length > 0 : item !== null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setError(null);
    add.mutate(
      newPart
        ? {
            changeType,
            ...(item ? { itemId: item.id } : {}),
            newPart: {
              name: name.trim(),
              kind: kind as "part",
              supply,
              ...(number.trim() ? { number: number.trim() } : {}),
            },
          }
        : { changeType, itemId: item?.id },
      {
        onSuccess: () => {
          toast.success(t("changeRequests:toast.itemAdded"));
          close(false);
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
            <DialogTitle>{t("changeRequests:add.title")}</DialogTitle>
            <DialogDescription>
              {labels.changeTypeHint[changeType]}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-type`}>
                {t("changeRequests:add.type")}
              </Label>
              <OptionSelect
                id={`${id}-type`}
                value={changeType}
                options={(["version", "revision", "new_part"] as const).map(
                  (value) => ({ value, label: labels.changeType[value] }),
                )}
                onChange={(value) => {
                  setChangeType((value ?? "version") as ChangeType);
                  setSwitched(false);
                }}
              />
              {switched && (
                <output className="block text-muted-foreground text-xs">
                  {t("changeRequests:add.switchedToRevision")}
                </output>
              )}
            </div>
            {newPart && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor={`${id}-name`}>
                    {t("changeRequests:add.name")}
                  </Label>
                  <Input
                    id={`${id}-name`}
                    value={name}
                    maxLength={200}
                    onChange={(event) => setName(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-number`}>
                    {t("changeRequests:add.number")}
                  </Label>
                  <Input
                    id={`${id}-number`}
                    value={number}
                    maxLength={64}
                    placeholder={t("changeRequests:add.numberPlaceholder")}
                    onChange={(event) => setNumber(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-kind`}>
                    {t("changeRequests:add.kind")}
                  </Label>
                  <OptionSelect
                    id={`${id}-kind`}
                    value={kind}
                    options={ITEM_KINDS.map((value) => ({
                      value,
                      label: t(`changeRequests:add.kinds.${value}`),
                    }))}
                    onChange={(value) => setKind(value ?? "part")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-supply`}>
                    {t("changeRequests:add.supply")}
                  </Label>
                  <OptionSelect
                    id={`${id}-supply`}
                    value={supply}
                    options={(["make", "buy", "stock"] as const).map(
                      (value) => ({
                        value,
                        label: t(`changeRequests:add.supplies.${value}`),
                      }),
                    )}
                    onChange={(value) =>
                      setSupply((value ?? "make") as "make" | "buy" | "stock")
                    }
                  />
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <span className="font-medium text-sm">
                {newPart
                  ? t("changeRequests:add.replaces")
                  : t("changeRequests:add.item")}
              </span>
              {item && (
                <div className="flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-sm">
                  <span className="min-w-0 truncate">
                    {item.number} · {item.name}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setItem(null)}
                  >
                    {t("changeRequests:add.clear")}
                  </Button>
                </div>
              )}
              <ItemPicker
                workspaceId={workspaceId}
                kinds={ITEM_KINDS}
                excludeIds={[...listed]}
                value={item}
                onChange={pick}
                label={t("changeRequests:add.search")}
              />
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
            <Button type="submit" loading={add.isPending} disabled={!ready}>
              {t("changeRequests:add.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
