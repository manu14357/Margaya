import { useTranslation } from "react-i18next";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

const named = (fields: Record<string, string>) => (field: string) =>
  Object.hasOwn(fields, field) ? (fields[field] ?? null) : null;

/** A profile's changed fields, by the names its page uses. */
export function usePersonHistory() {
  const { t } = useTranslation();
  return {
    describeField: named({
      title: t("people:people.fields.title"),
      phone: t("people:people.fields.phone"),
      department: t("people:people.fields.department"),
      manager: t("people:people.fields.manager"),
      site: t("people:people.fields.site"),
      shift: t("people:people.fields.shift"),
      workCenter: t("people:people.fields.workCenter"),
    }),
  };
}

/** How the shared history tells a skill's own steps. */
export function useSkillHistory() {
  const { t } = useTranslation();
  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const name = text(changes.person);
    const what = text(changes.workCenter) || text(changes.item);
    switch (action) {
      case "holder_added":
        return t("people:skills.history.added", { name });
      case "holder_changed":
        return t("people:skills.history.changed", { name });
      case "holder_removed":
        return t("people:skills.history.removed", { name });
      case "requirement_set":
        return t("people:skills.history.needSet", { what });
      case "requirement_removed":
        return t("people:skills.history.needRemoved", { what });
      default:
        return null;
    }
  };
  return {
    describeAction,
    describeField: named({
      name: t("people:skills.name"),
      description: t("people:skills.description"),
      process: t("people:skills.process"),
      validDays: t("people:skills.validDays"),
      active: t("people:skills.inUse"),
    }),
    describeValue: (field: string, value: string) =>
      field === "active"
        ? value === "true"
          ? t("people:people.yes")
          : t("people:people.no")
        : null,
  };
}

/** A supervisor's pass, in the history of the order it is for. */
export function useSkillPassHistory() {
  const { t } = useTranslation();
  return (action: string, changes: Record<string, unknown>) => {
    const values = {
      name: text(changes.person),
      operation: text(changes.operation),
    };
    return action === "skill_pass_granted"
      ? t("people:skills.pass.historyGranted", values)
      : action === "skill_pass_removed"
        ? t("people:skills.pass.historyRemoved", values)
        : null;
  };
}
