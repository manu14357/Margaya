import { ExternalLink, Lock, Pencil } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  OptionSelect,
  PropertyRow,
  RecordSection,
} from "@/components/maintenance/maintenance-common";
import { FormError } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  ItemDetail,
  ItemSupply,
  ItemTracking,
  UpdateItemInput,
} from "@/fetchers/item/item";
import { getItem } from "@/fetchers/item/item";
import { useUpdateItem } from "@/hooks/mutations/item/use-item-mutations";
import { useItemCategories } from "@/hooks/queries/item/use-items";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { cn } from "@/lib/cn";
import { formatDateMedium, formatNumber } from "@/lib/format";
import { readPreflight } from "@/lib/posting/preflight";
import { recordPictureUrl } from "@/lib/record-files/thumbnail";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { unitDisplayName } from "@/lib/workspace-apps";
import {
  ITEM_SUPPLIES,
  useItemLabels,
  useOfferedTrackings,
} from "./item-labels";
import { useDescribeItemProblem, useItemErrorText } from "./item-problems";

// An item's details, changed in place: click a value, change it, done. The
// API checks every change again (release control, change requests, BOMs that
// use the item) and may answer with a warning to confirm.

/** Saves one change of an item, with its warnings to confirm. */
export function useSaveItem(workspaceId: string, itemId: string) {
  const update = useUpdateItem(workspaceId, itemId);
  const preflight = usePreflight<ItemDetail>();
  const describe = useDescribeItemProblem();
  const errorText = useItemErrorText();
  return {
    pending: update.isPending,
    /** What is being saved now, to show before the answer is in. */
    saving: update.isPending ? update.variables : undefined,
    save: (
      patch: UpdateItemInput,
      /** True when it dealt with the error itself. */
      handled?: (error: unknown) => boolean,
    ) =>
      preflight
        .run((acknowledgedWarnings) =>
          update.mutateAsync(
            { ...patch, acknowledgedWarnings },
            {
              onError: (error) => {
                if (readPreflight(error) || handled?.(error)) return;
                toast.error(errorText(error));
              },
            },
          ),
        )
        // Shown by onError above.
        .catch(() => undefined),
    dialog: <PreflightDialog {...preflight.dialogProps} describe={describe} />,
  };
}

/** A value that looks like text and opens its list when clicked. */
function SelectProperty({
  label,
  value,
  options,
  noneLabel,
  disabled,
  onSave,
}: {
  label: string;
  value: string | null;
  options: { value: string; label: string }[];
  noneLabel?: string;
  disabled: boolean;
  onSave: (value: string | null) => void;
}) {
  const id = useId();
  return (
    <PropertyRow label={<label htmlFor={id}>{label}</label>}>
      <OptionSelect
        id={id}
        value={value}
        options={options}
        noneLabel={noneLabel}
        disabled={disabled}
        className="-mx-2 w-[calc(100%+1rem)] min-w-0 border-transparent bg-transparent px-2 text-sm shadow-none before:hidden hover:bg-accent/60 sm:min-h-7 dark:bg-transparent [&_[data-slot=select-icon]]:opacity-40 hover:[&_[data-slot=select-icon]]:opacity-100"
        onChange={(next) => {
          if (next !== value) onSave(next);
        }}
      />
    </PropertyRow>
  );
}

const isWebLink = (value: string) => {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

/** A short text: click to type, Enter or leaving saves, Escape gives up. */
function InlineText({
  label,
  value,
  maxLength,
  required = false,
  link = false,
  disabled,
  className,
  onSave,
}: {
  label: string;
  value: string;
  maxLength: number;
  required?: boolean;
  link?: boolean;
  disabled: boolean;
  className?: string;
  onSave: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  // Enter and Escape close the field, which also blurs it: only one ends it.
  const done = useRef(false);
  // The text when the field was opened: another person may save meanwhile.
  const opened = useRef(value);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  const open = () => {
    done.current = false;
    setInvalid(false);
    opened.current = value;
    setDraft(value);
  };
  const close = (backToOpener: boolean) => {
    done.current = true;
    setDraft(null);
    if (backToOpener) requestAnimationFrame(() => opener.current?.focus());
  };
  const commit = (backToOpener: boolean) => {
    if (done.current || draft === null) return;
    const next = draft.trim();
    if (link && next && !isWebLink(next)) {
      setInvalid(true);
      return;
    }
    close(backToOpener);
    // Left as it was found: what somebody else saved meanwhile stays.
    if (next === opened.current || next === value) return;
    if (required && !next) return;
    onSave(next || null);
    if (value !== opened.current) {
      toast.info(t("records:editConflict.replaced", { value: value || "–" }));
    }
  };

  if (draft !== null) {
    return (
      <>
        <Input
          ref={(node: HTMLInputElement | null) => {
            if (node && !node.dataset.opened) {
              node.dataset.opened = "true";
              node.focus();
              node.select();
            }
          }}
          aria-label={label}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          className="w-full"
          value={draft}
          maxLength={maxLength}
          inputMode={link ? "url" : undefined}
          placeholder={link ? "https://" : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => commit(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              commit(true);
            } else if (event.key === "Escape") {
              event.stopPropagation();
              close(true);
            }
          }}
        />
        {invalid && (
          <p
            id={errorId}
            role="alert"
            className="text-destructive-foreground text-xs"
          >
            {t("items:item.linkInvalid")}
          </p>
        )}
      </>
    );
  }
  const change = t("items:item.changeValue", { label });
  if (link && value) {
    return (
      <>
        <WebLink href={value} />
        <Button
          ref={opener}
          variant="ghost"
          size="icon-xs"
          className="ms-auto shrink-0"
          disabled={disabled}
          aria-label={change}
          title={change}
          onClick={open}
        >
          <Pencil aria-hidden />
        </Button>
      </>
    );
  }
  return (
    <button
      ref={opener}
      type="button"
      disabled={disabled}
      aria-label={value ? `${value}. ${change}` : change}
      title={change}
      onClick={open}
      className={cn(
        "-mx-2 w-[calc(100%+1rem)] cursor-text break-words rounded-lg px-2 text-start hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring",
        className,
        !value && "text-muted-foreground",
      )}
    >
      {value || t("items:item.addValue")}
    </button>
  );
}

function TextProperty(
  props: Omit<Parameters<typeof InlineText>[0], "className">,
) {
  return (
    <PropertyRow label={props.label}>
      <InlineText
        {...props}
        className="min-h-7 py-0.5 pointer-coarse:min-h-11"
      />
    </PropertyRow>
  );
}

/** Kilograms, as exact as the API keeps them. */
const WEIGHT_FORMAT = { maximumFractionDigits: 6, useGrouping: false };

function WeightProperty({
  weightKg,
  disabled,
  onSave,
}: {
  weightKg: number | null;
  disabled: boolean;
  onSave: (weightKg: number | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <TextProperty
      label={t("items:fields.weightKg")}
      value={weightKg === null ? "" : formatNumber(weightKg, WEIGHT_FORMAT)}
      maxLength={20}
      disabled={disabled}
      onSave={(typed) => {
        const next = typed === null ? null : Number(typedDecimal(typed));
        if (next !== null && !(next > 0)) {
          toast.error(t("items:item.weightInvalid"));
          return;
        }
        onSave(next);
      }}
    />
  );
}

/** The item's name in the page heading, renamed in place. */
export function ItemTitle({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: ItemDetail;
}) {
  const { t } = useTranslation();
  const { save, saving, pending, dialog } = useSaveItem(workspaceId, item.id);
  return (
    <>
      <InlineText
        label={t("items:fields.name")}
        value={saving?.name ?? item.name}
        maxLength={200}
        required
        disabled={pending}
        onSave={(name) => {
          if (name) void save({ name });
        }}
      />
      {dialog}
    </>
  );
}

function WebLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-w-0 flex-1 items-center gap-1 text-primary underline-offset-2 hover:underline"
    >
      <span className="truncate">{href.replace(/^https?:\/\//, "")}</span>
      <ExternalLink aria-hidden className="size-3 shrink-0" />
    </a>
  );
}

/** Adds the chosen value when the list leaves it out (archived, retired). */
function withCurrent(
  options: { value: string; label: string }[],
  current: { value: string; label: string } | null,
) {
  return !current || options.some((option) => option.value === current.value)
    ? options
    : [...options, current];
}

export function ItemPropertiesPanel({
  workspaceId,
  item,
  canEdit,
}: {
  workspaceId: string;
  item: ItemDetail;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const labels = useItemLabels();
  const trackings = useOfferedTrackings(workspaceId);
  const { save, saving, pending, dialog } = useSaveItem(workspaceId, item.id);
  const categories = useItemCategories(workspaceId, false, canEdit);
  const units = useUnits(canEdit ? workspaceId : undefined);
  const [showAll, setShowAll] = useState(false);
  const activeId = useId();

  const engineering = canEdit && !item.engineeringLocked;
  const day = (value: string) => formatDateMedium(value, i18n.language);
  const supply = saving?.supply ?? item.supply;
  const tracking = saving?.tracking ?? item.tracking;
  const active = saving?.active ?? item.active;
  const unitId = saving?.unitId ?? item.unit.id;
  const categoryId =
    saving?.categoryId !== undefined
      ? saving.categoryId
      : (item.category?.id ?? null);
  const shownText = (key: "externalRef" | "externalUrl") =>
    (saving?.[key] !== undefined ? saving[key] : item[key]) ?? "";
  // A part a change request made is switched on by releasing the change.
  const waitsForChange =
    item.fromChange && item.revisionStatus === "draft" && !item.active;
  // On narrow screens the panel comes before the content, so it shows the
  // first rows and opens on request; beside the content it shows them all.
  const extra = cn("contents", !showAll && "hidden @4xl/record:contents");

  return (
    <section
      aria-label={t("items:item.properties")}
      className="overflow-hidden rounded-lg border border-border bg-card"
    >
      <ItemPicture workspaceId={workspaceId} item={item} />
      <dl className="grid gap-x-6 px-3 py-2 @2xl/record:grid-cols-2 @4xl/record:grid-cols-1">
        <PropertyRow label={t("items:fields.kind")}>
          {labels.kind[item.kind]}
        </PropertyRow>
        {engineering ? (
          <SelectProperty
            label={t("items:fields.supply")}
            value={supply}
            disabled={pending}
            options={ITEM_SUPPLIES.map((value) => ({
              value,
              label: labels.supply[value],
            }))}
            onSave={(value) => void save({ supply: value as ItemSupply })}
          />
        ) : (
          <FixedRow
            label={t("items:fields.supply")}
            locked={canEdit}
            lockedLabel={t("items:item.locked")}
          >
            {labels.supply[item.supply]}
          </FixedRow>
        )}
        {engineering ? (
          <SelectProperty
            label={t("items:fields.unit")}
            value={unitId}
            disabled={pending}
            options={withCurrent(
              (units.data?.units ?? [])
                .filter((unit) => unit.active || unit.id === item.unit.id)
                .map((unit) => ({
                  value: unit.id,
                  label: `${unit.code} · ${unitDisplayName(unit, t)}`,
                })),
              {
                value: item.unit.id,
                label: `${item.unit.code} · ${item.unit.name}`,
              },
            )}
            onSave={(value) => {
              if (value) void save({ unitId: value });
            }}
          />
        ) : (
          <FixedRow
            label={t("items:fields.unit")}
            locked={canEdit}
            lockedLabel={t("items:item.locked")}
          >
            {`${item.unit.code} · ${item.unit.name}`}
          </FixedRow>
        )}
        <div className={extra}>
          {/* A service is never tracked. */}
          {engineering && item.kind !== "service" ? (
            <SelectProperty
              label={t("items:fields.tracking")}
              value={tracking}
              disabled={pending}
              options={withCurrent(
                trackings.map((value) => ({
                  value: value as string,
                  label: labels.tracking[value],
                })),
                { value: item.tracking, label: labels.tracking[item.tracking] },
              )}
              onSave={(value) => void save({ tracking: value as ItemTracking })}
            />
          ) : (
            <FixedRow
              label={t("items:fields.tracking")}
              locked={canEdit && item.kind !== "service"}
              lockedLabel={t("items:item.locked")}
            >
              {labels.tracking[item.tracking]}
            </FixedRow>
          )}
          {canEdit ? (
            <SelectProperty
              label={t("items:fields.category")}
              value={categoryId}
              disabled={pending}
              noneLabel={t("items:fields.noCategory")}
              options={withCurrent(
                (categories.data?.categories ?? []).map((category) => ({
                  value: category.id,
                  label: category.name,
                })),
                item.category
                  ? { value: item.category.id, label: item.category.name }
                  : null,
              )}
              onSave={(value) => void save({ categoryId: value })}
            />
          ) : (
            <PropertyRow label={t("items:fields.category")}>
              {item.category?.name ?? (
                <span className="text-muted-foreground">
                  {t("items:fields.noCategory")}
                </span>
              )}
            </PropertyRow>
          )}
          {canEdit ? (
            <PropertyRow
              label={
                <label htmlFor={activeId}>{t("items:fields.active")}</label>
              }
            >
              <Switch
                id={activeId}
                checked={active}
                disabled={pending || waitsForChange}
                onCheckedChange={(checked) =>
                  void save({ active: Boolean(checked) })
                }
              />
              {waitsForChange && (
                <span className="text-muted-foreground text-xs">
                  {t("items:item.activeWithChange")}
                </span>
              )}
            </PropertyRow>
          ) : (
            <PropertyRow label={t("items:fields.active")}>
              {item.active ? t("items:item.yes") : t("items:item.no")}
            </PropertyRow>
          )}
          {canEdit ? (
            <TextProperty
              label={t("items:fields.externalRef")}
              value={shownText("externalRef")}
              maxLength={200}
              disabled={pending}
              onSave={(externalRef) => void save({ externalRef })}
            />
          ) : (
            item.externalRef && (
              <PropertyRow label={t("items:fields.externalRef")}>
                {item.externalRef}
              </PropertyRow>
            )
          )}
          {canEdit ? (
            <TextProperty
              label={t("items:fields.externalUrl")}
              value={shownText("externalUrl")}
              maxLength={2000}
              link
              disabled={pending}
              onSave={(externalUrl) => void save({ externalUrl })}
            />
          ) : (
            item.externalUrl && (
              <PropertyRow label={t("items:fields.externalUrl")}>
                <WebLink href={item.externalUrl} />
              </PropertyRow>
            )
          )}
          {canEdit ? (
            <WeightProperty
              weightKg={
                saving?.weightKg === undefined ? item.weightKg : saving.weightKg
              }
              disabled={pending}
              onSave={(weightKg) => void save({ weightKg })}
            />
          ) : (
            item.weightKg !== null && (
              <PropertyRow label={t("items:fields.weightKg")}>
                {formatNumber(item.weightKg, WEIGHT_FORMAT)}
              </PropertyRow>
            )
          )}
          <PropertyRow label={t("items:item.created")}>
            {t("items:item.createdBy", {
              name: item.createdBy?.name ?? t("items:item.someone"),
              date: day(item.createdAt),
            })}
          </PropertyRow>
          {item.releasedAt && (
            <PropertyRow label={t("items:item.releasedAt")}>
              {t("items:item.releasedBy", {
                name: item.releasedBy?.name ?? t("items:item.someone"),
                date: day(item.releasedAt),
              })}
            </PropertyRow>
          )}
        </div>
      </dl>
      {canEdit && item.engineeringLocked && (
        <p className="flex items-start gap-2 border-border border-t bg-muted/40 px-3 py-2 text-muted-foreground text-xs">
          <Lock aria-hidden className="mt-0.5 size-3 shrink-0" />
          {t("items:item.engineeringLocked")}
        </p>
      )}
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={showAll}
        className="@4xl/record:hidden w-full rounded-none border-x-0 border-t-border border-b-0 pointer-coarse:min-h-11"
        onClick={() => setShowAll((open) => !open)}
      >
        {showAll ? t("items:item.fewerDetails") : t("items:item.allDetails")}
      </Button>
      {dialog}
    </section>
  );
}

/** A value the release rules protect: plain text with a small lock. */
function FixedRow({
  label,
  locked,
  lockedLabel,
  children,
}: {
  label: string;
  locked: boolean;
  lockedLabel: string;
  children: ReactNode;
}) {
  return (
    <PropertyRow label={label}>
      <span>{children}</span>
      {locked && (
        <Lock
          role="img"
          aria-label={lockedLabel}
          className="size-3 text-muted-foreground"
        />
      )}
    </PropertyRow>
  );
}

/**
 * The item's picture (the thumbnail somebody chose, else the one drawn of
 * its 3D model); nothing without one.
 */
function ItemPicture({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: ItemDetail;
}) {
  const { t } = useTranslation();
  // The file id that failed to load, so a broken picture goes away until the
  // item chooses another one.
  const [failed, setFailed] = useState<string | null>(null);
  const picture = item.picture;
  if (!picture || failed === picture.fileId) return null;
  return (
    <div className="flex h-28 items-center justify-center border-border border-b bg-muted/40 p-2 @4xl/record:h-44">
      <img
        src={recordPictureUrl(workspaceId, picture)}
        alt={t("items:item.thumbnail", { name: item.name })}
        loading="lazy"
        className="max-h-full max-w-full object-contain"
        onError={() => setFailed(picture.fileId)}
      />
    </div>
  );
}

/** The description block, written in place. Hidden when empty for readers. */
export function ItemDescription({
  workspaceId,
  item,
  canEdit,
}: {
  workspaceId: string;
  item: ItemDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const { save, saving, pending, dialog } = useSaveItem(workspaceId, item.id);
  const [draft, setDraft] = useState<string | null>(null);
  const [opened, setOpened] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const others = useEditConflict();
  const edit = (start: string | null) => {
    setOpened(start ?? "");
    setNote(null);
    setDraft(start);
  };
  const text =
    (saving?.description !== undefined
      ? saving.description
      : item.description) ?? "";
  if (!text && !canEdit) return null;
  const submit = async () => {
    if (draft === null) return;
    const next = draft.trim() || null;
    if (next === (opened.trim() || null)) {
      setDraft(null);
      return;
    }
    const met = await others.check(
      { description: opened },
      { description: draft },
      async () => {
        const now = await getItem(item.id);
        return {
          form: { description: now.description ?? "" },
          updatedAt: now.updatedAt,
        };
      },
    );
    if (met) {
      setOpened(met.latest.description);
      setNote(met.message);
      return;
    }
    // The field stays open when the save fails, so nothing typed is lost.
    if (
      next === (item.description ?? null) ||
      (await save({ description: next, readAt: others.readAt() }, (error) =>
        others.late(error, () => void submit()),
      ))
    )
      setDraft(null);
  };
  return (
    <RecordSection
      id={`item-description-${item.id}`}
      title={t("items:fields.description")}
      actions={
        canEdit &&
        draft === null &&
        text && (
          <Button
            size="xs"
            variant="ghost"
            aria-label={t("items:item.changeValue", {
              label: t("items:fields.description"),
            })}
            onClick={() => edit(item.description ?? "")}
          >
            <Pencil aria-hidden className="size-3" />
            {t("items:actions.edit")}
          </Button>
        )
      }
    >
      {draft !== null ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Textarea
            ref={(node: HTMLTextAreaElement | null) => {
              if (node && !node.dataset.opened) {
                node.dataset.opened = "true";
                node.focus();
              }
            }}
            aria-label={t("items:fields.description")}
            value={draft}
            rows={4}
            maxLength={10000}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setDraft(null);
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <FormError>{note}</FormError>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setDraft(null)}
            >
              {t("items:actions.cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              loading={others.checking || pending}
            >
              {t("items:actions.save")}
            </Button>
          </div>
        </form>
      ) : text ? (
        <p className="whitespace-pre-wrap break-words text-sm">{text}</p>
      ) : (
        <button
          type="button"
          className="rounded-md border border-border border-dashed px-3 py-2.5 text-start text-muted-foreground text-sm hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
          onClick={() => edit("")}
        >
          {t("items:item.addDescription")}
        </button>
      )}
      {dialog}
    </RecordSection>
  );
}
