import {
  DATABASE_CURRENCIES,
  DATABASE_NUMBER_FORMATS,
  type DatabaseData,
  type DatabaseProperty,
  type DatabaseView,
  newDatabaseId,
} from "@margaya/editor-schema";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowRight,
  ArrowUpNarrowWide,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  EyeOff,
  Filter,
  Plus,
} from "lucide-react";
import { type ReactNode, type RefObject, useState } from "react";
import { useTranslation } from "react-i18next";
import { Popover, PopoverPopup } from "@/components/ui/popover";
import { cn } from "@/lib/cn";
import {
  addOption,
  addProperty,
  changePropertyType,
  deleteProperty,
  duplicateProperty,
  moveColumnBy,
  orderedColumns,
  renameProperty,
  setColumn,
  updateProperty,
  updateView,
} from "@/lib/page-database/ops";
import { newCondition } from "@/lib/page-database/query";
import { OptionEditor, OptionPill } from "./database-cells";
import { useDatabase } from "./database-context";
import {
  currencyLabel,
  numberFormatLabel,
  PICKABLE_TYPES,
  PROPERTY_ICONS,
  propertyTypeLabel,
} from "./database-labels";
import { useUndoableUpdate } from "./use-undoable-update";

type Panel = "main" | "type" | "options";

function MenuButton({
  icon,
  children,
  onClick,
  destructive,
  trailing,
  disabled,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onClick: () => void;
  destructive?: boolean;
  trailing?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className={cn(
        "margaya-db-menu-item",
        destructive && "text-destructive-foreground",
      )}
      onClick={onClick}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate text-start">{children}</span>
      {trailing}
    </button>
  );
}

/**
 * A column's menu: rename, type (converting the values), number format,
 * options, sort, filter, hide, insert, move, duplicate and delete. The title
 * column keeps its type and can't be hidden, moved or deleted.
 */
export function PropertyMenu({
  property,
  view,
  anchor,
  onClose,
}: {
  property: DatabaseProperty;
  view: DatabaseView;
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data, update } = useDatabase();
  const undoable = useUndoableUpdate();
  const [panel, setPanel] = useState<Panel>("main");
  const [name, setName] = useState(property.name);
  const [editingOption, setEditingOption] = useState<string | null>(null);
  const [newOption, setNewOption] = useState("");
  const isTitle = property.type === "title";
  const columns = orderedColumns(data, view).filter(
    (column) => !view.columns[column.id]?.hidden,
  );
  const index = columns.findIndex((column) => column.id === property.id);
  const TypeIcon = PROPERTY_ICONS[property.type];

  const saveName = () => {
    if (name !== property.name) {
      update((current) => renameProperty(current, property.id, name.trim()));
    }
  };
  const act = (change: Parameters<typeof update>[0]) => {
    saveName();
    update(change);
    onClose();
  };
  const insert = (side: "left" | "right") =>
    act((current) =>
      addProperty(current, "text", t("pages:database.defaults.property"), {
        id: newDatabaseId(),
        viewId: view.id,
        ...(side === "left" && !isTitle
          ? { beforeId: property.id }
          : { afterId: property.id }),
      }),
    );
  const move = (offset: -1 | 1) =>
    act((current) => moveColumnBy(current, view.id, property.id, offset));

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) {
          saveName();
          onClose();
        }
      }}
    >
      <PopoverPopup anchor={anchor} align="start" className="w-64 p-1">
        <div role="menu" aria-label={property.name} className="w-full">
          {panel === "main" && (
            <>
              <div className="p-1">
                <input
                  // biome-ignore lint/a11y/noAutofocus: the menu opens on the name
                  autoFocus
                  className="margaya-db-input border"
                  value={name}
                  aria-label={t("pages:database.property.name")}
                  placeholder={t("pages:database.property.name")}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      saveName();
                      onClose();
                    }
                  }}
                />
              </div>
              <MenuButton
                icon={<TypeIcon className="size-4" aria-hidden />}
                onClick={() => setPanel("type")}
                disabled={isTitle}
                trailing={
                  !isTitle && <ChevronRight className="size-4" aria-hidden />
                }
              >
                {t("pages:database.property.type", {
                  type: propertyTypeLabel(t, property.type),
                })}
              </MenuButton>
              {(property.type === "select" ||
                property.type === "multiSelect") && (
                <MenuButton
                  onClick={() => setPanel("options")}
                  trailing={<ChevronRight className="size-4" aria-hidden />}
                >
                  {t("pages:database.property.editOptions")}
                </MenuButton>
              )}
              {property.type === "number" && (
                <div className="px-2 py-1.5">
                  <p className="pb-1 text-muted-foreground text-xs">
                    {t("pages:database.numberFormat.label")}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {DATABASE_NUMBER_FORMATS.map((format) => (
                      <button
                        key={format}
                        type="button"
                        aria-pressed={property.numberFormat === format}
                        className="margaya-db-chip-button"
                        onClick={() =>
                          update((current) =>
                            updateProperty(current, property.id, {
                              numberFormat: format,
                            }),
                          )
                        }
                      >
                        {numberFormatLabel(t, format)}
                      </button>
                    ))}
                  </div>
                  {property.numberFormat === "currency" && (
                    <select
                      className="margaya-db-select mt-1.5"
                      value={property.currency}
                      aria-label={t("pages:database.numberFormat.currency")}
                      onChange={(event) =>
                        update((current) =>
                          updateProperty(current, property.id, {
                            currency: event.target
                              .value as DatabaseProperty["currency"],
                          }),
                        )
                      }
                    >
                      {DATABASE_CURRENCIES.map((currency) => (
                        <option key={currency} value={currency}>
                          {currencyLabel(currency)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              <div className="margaya-db-menu-separator" />
              <MenuButton
                icon={<ArrowUpNarrowWide className="size-4" aria-hidden />}
                onClick={() =>
                  act((current) =>
                    updateView(current, view.id, {
                      sorts: [{ propertyId: property.id, direction: "asc" }],
                    }),
                  )
                }
              >
                {t("pages:database.property.sortAscending")}
              </MenuButton>
              <MenuButton
                icon={<ArrowDownWideNarrow className="size-4" aria-hidden />}
                onClick={() =>
                  act((current) =>
                    updateView(current, view.id, {
                      sorts: [{ propertyId: property.id, direction: "desc" }],
                    }),
                  )
                }
              >
                {t("pages:database.property.sortDescending")}
              </MenuButton>
              <MenuButton
                icon={<Filter className="size-4" aria-hidden />}
                onClick={() =>
                  act((current) =>
                    updateView(current, view.id, {
                      filter: {
                        ...view.filter,
                        children: [
                          ...view.filter.children,
                          newCondition(property),
                        ],
                      },
                    }),
                  )
                }
              >
                {t("pages:database.property.filter")}
              </MenuButton>
              {!isTitle && (
                <MenuButton
                  icon={<EyeOff className="size-4" aria-hidden />}
                  onClick={() =>
                    act((current) =>
                      setColumn(current, view.id, property.id, {
                        hidden: true,
                      }),
                    )
                  }
                >
                  {t("pages:database.property.hide")}
                </MenuButton>
              )}
              <div className="margaya-db-menu-separator" />
              {!isTitle && (
                <MenuButton
                  icon={<BetweenVerticalStart className="size-4" aria-hidden />}
                  onClick={() => insert("left")}
                >
                  {t("pages:database.property.insertLeft")}
                </MenuButton>
              )}
              <MenuButton
                icon={<BetweenVerticalEnd className="size-4" aria-hidden />}
                onClick={() => insert("right")}
              >
                {t("pages:database.property.insertRight")}
              </MenuButton>
              {!isTitle && index > 1 && (
                <MenuButton
                  icon={<ArrowLeft className="size-4" aria-hidden />}
                  onClick={() => move(-1)}
                >
                  {t("pages:database.property.moveLeft")}
                </MenuButton>
              )}
              {!isTitle && index < columns.length - 1 && (
                <MenuButton
                  icon={<ArrowRight className="size-4" aria-hidden />}
                  onClick={() => move(1)}
                >
                  {t("pages:database.property.moveRight")}
                </MenuButton>
              )}
              <MenuButton
                icon={<Copy className="size-4" aria-hidden />}
                onClick={() =>
                  act((current) =>
                    duplicateProperty(
                      current,
                      property.id,
                      t("pages:database.property.copyName", {
                        name: property.name,
                      }),
                    ),
                  )
                }
              >
                {t("pages:database.property.duplicate")}
              </MenuButton>
              {!isTitle && (
                <MenuButton
                  icon={<Columns3 className="size-4" aria-hidden />}
                  destructive
                  onClick={() => {
                    onClose();
                    undoable(
                      (current) => deleteProperty(current, property.id),
                      t("pages:database.property.deleted", {
                        name: property.name,
                      }),
                    );
                  }}
                >
                  {t("pages:database.property.delete")}
                </MenuButton>
              )}
            </>
          )}

          {panel === "type" && (
            <>
              <MenuButton
                icon={<ChevronLeft className="size-4" aria-hidden />}
                onClick={() => setPanel("main")}
              >
                {t("pages:database.property.changeType")}
              </MenuButton>
              <div className="margaya-db-menu-separator" />
              {PICKABLE_TYPES.map((type) => {
                const Icon = PROPERTY_ICONS[type];
                return (
                  <MenuButton
                    key={type}
                    icon={<Icon className="size-4" aria-hidden />}
                    onClick={() => {
                      if (type === property.type) return onClose();
                      const change = (current: DatabaseData) =>
                        changePropertyType(current, property.id, type);
                      const kept = change(data).rows.filter(
                        (row) => row.cells[property.id] !== undefined,
                      ).length;
                      const lost =
                        data.rows.filter(
                          (row) => row.cells[property.id] !== undefined,
                        ).length - kept;
                      onClose();
                      if (lost <= 0) return update(change);
                      undoable(
                        change,
                        t("pages:database.property.valuesLost", {
                          count: lost,
                          type: propertyTypeLabel(t, type),
                        }),
                      );
                    }}
                    trailing={
                      property.type === type ? (
                        <span className="sr-only">
                          {t("pages:database.property.current")}
                        </span>
                      ) : null
                    }
                  >
                    {propertyTypeLabel(t, type)}
                  </MenuButton>
                );
              })}
            </>
          )}

          {panel === "options" && (
            <>
              <MenuButton
                icon={<ChevronLeft className="size-4" aria-hidden />}
                onClick={() => setPanel("main")}
              >
                {t("pages:database.property.editOptions")}
              </MenuButton>
              <div className="margaya-db-menu-separator" />
              <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
                {property.options.map((option) =>
                  editingOption === option.id ? (
                    <OptionEditor
                      key={option.id}
                      property={property}
                      option={option}
                      onClose={() => setEditingOption(null)}
                    />
                  ) : (
                    <button
                      key={option.id}
                      type="button"
                      className="margaya-db-menu-item"
                      aria-label={t("pages:database.options.edit", {
                        option: option.name,
                      })}
                      onClick={() => setEditingOption(option.id)}
                    >
                      <OptionPill option={option} />
                    </button>
                  ),
                )}
              </div>
              <form
                className="flex items-center gap-1 p-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmed = newOption.trim();
                  if (!trimmed) return;
                  update((current) => addOption(current, property.id, trimmed));
                  setNewOption("");
                }}
              >
                <input
                  className="margaya-db-input border"
                  value={newOption}
                  placeholder={t("pages:database.options.add")}
                  aria-label={t("pages:database.options.add")}
                  onChange={(event) => setNewOption(event.target.value)}
                />
                <button
                  type="submit"
                  className="margaya-db-icon-button"
                  aria-label={t("pages:database.options.add")}
                >
                  <Plus className="size-4" aria-hidden />
                </button>
              </form>
            </>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
