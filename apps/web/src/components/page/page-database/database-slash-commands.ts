import type { TFunction } from "i18next";
import { CalendarDays, Columns3, Table2 } from "lucide-react";
import type { SlashCommand } from "@/components/editor/use-slash-menu";
import { insertDatabase } from "./page-database-extension";

/** The slash menu's Database group: a new database in one of its views. */
export function databaseSlashCommands(t: TFunction): SlashCommand[] {
  return [
    {
      id: "database-table",
      icon: Table2,
      label: t("pages:database.slash.table"),
      group: "database",
      search: "database table view grid spreadsheet records collection",
      run: (editor, range) => insertDatabase(editor, range, "table", t),
    },
    {
      id: "database-kanban",
      icon: Columns3,
      label: t("pages:database.slash.kanban"),
      group: "database",
      search: "database kanban board view columns cards status",
      run: (editor, range) => insertDatabase(editor, range, "kanban", t),
    },
    {
      id: "database-calendar",
      icon: CalendarDays,
      label: t("pages:database.slash.calendar"),
      group: "database",
      search: "database calendar view month dates schedule",
      run: (editor, range) => insertDatabase(editor, range, "calendar", t),
    },
  ];
}
