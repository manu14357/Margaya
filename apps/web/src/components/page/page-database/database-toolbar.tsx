import {
  DATABASE_DATE_BUCKETS,
  DATABASE_LIMITS,
  type DatabaseCellValue,
  type DatabaseFilterCondition,
  type DatabaseFilterGroup,
  type DatabaseFilterNode,
  type DatabaseProperty,
  type DatabaseView,
  newDatabaseId,
  newProperty,
  positionAfterAll,
} from "@margaya/editor-schema";
import {
  ArrowUpDown,
  Eye,
  EyeOff,
  Filter,
  Group,
  ListPlus,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/cn";
import {
  addProperty,
  KANBAN_GROUP_TYPES,
  orderedColumns,
  setColumn,
  updateView,
} from "@/lib/page-database/ops";
import {
  countConditions,
  newCondition,
  newFilterGroup,
  operatorsFor,
  operatorTakesValue,
  updateFilterNode,
} from "@/lib/page-database/query";
import { OptionPill } from "./database-cells";
import { useDatabase } from "./database-context";
import {
  dateBucketLabel,
  operatorLabel,
  PICKABLE_TYPES,
  PROPERTY_ICONS,
  propertyTypeLabel,
} from "./database-labels";

function ToolbarPopover({
  icon,
  label,
  count,
  children,
  className,
}: {
  icon: ReactNode;
  label: string;
  count?: number;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={cn("margaya-db-tool", count ? "is-active" : undefined)}
          />
        }
      >
        {icon}
        <span>{label}</span>
        {count ? <span className="margaya-db-tool-count">{count}</span> : null}
      </PopoverTrigger>
      <PopoverPopup align="end" className={cn("w-80 p-2", className)}>
        <div className="flex w-full flex-col gap-2">{children}</div>
      </PopoverPopup>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// Filter

function ChoiceValue({
  property,
  value,
  onChange,
}: {
  property: DatabaseProperty;
  value: DatabaseCellValue;
  onChange: (value: DatabaseCellValue) => void;
}) {
  const { members, memberName } = useDatabase();
  const selected = Array.isArray(value) ? value : [];
  const choices =
    property.type === "member"
      ? members.map((member) => ({ id: member.id, name: member.label }))
      : property.options.map((option) => ({
          id: option.id,
          name: option.name,
        }));
  const toggle = (id: string) =>
    onChange(
      selected.includes(id)
        ? selected.filter((item) => item !== id)
        : [...selected, id],
    );
  return (
    <div className="flex flex-wrap gap-1">
      {choices.map((choice) => {
        const option = property.options.find((o) => o.id === choice.id);
        return (
          <button
            key={choice.id}
            type="button"
            aria-pressed={selected.includes(choice.id)}
            className="margaya-db-chip-button"
            onClick={() => toggle(choice.id)}
          >
            {option ? (
              <OptionPill option={option} />
            ) : (
              choice.name || memberName(choice.id)
            )}
          </button>
        );
      })}
    </div>
  );
}

function ConditionValue({
  property,
  condition,
  onChange,
}: {
  property: DatabaseProperty;
  condition: DatabaseFilterCondition;
  onChange: (value: DatabaseCellValue) => void;
}) {
  const { t } = useTranslation();
  if (!operatorTakesValue(condition.operator)) return null;
  const label = t("pages:database.filter.value");
  switch (property.type) {
    case "select":
    case "multiSelect":
    case "member":
      return (
        <ChoiceValue
          property={property}
          value={condition.value}
          onChange={onChange}
        />
      );
    case "number":
    case "progress":
      return (
        <input
          type="number"
          className="margaya-db-input border"
          aria-label={label}
          value={typeof condition.value === "number" ? condition.value : ""}
          onChange={(event) =>
            onChange(
              event.target.value === "" ? null : Number(event.target.value),
            )
          }
        />
      );
    case "date":
    case "createdTime":
      return (
        <input
          type="date"
          className="margaya-db-input border"
          aria-label={label}
          value={typeof condition.value === "string" ? condition.value : ""}
          onChange={(event) => onChange(event.target.value || null)}
        />
      );
    default:
      return (
        <input
          className="margaya-db-input border"
          aria-label={label}
          placeholder={label}
          value={typeof condition.value === "string" ? condition.value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}

function FilterGroupEditor({
  group,
  depth,
  onChange,
  root,
}: {
  group: DatabaseFilterGroup;
  depth: number;
  onChange: (group: DatabaseFilterGroup) => void;
  root: DatabaseFilterGroup;
}) {
  const { t } = useTranslation();
  const { data } = useDatabase();
  const total = countConditions(root);
  const canAdd = total < DATABASE_LIMITS.conditions;
  const first = data.properties[0];

  const replace = (id: string, next: DatabaseFilterNode | null) =>
    onChange(updateFilterNode(group, id, () => next));

  return (
    <div
      className={cn("flex flex-col gap-2", depth > 0 && "margaya-db-subgroup")}
    >
      {group.children.map((child, index) => (
        <div key={child.id} className="flex items-start gap-2">
          <div className="w-14 shrink-0 pt-1.5 text-muted-foreground text-xs">
            {index === 0 ? (
              t("pages:database.filter.where")
            ) : index === 1 ? (
              <select
                className="margaya-db-select"
                value={group.mode}
                aria-label={t("pages:database.filter.mode")}
                onChange={(event) =>
                  onChange({
                    ...group,
                    mode: event.target.value === "or" ? "or" : "and",
                  })
                }
              >
                <option value="and">{t("pages:database.filter.and")}</option>
                <option value="or">{t("pages:database.filter.or")}</option>
              </select>
            ) : group.mode === "and" ? (
              t("pages:database.filter.and")
            ) : (
              t("pages:database.filter.or")
            )}
          </div>
          <div className="min-w-0 flex-1">
            {child.type === "group" ? (
              <FilterGroupEditor
                group={child}
                depth={depth + 1}
                root={root}
                onChange={(next) => replace(child.id, next)}
              />
            ) : (
              <ConditionEditor
                condition={child}
                onChange={(next) => replace(child.id, next)}
              />
            )}
          </div>
          <button
            type="button"
            className="margaya-db-icon-button mt-0.5"
            aria-label={t("pages:database.filter.remove")}
            onClick={() => replace(child.id, null)}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      ))}
      <div className="flex gap-2">
        <button
          type="button"
          className="margaya-db-text-button"
          disabled={!canAdd || !first}
          onClick={() =>
            first &&
            onChange({
              ...group,
              children: [...group.children, newCondition(first)],
            })
          }
        >
          <Plus className="size-3.5" aria-hidden />
          {t("pages:database.filter.addCondition")}
        </button>
        {depth < DATABASE_LIMITS.filterDepth - 1 && (
          <button
            type="button"
            className="margaya-db-text-button"
            disabled={!canAdd || !first}
            onClick={() => {
              if (!first) return;
              const sub = newFilterGroup(group.mode === "and" ? "or" : "and");
              sub.children = [newCondition(first)];
              onChange({ ...group, children: [...group.children, sub] });
            }}
          >
            <ListPlus className="size-3.5" aria-hidden />
            {t("pages:database.filter.addGroup")}
          </button>
        )}
      </div>
    </div>
  );
}

function ConditionEditor({
  condition,
  onChange,
}: {
  condition: DatabaseFilterCondition;
  onChange: (condition: DatabaseFilterCondition) => void;
}) {
  const { t } = useTranslation();
  const { data } = useDatabase();
  const property = data.properties.find((p) => p.id === condition.propertyId);
  if (!property) return null;
  const operators = operatorsFor(property.type);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-1.5">
        <select
          className="margaya-db-select min-w-0 flex-1"
          value={condition.propertyId}
          aria-label={t("pages:database.filter.property")}
          onChange={(event) => {
            const next = data.properties.find(
              (p) => p.id === event.target.value,
            );
            if (next) onChange({ ...newCondition(next), id: condition.id });
          }}
        >
          {data.properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || propertyTypeLabel(t, p.type)}
            </option>
          ))}
        </select>
        <select
          className="margaya-db-select min-w-0 flex-1"
          value={condition.operator}
          aria-label={t("pages:database.filter.operator")}
          onChange={(event) =>
            onChange({
              ...condition,
              operator: event.target
                .value as DatabaseFilterCondition["operator"],
            })
          }
        >
          {operators.map((operator) => (
            <option key={operator} value={operator}>
              {operatorLabel(t, operator)}
            </option>
          ))}
        </select>
      </div>
      <ConditionValue
        property={property}
        condition={condition}
        onChange={(value) => onChange({ ...condition, value })}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sort, group, properties

function SortEditor({ view }: { view: DatabaseView }) {
  const { t } = useTranslation();
  const { data, update } = useDatabase();
  const setSorts = (sorts: DatabaseView["sorts"]) =>
    update((current) => updateView(current, view.id, { sorts }));
  const unused = data.properties.filter(
    (p) => !view.sorts.some((sort) => sort.propertyId === p.id),
  );
  return (
    <>
      {view.sorts.length === 0 && (
        <p className="text-muted-foreground text-xs">
          {t("pages:database.sort.empty")}
        </p>
      )}
      {view.sorts.map((sort, index) => (
        <div key={sort.propertyId} className="flex items-center gap-1.5">
          <select
            className="margaya-db-select min-w-0 flex-1"
            value={sort.propertyId}
            aria-label={t("pages:database.sort.property")}
            onChange={(event) =>
              setSorts(
                view.sorts.map((item, i) =>
                  i === index
                    ? { ...item, propertyId: event.target.value }
                    : item,
                ),
              )
            }
          >
            {data.properties
              .filter(
                (p) =>
                  p.id === sort.propertyId ||
                  !view.sorts.some((item) => item.propertyId === p.id),
              )
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name || propertyTypeLabel(t, p.type)}
                </option>
              ))}
          </select>
          <select
            className="margaya-db-select"
            value={sort.direction}
            aria-label={t("pages:database.sort.direction")}
            onChange={(event) =>
              setSorts(
                view.sorts.map((item, i) =>
                  i === index
                    ? {
                        ...item,
                        direction:
                          event.target.value === "desc" ? "desc" : "asc",
                      }
                    : item,
                ),
              )
            }
          >
            <option value="asc">{t("pages:database.sort.ascending")}</option>
            <option value="desc">{t("pages:database.sort.descending")}</option>
          </select>
          <button
            type="button"
            className="margaya-db-icon-button"
            aria-label={t("pages:database.sort.remove")}
            onClick={() => setSorts(view.sorts.filter((_, i) => i !== index))}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      ))}
      {unused[0] && view.sorts.length < DATABASE_LIMITS.sorts && (
        <button
          type="button"
          className="margaya-db-text-button self-start"
          onClick={() =>
            unused[0] &&
            setSorts([
              ...view.sorts,
              { propertyId: unused[0].id, direction: "asc" },
            ])
          }
        >
          <Plus className="size-3.5" aria-hidden />
          {t("pages:database.sort.add")}
        </button>
      )}
    </>
  );
}

function GroupEditor({ view }: { view: DatabaseView }) {
  const { t } = useTranslation();
  const { data, update } = useDatabase();
  const kanban = view.type === "kanban";
  const choices = data.properties.filter(
    (p) => !kanban || KANBAN_GROUP_TYPES.has(p.type),
  );
  const property = data.properties.find(
    (p) => p.id === view.groupBy?.propertyId,
  );
  const setGroup = (groupBy: DatabaseView["groupBy"]) =>
    update((current) => updateView(current, view.id, { groupBy }));
  return (
    <>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground">
          {t("pages:database.group.by")}
        </span>
        <select
          className="margaya-db-select"
          value={view.groupBy?.propertyId ?? ""}
          onChange={(event) =>
            setGroup(
              event.target.value
                ? {
                    propertyId: event.target.value,
                    hideEmpty: view.groupBy?.hideEmpty ?? false,
                    dateBucket: view.groupBy?.dateBucket ?? "month",
                  }
                : null,
            )
          }
        >
          {!kanban && (
            <option value="">{t("pages:database.group.none")}</option>
          )}
          {kanban && !view.groupBy && <option value="" />}
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || propertyTypeLabel(t, p.type)}
            </option>
          ))}
        </select>
      </label>
      {kanban && choices.length === 0 && (
        <p className="text-muted-foreground text-xs">
          {t("pages:database.kanban.needsGroup")}
        </p>
      )}
      {view.groupBy &&
        (property?.type === "date" || property?.type === "createdTime") && (
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground">
              {t("pages:database.group.bucket")}
            </span>
            <select
              className="margaya-db-select"
              value={view.groupBy.dateBucket}
              onChange={(event) =>
                view.groupBy &&
                setGroup({
                  ...view.groupBy,
                  dateBucket: event.target
                    .value as (typeof DATABASE_DATE_BUCKETS)[number],
                })
              }
            >
              {DATABASE_DATE_BUCKETS.map((bucket) => (
                <option key={bucket} value={bucket}>
                  {dateBucketLabel(t, bucket)}
                </option>
              ))}
            </select>
          </label>
        )}
      {view.groupBy && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="margaya-db-checkbox"
            checked={view.groupBy.hideEmpty}
            onChange={(event) =>
              view.groupBy &&
              setGroup({ ...view.groupBy, hideEmpty: event.target.checked })
            }
          />
          {t("pages:database.group.hideEmpty")}
        </label>
      )}
    </>
  );
}

function PropertiesEditor({ view }: { view: DatabaseView }) {
  const { t } = useTranslation();
  const { data, update } = useDatabase();
  const columns = orderedColumns(data, view);
  return (
    <>
      <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
        {columns.map((property) => {
          const Icon = PROPERTY_ICONS[property.type];
          const hidden = view.columns[property.id]?.hidden === true;
          const isTitle = property.type === "title";
          return (
            <div key={property.id} className="margaya-db-menu-item">
              <Icon className="size-4" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                {property.name || propertyTypeLabel(t, property.type)}
              </span>
              {!isTitle && (
                <button
                  type="button"
                  className="margaya-db-icon-button"
                  aria-pressed={!hidden}
                  aria-label={
                    hidden
                      ? t("pages:database.property.show", {
                          name: property.name,
                        })
                      : t("pages:database.property.hideNamed", {
                          name: property.name,
                        })
                  }
                  onClick={() =>
                    update((current) =>
                      setColumn(current, view.id, property.id, {
                        hidden: !hidden,
                      }),
                    )
                  }
                >
                  {hidden ? (
                    <EyeOff className="size-3.5" aria-hidden />
                  ) : (
                    <Eye className="size-3.5" aria-hidden />
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <AddPropertyButtons viewId={view.id} />
    </>
  );
}

/** One button per type: adds a property of that type at the end. */
export function AddPropertyButtons({ viewId }: { viewId: string }) {
  const { t } = useTranslation();
  const { data, update } = useDatabase();
  if (data.properties.length >= DATABASE_LIMITS.properties) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-muted-foreground text-xs">
        {t("pages:database.property.add")}
      </p>
      <div className="grid grid-cols-2 gap-1">
        {PICKABLE_TYPES.map((type) => {
          const Icon = PROPERTY_ICONS[type];
          return (
            <button
              key={type}
              type="button"
              className="margaya-db-menu-item"
              onClick={() =>
                update((current) => {
                  const next = addProperty(
                    current,
                    type,
                    propertyTypeLabel(t, type),
                  );
                  const added = next.properties.at(-1);
                  return added
                    ? setColumn(next, viewId, added.id, { hidden: false })
                    : next;
                })
              }
            >
              <Icon className="size-4" aria-hidden />
              <span className="truncate">{propertyTypeLabel(t, type)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The end-date choice that adds a new date property for it. */
const NEW_END_DATE = "__new__";

function CalendarEditor({ view }: { view: DatabaseView }) {
  const { t } = useTranslation();
  const { data, update } = useDatabase();
  const dates = data.properties.filter(
    (p) => p.type === "date" || p.type === "createdTime",
  );
  const ends = data.properties.filter(
    (p) => p.type === "date" && p.id !== view.dateProperty,
  );
  const startIsDate = data.properties.some(
    (p) => p.id === view.dateProperty && p.type === "date",
  );
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground">
          {t("pages:database.calendar.dateProperty")}
        </span>
        <select
          className="margaya-db-select"
          value={view.dateProperty ?? ""}
          onChange={(event) =>
            update((current) =>
              updateView(current, view.id, {
                dateProperty: event.target.value || null,
              }),
            )
          }
        >
          <option value="" />
          {dates.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || propertyTypeLabel(t, p.type)}
            </option>
          ))}
        </select>
      </label>
      {startIsDate && (
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">
            {t("pages:database.calendar.endDateProperty")}
          </span>
          <select
            className="margaya-db-select"
            value={view.endDateProperty ?? ""}
            onChange={(event) => {
              const value = event.target.value;
              update((current) => {
                if (value !== NEW_END_DATE) {
                  return updateView(current, view.id, {
                    endDateProperty: value || null,
                  });
                }
                const id = newDatabaseId();
                const end = newProperty(
                  "date",
                  t("pages:database.defaults.endDate"),
                  positionAfterAll(current.properties),
                  id,
                );
                return updateView(
                  { ...current, properties: [...current.properties, end] },
                  view.id,
                  { endDateProperty: id },
                );
              });
            }}
          >
            <option value="">{t("pages:database.calendar.noEndDate")}</option>
            {ends.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name || propertyTypeLabel(t, p.type)}
              </option>
            ))}
            <option value={NEW_END_DATE}>
              {t("pages:database.calendar.addEndDate")}
            </option>
          </select>
        </label>
      )}
    </div>
  );
}

/**
 * The bar above a view: search, filter, sort, group and properties. Viewers
 * see the controls only when a setting is active, and can't change them.
 */
export function DatabaseToolbar({
  view,
  search,
  onSearch,
  onAddRow,
}: {
  view: DatabaseView;
  search: string;
  onSearch: (value: string) => void;
  onAddRow: () => void;
}) {
  const { t } = useTranslation();
  const { editable, update } = useDatabase();
  const conditions = countConditions(view.filter);
  return (
    <div className="margaya-db-toolbar">
      <label className="margaya-db-search">
        <Search className="size-3.5" aria-hidden />
        <input
          value={search}
          placeholder={t("pages:database.toolbar.search")}
          aria-label={t("pages:database.toolbar.search")}
          onChange={(event) => onSearch(event.target.value)}
        />
      </label>
      {editable && (
        <>
          <ToolbarPopover
            icon={<Filter className="size-3.5" aria-hidden />}
            label={t("pages:database.toolbar.filter")}
            count={conditions}
            className="w-[26rem] max-w-[calc(100vw-2rem)]"
          >
            <FilterGroupEditor
              group={view.filter}
              root={view.filter}
              depth={0}
              onChange={(filter) =>
                update((current) =>
                  updateView(current, view.id, {
                    filter: { ...filter, id: "root" },
                  }),
                )
              }
            />
          </ToolbarPopover>
          <ToolbarPopover
            icon={<ArrowUpDown className="size-3.5" aria-hidden />}
            label={t("pages:database.toolbar.sort")}
            count={view.sorts.length}
          >
            <SortEditor view={view} />
          </ToolbarPopover>
          {view.type !== "calendar" && (
            <ToolbarPopover
              icon={<Group className="size-3.5" aria-hidden />}
              label={t("pages:database.toolbar.group")}
              count={view.groupBy && view.type !== "kanban" ? 1 : 0}
            >
              <GroupEditor view={view} />
            </ToolbarPopover>
          )}
          <ToolbarPopover
            icon={<Settings2 className="size-3.5" aria-hidden />}
            label={t("pages:database.toolbar.properties")}
          >
            {view.type === "calendar" && <CalendarEditor view={view} />}
            <PropertiesEditor view={view} />
          </ToolbarPopover>
          <button
            type="button"
            className="margaya-db-tool is-primary"
            onClick={onAddRow}
          >
            <Plus className="size-3.5" aria-hidden />
            <span>{t("pages:database.toolbar.new")}</span>
          </button>
        </>
      )}
      {!editable && (conditions > 0 || view.sorts.length > 0) && (
        <span className="text-muted-foreground text-xs">
          {[
            conditions > 0 &&
              t("pages:database.toolbar.filterCount", { count: conditions }),
            view.sorts.length > 0 &&
              t("pages:database.toolbar.sortCount", {
                count: view.sorts.length,
              }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
      {editable && conditions > 0 && (
        <button
          type="button"
          className="margaya-db-icon-button"
          aria-label={t("pages:database.filter.clear")}
          title={t("pages:database.filter.clear")}
          onClick={() =>
            update((current) =>
              updateView(current, view.id, {
                filter: { ...view.filter, children: [] },
              }),
            )
          }
        >
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}
