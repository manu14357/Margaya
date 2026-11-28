import {
  type DatabaseProperty,
  type DatabaseView,
  formatDatabaseNumber,
} from "@margaya/editor-schema";
import { Check, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { RowGroup } from "@/lib/page-database/query";
import { formatDay, OptionPill, parseDay } from "./database-cells";
import { useDatabase } from "./database-context";

/** A group's heading: its option, person, check state, date range or value. */
export function GroupLabel({
  property,
  group,
  view,
}: {
  property: DatabaseProperty;
  group: RowGroup;
  view: Pick<DatabaseView, "groupBy">;
}) {
  const { t } = useTranslation();
  const { locale, memberName } = useDatabase();
  if (group.empty) {
    return (
      <span className="text-muted-foreground">
        {t("pages:database.group.noValue", {
          property: property.name,
        })}
      </span>
    );
  }
  switch (property.type) {
    case "select":
    case "multiSelect": {
      const option = property.options.find((o) => o.id === group.key);
      return option ? <OptionPill option={option} /> : null;
    }
    case "member":
      return <span className="font-medium">{memberName(group.key)}</span>;
    case "checkbox":
      return (
        <span className="inline-flex items-center gap-1.5">
          {group.value === true ? (
            <Check className="size-3.5" aria-hidden />
          ) : (
            <Square className="size-3.5" aria-hidden />
          )}
          {group.value === true
            ? t("pages:database.group.checked")
            : t("pages:database.group.unchecked")}
        </span>
      );
    case "date":
    case "createdTime": {
      const bucket = view.groupBy?.dateBucket ?? "month";
      const date = parseDay(group.key);
      if (bucket === "year") return <span>{date.getFullYear()}</span>;
      if (bucket === "month") {
        return (
          <span>
            {new Intl.DateTimeFormat(locale, {
              month: "long",
              year: "numeric",
            }).format(date)}
          </span>
        );
      }
      if (bucket === "week") {
        return (
          <span>
            {t("pages:database.group.weekOf", {
              date: formatDay(group.key, locale),
            })}
          </span>
        );
      }
      return <span>{formatDay(group.key, locale)}</span>;
    }
    case "number":
      return (
        <span className="tabular-nums">
          {typeof group.value === "number"
            ? formatDatabaseNumber(group.value, property, locale)
            : group.label}
        </span>
      );
    case "progress":
      return <span className="tabular-nums">{group.label}%</span>;
    default:
      return <span>{group.label}</span>;
  }
}
