import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Switch } from "@/components/ui/switch";
import type {
  RecordFile,
  RecordFileRole,
  UpdateRecordFileInput,
} from "@/fetchers/record-file/record-files";
import useWorkspaceRoles from "@/hooks/queries/workspace/use-workspace-roles";
import { RECORD_FILE_ROLES, useRecordFileLabels } from "./record-file-labels";

// A file's details: what it is (drawing, model…), the revision printed on
// it, released, and which roles may open or change it. A released file only
// takes "unreleased"; the API refuses anything else until then.

const BUILT_IN_ROLES = ["admin", "member", "viewer"] as const;

type Draft = {
  role: RecordFileRole;
  revisionLabel: string;
  released: boolean;
  readRoles: string[];
  writeRoles: string[];
};

function draftOf(file: RecordFile): Draft {
  return {
    role: file.role,
    revisionLabel: file.revisionLabel ?? "",
    released: file.released,
    readRoles: [...file.readRoles],
    writeRoles: [...file.writeRoles],
  };
}

/** Only what changed, so a released file's unrelease sends nothing else. */
export function recordFilePatch(
  file: RecordFile,
  draft: Draft,
): UpdateRecordFileInput {
  const patch: UpdateRecordFileInput = {};
  if (draft.role !== file.role) patch.role = draft.role;
  const label = draft.revisionLabel.trim();
  if (label !== (file.revisionLabel ?? "")) patch.revisionLabel = label || null;
  if (draft.released !== file.released) patch.released = draft.released;
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((value) => b.includes(value));
  if (!same(draft.readRoles, file.readRoles)) patch.readRoles = draft.readRoles;
  if (!same(draft.writeRoles, file.writeRoles)) {
    patch.writeRoles = draft.writeRoles;
  }
  return patch;
}

function RoleChecks({
  legend,
  hint,
  roles,
  value,
  disabled,
  onChange,
}: {
  legend: string;
  hint: string;
  roles: readonly { value: string; label: string }[];
  value: string[];
  disabled?: boolean;
  onChange: (value: string[]) => void;
}) {
  const id = useId();
  return (
    <fieldset className="space-y-2" aria-describedby={`${id}-hint`}>
      <legend className="font-medium text-sm">{legend}</legend>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {hint}
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {roles.map((role) => {
          const checkId = `${id}-${role.value}`;
          return (
            <span key={role.value} className="flex items-center gap-2">
              <Checkbox
                id={checkId}
                checked={value.includes(role.value)}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...value, role.value]
                      : value.filter((entry) => entry !== role.value),
                  )
                }
              />
              <Label htmlFor={checkId} className="font-normal">
                {role.label}
              </Label>
            </span>
          );
        })}
      </div>
    </fieldset>
  );
}

export function RecordFileDetailsDialog({
  workspaceId,
  file,
  open,
  onOpenChange,
  onSave,
  pending,
}: {
  workspaceId: string;
  file: RecordFile | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (patch: UpdateRecordFileInput) => void;
  pending?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useRecordFileLabels();
  const ids = { role: useId(), revision: useId(), released: useId() };
  const { data: workspaceRoles = [] } = useWorkspaceRoles(workspaceId);
  const [draft, setDraft] = useState<Draft | null>(file ? draftOf(file) : null);

  useEffect(() => {
    if (open && file) setDraft(draftOf(file));
  }, [open, file]);

  const roles = useMemo(() => {
    const names = new Set<string>(BUILT_IN_ROLES);
    for (const row of workspaceRoles) {
      if (row.role && row.role !== "owner") names.add(row.role);
    }
    for (const name of [
      ...(file?.readRoles ?? []),
      ...(file?.writeRoles ?? []),
    ]) {
      names.add(name);
    }
    return [...names].map((name) => ({
      value: name,
      label: (BUILT_IN_ROLES as readonly string[]).includes(name)
        ? t(`team:roles.${name as (typeof BUILT_IN_ROLES)[number]}`)
        : name,
    }));
  }, [workspaceRoles, file, t]);

  if (!file || !draft) return null;
  // Released and staying released: nothing but "unrelease" may change.
  const locked = file.released && draft.released;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  const patch = recordFilePatch(file, draft);
  const changed = Object.keys(patch).length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (changed) onSave(patch);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("recordFiles:details.title")}</DialogTitle>
            <DialogDescription className="break-all">
              {file.fileName}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.role}>
                  {t("recordFiles:details.role")}
                </Label>
                <OptionSelect
                  id={ids.role}
                  value={draft.role}
                  disabled={locked}
                  onChange={(value) =>
                    set("role", (value ?? "other") as RecordFileRole)
                  }
                  options={RECORD_FILE_ROLES.map((role) => ({
                    value: role,
                    label: labels.role(role),
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.revision}>
                  {t("recordFiles:details.revisionLabel")}
                </Label>
                <Input
                  id={ids.revision}
                  value={draft.revisionLabel}
                  maxLength={40}
                  disabled={locked}
                  placeholder={t("recordFiles:details.revisionPlaceholder")}
                  onChange={(event) => set("revisionLabel", event.target.value)}
                />
              </div>
            </div>
            <div className="flex items-start justify-between gap-4 rounded-md border border-border px-3 py-2.5">
              <Label htmlFor={ids.released} className="flex-col items-start">
                <span>{t("recordFiles:details.released")}</span>
                <span className="font-normal text-muted-foreground text-xs">
                  {t("recordFiles:details.releasedHint")}
                </span>
              </Label>
              <Switch
                id={ids.released}
                checked={draft.released}
                onCheckedChange={(checked) => set("released", Boolean(checked))}
              />
            </div>
            <RoleChecks
              legend={t("recordFiles:details.readRoles")}
              hint={t("recordFiles:details.readRolesHint")}
              roles={roles}
              value={draft.readRoles}
              disabled={locked}
              onChange={(value) => set("readRoles", value)}
            />
            <RoleChecks
              legend={t("recordFiles:details.writeRoles")}
              hint={t("recordFiles:details.writeRolesHint")}
              roles={roles}
              value={draft.writeRoles}
              disabled={locked}
              onChange={(value) => set("writeRoles", value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!changed}>
              {t("records:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
