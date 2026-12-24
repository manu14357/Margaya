import {
  DATABASE_OPTION_COLORS,
  type DatabaseCellValue,
  type DatabaseOption,
  type DatabaseProperty,
  type DatabaseRow,
  formatDatabaseNumber,
  isWebUrl,
  newDatabaseId,
  rowValue,
} from "@margaya/editor-schema";
import { Check, Ellipsis, Plus, Square, Trash2, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverPopup } from "@/components/ui/popover";
import { cn } from "@/lib/cn";
import { getInitials } from "@/lib/get-initials";
import {
  addOption,
  deleteOption,
  rememberPeople,
  setCell,
  updateOption,
} from "@/lib/page-database/ops";
import { numberText, typedNumber } from "@/lib/page-database/typed-number";
import { toast } from "@/lib/toast";
import { useDatabase } from "./database-context";
import { colorLabel, optionStyle, optionSwatch } from "./database-labels";
import { useUndoableUpdate } from "./use-undoable-update";

// How each property type shows a value, and how it is edited.

const dateFormats = new Map<string, Intl.DateTimeFormat>();
function dateFormat(locale: string, withTime: boolean) {
  const key = `${locale}|${withTime}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(
      locale,
      withTime
        ? { dateStyle: "medium", timeStyle: "short" }
        : { dateStyle: "medium" },
    );
    dateFormats.set(key, format);
  }
  return format;
}

/** `YYYY-MM-DD` as a local date. */
export function parseDay(day: string): Date {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}

export function formatDay(day: string, locale: string): string {
  return dateFormat(locale, false).format(parseDay(day));
}

export function OptionPill({
  option,
  onRemove,
  className,
}: {
  option: DatabaseOption;
  onRemove?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <span
      className={cn("margaya-db-pill", className)}
      style={optionStyle(option.color)}
    >
      <span className="truncate">{option.name || " "}</span>
      {onRemove && (
        <button
          type="button"
          className="margaya-db-pill-remove"
          aria-label={t("pages:database.cell.removeValue", {
            value: option.name,
          })}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <X className="size-3" aria-hidden />
        </button>
      )}
    </span>
  );
}

function MemberChip({ userId }: { userId: string }) {
  const { members, memberName } = useDatabase();
  const member = members.find((m) => m.id === userId);
  const name = memberName(userId);
  return (
    <span className="margaya-db-member">
      <Avatar className="size-5">
        {member?.image ? <AvatarImage src={member.image} alt="" /> : null}
        <AvatarFallback className="text-[10px]">
          {getInitials(name || "?")}
        </AvatarFallback>
      </Avatar>
      <span className="truncate">{name}</span>
    </span>
  );
}

function optionsOf(property: DatabaseProperty, value: DatabaseCellValue) {
  const ids = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? [value]
      : [];
  return ids
    .map((id) => property.options.find((option) => option.id === id))
    .filter((option): option is DatabaseOption => Boolean(option));
}

/** A cell's value, read-only. */
export function CellDisplay({
  property,
  row,
  compact = false,
}: {
  property: DatabaseProperty;
  row: DatabaseRow;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { locale, editable, update } = useDatabase();
  const value = rowValue(row, property);
  switch (property.type) {
    case "title":
    case "text":
      return typeof value === "string" ? (
        <span className={cn(!compact && "margaya-db-text")}>{value}</span>
      ) : null;
    case "url":
      if (typeof value !== "string") return null;
      // Compact values sit inside a card's button: no link in a button.
      return isWebUrl(value) && !compact ? (
        <a
          href={value}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="margaya-db-link"
          onClick={(event) => event.stopPropagation()}
        >
          {value}
        </a>
      ) : (
        <span>{value}</span>
      );
    case "number":
      return typeof value === "number" ? (
        <span className="tabular-nums">
          {formatDatabaseNumber(value, property, locale)}
        </span>
      ) : null;
    case "progress":
      if (typeof value !== "number") return null;
      return (
        <span className="margaya-db-progress">
          <span
            className="margaya-db-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={value}
            aria-label={property.name}
          >
            <span
              className="margaya-db-progress-bar"
              style={{ width: `${value}%` }}
            />
          </span>
          <span className="tabular-nums text-xs">{value}%</span>
        </span>
      );
    case "checkbox":
      if (compact) {
        return (
          <span className="inline-flex items-center gap-1">
            {value === true ? (
              <Check className="size-3.5" aria-hidden />
            ) : (
              <Square className="size-3.5" aria-hidden />
            )}
            <span>{property.name}</span>
            <span className="sr-only">
              {value === true
                ? t("pages:database.group.checked")
                : t("pages:database.group.unchecked")}
            </span>
          </span>
        );
      }
      return (
        <input
          type="checkbox"
          className="margaya-db-checkbox"
          checked={value === true}
          disabled={!editable}
          aria-label={property.name || t("pages:database.types.checkbox")}
          onChange={(event) =>
            update((data) =>
              setCell(data, row.id, property.id, event.target.checked),
            )
          }
          onClick={(event) => event.stopPropagation()}
        />
      );
    case "select":
    case "multiSelect":
      return (
        <span className="margaya-db-pills">
          {optionsOf(property, value).map((option) => (
            <OptionPill key={option.id} option={option} />
          ))}
        </span>
      );
    case "member":
      return Array.isArray(value) ? (
        <span className="margaya-db-pills">
          {value.map((id) => (
            <MemberChip key={id} userId={id} />
          ))}
        </span>
      ) : null;
    case "date":
      return typeof value === "string" ? (
        <span>{formatDay(value, locale)}</span>
      ) : null;
    case "createdTime":
      return typeof value === "string" ? (
        <span className="text-muted-foreground">
          {dateFormat(locale, true).format(new Date(value))}
        </span>
      ) : null;
  }
}

// ---------------------------------------------------------------------------
// Editing

export type EditorExit = "down" | "up" | "right" | "left" | null;

type EditorProps = {
  property: DatabaseProperty;
  row: DatabaseRow;
  /** The cell's element (popover editors open beside it). */
  anchor: RefObject<HTMLElement | null>;
  /** A typed character that started the edit. */
  initialText?: string;
  onDone: (exit: EditorExit) => void;
};

/** Whether a type is edited in place (text box) rather than in a popover. */
export function editsInline(property: DatabaseProperty) {
  return ["title", "text", "url", "number", "progress"].includes(property.type);
}

export function CellEditor(props: EditorProps) {
  switch (props.property.type) {
    case "title":
    case "text":
    case "url":
    case "number":
    case "progress":
      return <TextCellEditor {...props} />;
    case "select":
    case "multiSelect":
      return <SelectCellEditor {...props} />;
    case "member":
      return <MemberCellEditor {...props} />;
    case "date":
      return <DateCellEditor {...props} />;
    default:
      return null;
  }
}

function TextCellEditor({ property, row, initialText, onDone }: EditorProps) {
  const { t } = useTranslation();
  const { update } = useDatabase();
  const current = rowValue(row, property);
  const numeric = property.type === "number" || property.type === "progress";
  const [text, setText] = useState(
    initialText ??
      (typeof current === "number"
        ? numberText(current)
        : current === null
          ? ""
          : String(current)),
  );
  const done = useRef(false);

  const commit = (exit: EditorExit) => {
    if (done.current) return;
    done.current = true;
    let value: DatabaseCellValue = text.trim() === "" ? null : text;
    if (numeric && value !== null) {
      const number = typedNumber(String(value));
      if (number === null) {
        // The old value stays; say why the typed one is gone.
        toast.error(t("pages:database.cell.notANumber", { text }));
      }
      value =
        number !== null
          ? property.type === "progress"
            ? Math.min(100, Math.max(0, number))
            : number
          : current;
    }
    if (property.type === "url" && typeof value === "string") {
      value = value.trim();
    }
    if (value !== current) {
      update((data) => setCell(data, row.id, property.id, value));
    }
    onDone(exit);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      commit("down");
    } else if (event.key === "Escape") {
      event.preventDefault();
      done.current = true;
      onDone(null);
    } else if (event.key === "Tab") {
      event.preventDefault();
      commit(event.shiftKey ? "left" : "right");
    }
  };

  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: the cell was opened for editing
      autoFocus
      className="margaya-db-input"
      value={text}
      inputMode={numeric ? "decimal" : property.type === "url" ? "url" : "text"}
      aria-label={property.name || t("pages:database.cell.edit")}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => commit(null)}
      onFocus={(event) => {
        if (initialText === undefined) event.target.select();
      }}
    />
  );
}

function CellPopover({
  anchor,
  onDone,
  children,
  className,
}: {
  anchor: RefObject<HTMLElement | null>;
  onDone: (exit: EditorExit) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onDone(null);
      }}
    >
      <PopoverPopup
        anchor={anchor}
        align="start"
        side="bottom"
        className={cn("w-64 p-0", className)}
      >
        {children}
      </PopoverPopup>
    </Popover>
  );
}

/** Keyboard-driven list with a search box (selects and members). */
function useListKeys(count: number, onPick: (index: number) => void) {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (active >= count) setActive(Math.max(0, count - 1));
  }, [active, count]);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(count - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (count > 0) onPick(active);
    }
  };
  return { active, setActive, onKeyDown };
}

function SelectCellEditor({ property, row, anchor, onDone }: EditorProps) {
  const { t } = useTranslation();
  const { update } = useDatabase();
  const multiple = property.type === "multiSelect";
  const value = rowValue(row, property);
  const selected = useMemo(
    () =>
      Array.isArray(value) ? value : typeof value === "string" ? [value] : [],
    [value],
  );
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const trimmed = query.trim();
  const matches = property.options.filter((option) =>
    option.name.toLowerCase().includes(trimmed.toLowerCase()),
  );
  const exact = property.options.some(
    (option) => option.name.toLowerCase() === trimmed.toLowerCase(),
  );
  const canCreate = trimmed !== "" && !exact;

  const toggle = (optionId: string) => {
    update((data) => {
      if (!multiple) {
        return setCell(
          data,
          row.id,
          property.id,
          selected[0] === optionId ? null : optionId,
        );
      }
      const next = selected.includes(optionId)
        ? selected.filter((id) => id !== optionId)
        : [...selected, optionId];
      return setCell(data, row.id, property.id, next);
    });
    setQuery("");
    if (!multiple) onDone(null);
  };

  const create = () => {
    const id = newDatabaseId();
    update((data) => {
      const next = addOption(data, property.id, trimmed, { id });
      const ids = multiple ? [...selected, id] : id;
      return setCell(next, row.id, property.id, ids);
    });
    setQuery("");
    if (!multiple) onDone(null);
  };

  const items = canCreate ? matches.length + 1 : matches.length;
  const keys = useListKeys(items, (index) => {
    const option = matches[index];
    if (option) toggle(option.id);
    else if (canCreate) create();
  });

  return (
    <CellPopover anchor={anchor} onDone={onDone}>
      <div className="flex w-full flex-col">
        <div className="margaya-db-chooser-head">
          {optionsOf(property, value).map((option) => (
            <OptionPill
              key={option.id}
              option={option}
              onRemove={() => toggle(option.id)}
            />
          ))}
          <input
            // biome-ignore lint/a11y/noAutofocus: the picker was just opened
            autoFocus
            className="margaya-db-chooser-input"
            value={query}
            placeholder={t("pages:database.cell.searchOrCreate")}
            aria-label={t("pages:database.cell.searchOrCreate")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Backspace" &&
                query === "" &&
                selected.length > 0
              ) {
                const last = selected[selected.length - 1];
                if (last) toggle(last);
                return;
              }
              keys.onKeyDown(event);
            }}
          />
        </div>
        <div
          className="margaya-db-chooser-list"
          role="listbox"
          aria-multiselectable={multiple}
          aria-label={property.name}
        >
          {matches.map((option, index) =>
            editing === option.id ? (
              <OptionEditor
                key={option.id}
                property={property}
                option={option}
                onClose={() => setEditing(null)}
              />
            ) : (
              <div
                key={option.id}
                role="option"
                tabIndex={-1}
                aria-selected={selected.includes(option.id)}
                className={cn(
                  "margaya-db-chooser-item",
                  keys.active === index && "is-active",
                )}
                onMouseEnter={() => keys.setActive(index)}
                onClick={() => toggle(option.id)}
                onKeyDown={() => {}}
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    !selected.includes(option.id) && "invisible",
                  )}
                  aria-hidden
                />
                <OptionPill option={option} />
                <button
                  type="button"
                  className="margaya-db-icon-button ms-auto"
                  aria-label={t("pages:database.options.edit", {
                    option: option.name,
                  })}
                  onClick={(event) => {
                    event.stopPropagation();
                    setEditing(option.id);
                  }}
                >
                  <Ellipsis className="size-3.5" aria-hidden />
                </button>
              </div>
            ),
          )}
          {canCreate && (
            <div
              role="option"
              tabIndex={-1}
              aria-selected={false}
              className={cn(
                "margaya-db-chooser-item",
                keys.active === matches.length && "is-active",
              )}
              onMouseEnter={() => keys.setActive(matches.length)}
              onClick={create}
              onKeyDown={() => {}}
            >
              <Plus className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">
                {t("pages:database.options.create", { name: trimmed })}
              </span>
            </div>
          )}
          {items === 0 && (
            <p className="px-3 py-2 text-muted-foreground text-xs">
              {t("pages:database.options.empty")}
            </p>
          )}
        </div>
      </div>
    </CellPopover>
  );
}

/** Rename, recolour or delete one select option. */
export function OptionEditor({
  property,
  option,
  onClose,
}: {
  property: DatabaseProperty;
  option: DatabaseOption;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { update } = useDatabase();
  const undoable = useUndoableUpdate();
  const [name, setName] = useState(option.name);
  const save = () => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== option.name) {
      update((data) =>
        updateOption(data, property.id, option.id, { name: trimmed }),
      );
    }
  };
  return (
    <div className="margaya-db-option-editor">
      <input
        // biome-ignore lint/a11y/noAutofocus: opened to rename this option
        autoFocus
        className="margaya-db-input border"
        value={name}
        aria-label={t("pages:database.options.name")}
        onChange={(event) => setName(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            save();
            onClose();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <fieldset className="margaya-db-swatches">
        <legend className="sr-only">{t("pages:database.options.color")}</legend>
        {DATABASE_OPTION_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-pressed={option.color === color}
            aria-label={colorLabel(t, color)}
            title={colorLabel(t, color)}
            className="margaya-db-swatch"
            style={optionSwatch(color)}
            onClick={() =>
              update((data) =>
                updateOption(data, property.id, option.id, { color }),
              )
            }
          >
            {option.color === color && (
              <Check className="size-3 text-background" aria-hidden />
            )}
          </button>
        ))}
      </fieldset>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="margaya-db-text-button text-destructive-foreground"
          onClick={() => {
            undoable(
              (data) => deleteOption(data, property.id, option.id),
              t("pages:database.options.deleted", { name: option.name }),
            );
            onClose();
          }}
        >
          <Trash2 className="size-3.5" aria-hidden />
          {t("pages:database.options.delete")}
        </button>
        <button
          type="button"
          className="margaya-db-text-button"
          onClick={() => {
            save();
            onClose();
          }}
        >
          {t("pages:database.options.done")}
        </button>
      </div>
    </div>
  );
}

function MemberCellEditor({ property, row, anchor, onDone }: EditorProps) {
  const { t } = useTranslation();
  const { update, members, memberName } = useDatabase();
  const value = rowValue(row, property);
  const selected = Array.isArray(value) ? value : [];
  const [query, setQuery] = useState("");
  const matches = members.filter((member) =>
    member.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const toggle = (userId: string) => {
    const name = members.find((m) => m.id === userId)?.label ?? "";
    update((data) => {
      const next = selected.includes(userId)
        ? selected.filter((id) => id !== userId)
        : [...selected, userId];
      return rememberPeople(setCell(data, row.id, property.id, next), [
        { id: userId, name },
      ]);
    });
    setQuery("");
  };
  const keys = useListKeys(matches.length, (index) => {
    const member = matches[index];
    if (member) toggle(member.id);
  });
  return (
    <CellPopover anchor={anchor} onDone={onDone}>
      <div className="flex w-full flex-col">
        <div className="margaya-db-chooser-head">
          {selected.map((id) => (
            <span key={id} className="margaya-db-pill bg-muted">
              <span className="truncate">{memberName(id)}</span>
              <button
                type="button"
                className="margaya-db-pill-remove"
                aria-label={t("pages:database.cell.removeValue", {
                  value: memberName(id),
                })}
                onClick={() => toggle(id)}
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
          <input
            // biome-ignore lint/a11y/noAutofocus: the picker was just opened
            autoFocus
            className="margaya-db-chooser-input"
            value={query}
            placeholder={t("pages:database.cell.searchPeople")}
            aria-label={t("pages:database.cell.searchPeople")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={keys.onKeyDown}
          />
        </div>
        <div
          className="margaya-db-chooser-list"
          role="listbox"
          aria-multiselectable
          aria-label={property.name}
        >
          {matches.map((member, index) => (
            <div
              key={member.id}
              role="option"
              tabIndex={-1}
              aria-selected={selected.includes(member.id)}
              className={cn(
                "margaya-db-chooser-item",
                keys.active === index && "is-active",
              )}
              onMouseEnter={() => keys.setActive(index)}
              onClick={() => toggle(member.id)}
              onKeyDown={() => {}}
            >
              <Check
                className={cn(
                  "size-3.5 shrink-0",
                  !selected.includes(member.id) && "invisible",
                )}
                aria-hidden
              />
              <MemberChip userId={member.id} />
            </div>
          ))}
          {matches.length === 0 && (
            <p className="px-3 py-2 text-muted-foreground text-xs">
              {t("pages:database.cell.noPeople")}
            </p>
          )}
        </div>
      </div>
    </CellPopover>
  );
}

function toDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function DateCellEditor({ property, row, anchor, onDone }: EditorProps) {
  const { t } = useTranslation();
  const { update } = useDatabase();
  const value = rowValue(row, property);
  const selected = typeof value === "string" ? parseDay(value) : undefined;
  const set = (day: string | null) => {
    update((data) => setCell(data, row.id, property.id, day));
    onDone(null);
  };
  return (
    <CellPopover anchor={anchor} onDone={onDone} className="w-auto">
      <div className="flex flex-col">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => set(date ? toDay(date) : null)}
          autoFocus
        />
        {value !== null && (
          <button
            type="button"
            className="margaya-db-text-button m-2 self-start"
            onClick={() => set(null)}
          >
            {t("pages:database.cell.clearDate")}
          </button>
        )}
      </div>
    </CellPopover>
  );
}
