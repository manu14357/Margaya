import {
  DATABASE_LIMITS,
  type DatabaseProperty,
  type DatabaseRow,
  isEmptyCell,
  rowValue,
} from "@margaya/editor-schema";
import { FileText, Pencil, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { deleteRows, setCell } from "@/lib/page-database/ops";
import { CellDisplay, CellEditor, editsInline } from "./database-cells";
import { useDatabase } from "./database-context";
import { PROPERTY_ICONS, propertyTypeLabel } from "./database-labels";
import { useUndoableUpdate } from "./use-undoable-update";

/** One property of a row with its value, edited in place. */
export function DatabaseRowField({
  property,
  row,
}: {
  property: DatabaseProperty;
  row: DatabaseRow;
}) {
  const { t } = useTranslation();
  const { editable } = useDatabase();
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // A closing picker hands focus back to whatever had it before the dialog
  // opened (a button in the table behind it). Bring it back to this field
  // unless the person already moved on to another control in the dialog.
  const finishEditing = () => {
    setEditing(false);
    window.setTimeout(() => {
      const dialog = ref.current?.closest<HTMLElement>('[role="dialog"]');
      const active = document.activeElement;
      if (
        dialog &&
        active instanceof HTMLElement &&
        active !== dialog &&
        dialog.contains(active)
      ) {
        return;
      }
      buttonRef.current?.focus();
    }, 0);
  };
  const Icon = PROPERTY_ICONS[property.type];
  const canEdit =
    editable && property.type !== "createdTime" && property.type !== "checkbox";
  const name = property.name || propertyTypeLabel(t, property.type);
  return (
    <div className="margaya-db-field">
      <span className="margaya-db-field-label">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{name}</span>
      </span>
      <div ref={ref} className="margaya-db-field-value">
        {editing && editsInline(property) ? (
          <CellEditor
            property={property}
            row={row}
            anchor={ref}
            onDone={finishEditing}
          />
        ) : canEdit ? (
          <button
            ref={buttonRef}
            type="button"
            className="margaya-db-field-button"
            aria-label={t("pages:database.cell.editNamed", { name })}
            onClick={() => setEditing(true)}
          >
            {isEmptyCell(rowValue(row, property)) ? (
              <span className="margaya-db-field-empty">
                {t("pages:database.cell.empty")}
              </span>
            ) : (
              <CellDisplay property={property} row={row} />
            )}
          </button>
        ) : (
          <CellDisplay property={property} row={row} />
        )}
        {editing && !editsInline(property) && (
          <CellEditor
            property={property}
            row={row}
            anchor={ref}
            onDone={finishEditing}
          />
        )}
      </div>
    </div>
  );
}

/** Every property of one row, editable in place. */
export function DatabaseRowDialog({
  rowId,
  onClose,
}: {
  rowId: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data, update, editable, openRowPage, canOpenRowPage } = useDatabase();
  const undoable = useUndoableUpdate();
  const row = data.rows.find((r) => r.id === rowId) ?? null;
  const [title, ...rest] = data.properties;
  const titleValue = row && title ? rowValue(row, title) : null;
  const [draft, setDraft] = useState<string | null>(null);

  const saveTitle = () => {
    if (!row || !title || draft === null) return;
    const next = draft.trim();
    if (next !== (titleValue ?? "")) {
      update((current) => setCell(current, row.id, title.id, next || null));
    }
    setDraft(null);
  };

  return (
    <Dialog
      open={Boolean(row)}
      onOpenChange={(open) => {
        if (!open) {
          saveTitle();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="sr-only">
            {typeof titleValue === "string" && titleValue
              ? titleValue
              : t("pages:database.row.untitled")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t("pages:database.row.dialogDescription")}
          </DialogDescription>
          {editable && title ? (
            // A labelled text box, so the name reads as something to type
            // in (a bare heading-styled field looked like fixed text).
            <label className="margaya-db-row-name">
              <span className="margaya-db-row-name-label">
                <Pencil className="size-3" aria-hidden />
                {title.name || t("pages:database.types.title")}
              </span>
              <input
                className="margaya-db-row-title is-editable"
                value={
                  draft ?? (typeof titleValue === "string" ? titleValue : "")
                }
                placeholder={t("pages:database.row.namePlaceholder")}
                maxLength={DATABASE_LIMITS.text}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={saveTitle}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    saveTitle();
                  }
                }}
              />
            </label>
          ) : (
            <p className="margaya-db-row-title">
              {typeof titleValue === "string" && titleValue
                ? titleValue
                : t("pages:database.row.untitled")}
            </p>
          )}
        </DialogHeader>
        {row && (
          <div className="flex flex-col gap-1 px-6 pb-2">
            {rest.map((property) => (
              <DatabaseRowField
                key={property.id}
                property={property}
                row={row}
              />
            ))}
          </div>
        )}
        {row && (
          <DialogFooter>
            {editable && (
              <Button
                variant="ghost"
                className="me-auto text-destructive-foreground"
                onClick={() => {
                  undoable(
                    (current) => deleteRows(current, [row.id]),
                    t("pages:database.row.deleted"),
                  );
                  onClose();
                }}
              >
                <Trash2 aria-hidden />
                {t("pages:database.row.delete")}
              </Button>
            )}
            {canOpenRowPage(row) && (
              <Button
                variant="outline"
                onClick={() => {
                  saveTitle();
                  onClose();
                  openRowPage(row);
                }}
              >
                <FileText aria-hidden />
                {t("pages:database.row.openPage")}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
