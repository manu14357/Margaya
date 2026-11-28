import type {
  DatabaseCurrency,
  DatabaseDateBucket,
  DatabaseFilterOperator,
  DatabaseNumberFormat,
  DatabaseOptionColor,
  DatabasePropertyType,
  DatabaseStat,
  DatabaseViewType,
} from "@margaya/editor-schema";
import type { TFunction } from "i18next";
import {
  AlignLeft,
  AtSign,
  Calendar,
  CalendarDays,
  CheckSquare,
  CircleDot,
  Clock,
  Columns3,
  Gauge,
  Hash,
  Link2,
  type LucideIcon,
  Table2,
  Tags,
  Type,
} from "lucide-react";
import type { CSSProperties } from "react";

// Static label keys for every enum the database block shows, so the i18n
// report sees each key, and icons for property and view types.

export function propertyTypeLabel(t: TFunction, type: DatabasePropertyType) {
  switch (type) {
    case "title":
      return t("pages:database.types.title");
    case "text":
      return t("pages:database.types.text");
    case "number":
      return t("pages:database.types.number");
    case "select":
      return t("pages:database.types.select");
    case "multiSelect":
      return t("pages:database.types.multiSelect");
    case "checkbox":
      return t("pages:database.types.checkbox");
    case "date":
      return t("pages:database.types.date");
    case "progress":
      return t("pages:database.types.progress");
    case "url":
      return t("pages:database.types.url");
    case "member":
      return t("pages:database.types.member");
    case "createdTime":
      return t("pages:database.types.createdTime");
  }
}

export const PROPERTY_ICONS: Record<DatabasePropertyType, LucideIcon> = {
  title: Type,
  text: AlignLeft,
  number: Hash,
  select: CircleDot,
  multiSelect: Tags,
  checkbox: CheckSquare,
  date: Calendar,
  progress: Gauge,
  url: Link2,
  member: AtSign,
  createdTime: Clock,
};

/** Types offered when adding or changing a property (never the title). */
export const PICKABLE_TYPES: Exclude<DatabasePropertyType, "title">[] = [
  "text",
  "number",
  "select",
  "multiSelect",
  "checkbox",
  "date",
  "progress",
  "url",
  "member",
  "createdTime",
];

export function viewTypeLabel(t: TFunction, type: DatabaseViewType) {
  switch (type) {
    case "table":
      return t("pages:database.views.table");
    case "kanban":
      return t("pages:database.views.kanban");
    case "calendar":
      return t("pages:database.views.calendar");
  }
}

export const VIEW_ICONS: Record<DatabaseViewType, LucideIcon> = {
  table: Table2,
  kanban: Columns3,
  calendar: CalendarDays,
};

export function numberFormatLabel(t: TFunction, format: DatabaseNumberFormat) {
  switch (format) {
    case "plain":
      return t("pages:database.numberFormat.plain");
    case "percent":
      return t("pages:database.numberFormat.percent");
    case "currency":
      return t("pages:database.numberFormat.currency");
  }
}

/** Currency codes read the same in every language. */
export function currencyLabel(currency: DatabaseCurrency) {
  return currency;
}

export function operatorLabel(t: TFunction, operator: DatabaseFilterOperator) {
  switch (operator) {
    case "is":
      return t("pages:database.operators.is");
    case "isNot":
      return t("pages:database.operators.isNot");
    case "contains":
      return t("pages:database.operators.contains");
    case "notContains":
      return t("pages:database.operators.notContains");
    case "startsWith":
      return t("pages:database.operators.startsWith");
    case "endsWith":
      return t("pages:database.operators.endsWith");
    case "eq":
      return t("pages:database.operators.eq");
    case "neq":
      return t("pages:database.operators.neq");
    case "lt":
      return t("pages:database.operators.lt");
    case "lte":
      return t("pages:database.operators.lte");
    case "gt":
      return t("pages:database.operators.gt");
    case "gte":
      return t("pages:database.operators.gte");
    case "before":
      return t("pages:database.operators.before");
    case "after":
      return t("pages:database.operators.after");
    case "on":
      return t("pages:database.operators.on");
    case "checked":
      return t("pages:database.operators.checked");
    case "unchecked":
      return t("pages:database.operators.unchecked");
    case "isAnyOf":
      return t("pages:database.operators.isAnyOf");
    case "isNoneOf":
      return t("pages:database.operators.isNoneOf");
    case "containsAny":
      return t("pages:database.operators.containsAny");
    case "containsAll":
      return t("pages:database.operators.containsAll");
    case "containsNone":
      return t("pages:database.operators.containsNone");
    case "notContainsAll":
      return t("pages:database.operators.notContainsAll");
    case "isEmpty":
      return t("pages:database.operators.isEmpty");
    case "isNotEmpty":
      return t("pages:database.operators.isNotEmpty");
  }
}

export function statLabel(t: TFunction, stat: DatabaseStat) {
  switch (stat) {
    case "count":
      return t("pages:database.stats.count");
    case "countValues":
      return t("pages:database.stats.countValues");
    case "countUnique":
      return t("pages:database.stats.countUnique");
    case "countEmpty":
      return t("pages:database.stats.countEmpty");
    case "countNotEmpty":
      return t("pages:database.stats.countNotEmpty");
    case "percentEmpty":
      return t("pages:database.stats.percentEmpty");
    case "percentNotEmpty":
      return t("pages:database.stats.percentNotEmpty");
    case "sum":
      return t("pages:database.stats.sum");
    case "average":
      return t("pages:database.stats.average");
    case "median":
      return t("pages:database.stats.median");
    case "min":
      return t("pages:database.stats.min");
    case "max":
      return t("pages:database.stats.max");
    case "range":
      return t("pages:database.stats.range");
    case "countChecked":
      return t("pages:database.stats.countChecked");
    case "countUnchecked":
      return t("pages:database.stats.countUnchecked");
    case "percentChecked":
      return t("pages:database.stats.percentChecked");
  }
}

export function dateBucketLabel(t: TFunction, bucket: DatabaseDateBucket) {
  switch (bucket) {
    case "day":
      return t("pages:database.group.day");
    case "week":
      return t("pages:database.group.week");
    case "month":
      return t("pages:database.group.month");
    case "year":
      return t("pages:database.group.year");
  }
}

export function colorLabel(t: TFunction, color: DatabaseOptionColor) {
  switch (color) {
    case "gray":
      return t("pages:database.colors.gray");
    case "green":
      return t("pages:database.colors.green");
    case "blue":
      return t("pages:database.colors.blue");
    case "purple":
      return t("pages:database.colors.purple");
    case "pink":
      return t("pages:database.colors.pink");
    case "orange":
      return t("pages:database.colors.orange");
    case "teal":
      return t("pages:database.colors.teal");
    case "red":
      return t("pages:database.colors.red");
    case "indigo":
      return t("pages:database.colors.indigo");
  }
}

const COLOR_TOKENS: Record<DatabaseOptionColor, string> = {
  gray: "var(--status-backlog)",
  green: "var(--avatar-1)",
  blue: "var(--avatar-2)",
  purple: "var(--avatar-3)",
  pink: "var(--avatar-4)",
  orange: "var(--avatar-5)",
  teal: "var(--avatar-6)",
  red: "var(--avatar-7)",
  indigo: "var(--avatar-8)",
};

/** A soft pill of an option's colour, legible in both themes. */
export function optionStyle(color: DatabaseOptionColor): CSSProperties {
  const token = COLOR_TOKENS[color];
  return {
    backgroundColor: `color-mix(in srgb, ${token} 18%, var(--background))`,
    color: `color-mix(in srgb, ${token} 60%, var(--foreground))`,
  };
}

export function optionSwatch(color: DatabaseOptionColor): CSSProperties {
  return { backgroundColor: COLOR_TOKENS[color] };
}
