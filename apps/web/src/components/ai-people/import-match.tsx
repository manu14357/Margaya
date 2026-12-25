import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  type ImportKind,
  type ImportMatch as Match,
  matchImport,
} from "@/fetchers/ai/people";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { aiErrorKey } from "@/lib/ai/format";
import {
  IMPORT_APPS,
  type ImportMapping,
  mappingOf,
  readImportFile,
  rewriteCsv,
  setTarget,
  sourceColumns,
} from "@/lib/ai/import-match";
import type { CsvTable } from "@/lib/task-import/csv-parse";

type Props = {
  kind: ImportKind;
  /** The chosen file; nothing shows without one. */
  csv: string;
  /** Takes the file in the import's own words, or the original again. */
  onApply: (csv: string) => void;
};

/** Whether AI may help with this file here. */
function useImportHelp(kind: ImportKind) {
  const { data: workspace } = useActiveWorkspace();
  const { available, data } = useAiAvailability();
  const { isEnabled } = useWorkspaceApps(workspace?.id);
  const apps = IMPORT_APPS[kind];
  const off = data?.disabledApps ?? [];
  return {
    workspaceId: workspace?.id ?? "",
    available:
      available &&
      (apps.length === 0 ||
        apps.some((app) => isEnabled(app) && !off.includes(app))),
  };
}

/**
 * Helps with a file whose columns have other names: suggests which column is
 * which, the person corrects it, and the file goes on to the import's own
 * check in the names it knows. Nothing is imported from here.
 */
export function ImportMatch(props: Props) {
  return props.csv.trim() ? <Offer {...props} /> : null;
}

function Offer(props: Props) {
  const { workspaceId, available } = useImportHelp(props.kind);
  return available ? <Matcher {...props} workspaceId={workspaceId} /> : null;
}

type Work = { csv: string; table: CsvTable; match: Match };

function Matcher({
  kind,
  csv,
  onApply,
  workspaceId,
}: Props & { workspaceId: string }) {
  const { t } = useTranslation();
  const [work, setWork] = useState<Work | null>(null);
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const match = useMutation({
    networkMode: "always",
    mutationFn: matchImport,
  });
  // Another file, or text typed after the match: what was found is stale.
  const open = work && mapping && work.csv === csv ? { work, mapping } : null;
  const undoable = applied?.to === csv ? applied : null;

  const run = async () => {
    setError(null);
    const table = readImportFile(csv);
    if (!table) {
      setError(t("ai:people.import.unreadable"));
      return;
    }
    try {
      const found = await match.mutateAsync({
        workspaceId,
        kind,
        columns: sourceColumns(table),
      });
      setWork({ csv, table, match: found });
      setMapping(mappingOf(found));
    } catch (caught) {
      setError(t(aiErrorKey(caught)));
    }
  };

  if (undoable) {
    return (
      <p
        role="status"
        className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs"
      >
        {t("ai:people.import.applied")}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => {
            setApplied(null);
            onApply(undoable.from);
          }}
        >
          {t("ai:people.import.undo")}
        </Button>
      </p>
    );
  }
  if (!open) {
    return (
      <div className="space-y-1">
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="w-fit text-muted-foreground"
          loading={match.isPending}
          onClick={() => void run()}
        >
          <Sparkles aria-hidden className="size-3" />
          {t("ai:people.import.match")}
        </Button>
        {error && (
          <p role="alert" className="text-destructive-foreground text-xs">
            {error}
          </p>
        )}
      </div>
    );
  }
  return (
    <Review
      match={open.work.match}
      mapping={open.mapping}
      onChange={setMapping}
      onClose={() => setWork(null)}
      onUse={() => {
        const next = rewriteCsv(open.work.table, open.mapping);
        setApplied({ from: csv, to: next });
        setWork(null);
        onApply(next);
      }}
    />
  );
}

function Review({
  match,
  mapping,
  onChange,
  onClose,
  onUse,
}: {
  match: Match;
  mapping: ImportMapping;
  onChange: (mapping: ImportMapping) => void;
  onClose: () => void;
  onUse: () => void;
}) {
  const { t } = useTranslation();
  const labels = new Map(match.targets.map((one) => [one.key, one.label]));
  const label = (key: string) => labels.get(key) ?? key;
  const missing = match.targets.filter(
    (one) => one.required && !mapping.columns.includes(one.key),
  );
  // Only words the import does not know yet, in columns still chosen.
  const words = match.values.filter(
    (one) => one.how !== "same" && mapping.columns.includes(one.target),
  );
  const row =
    "grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2";
  return (
    <section
      aria-label={t("ai:people.import.match")}
      className="space-y-3 rounded-md border bg-muted/30 px-3 py-2.5 text-sm"
    >
      <p className="text-muted-foreground text-xs">
        {t("ai:people.import.hint")}
      </p>
      <div className="max-h-72 space-y-3 overflow-y-auto">
        <ul className="space-y-1.5">
          {match.columns.map((column) => {
            const target = mapping.columns[column.index] ?? null;
            const name =
              column.header ||
              t("ai:people.import.unnamed", { number: column.index + 1 });
            return (
              <li key={column.index} className={row}>
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate" title={name}>
                    {name}
                  </span>
                  {target && target === column.target && !column.sure && (
                    <Badge variant="warning">{t("ai:people.check")}</Badge>
                  )}
                </span>
                <OptionSelect
                  size="sm"
                  className="w-full"
                  label={t("ai:people.import.columnOf", { name })}
                  value={target}
                  noneLabel={t("ai:people.import.leaveOut")}
                  onChange={(next) =>
                    onChange(setTarget(mapping, column.index, next))
                  }
                  options={match.targets.map((one) => ({
                    value: one.key,
                    label: one.label,
                  }))}
                />
              </li>
            );
          })}
        </ul>
        {words.length > 0 && (
          <div className="space-y-1.5">
            <p className="font-medium text-xs">{t("ai:people.import.words")}</p>
            <ul className="space-y-1.5">
              {words.map((word) => {
                const chosen = mapping.values[word.target]?.[word.from] ?? null;
                const options =
                  match.targets.find((one) => one.key === word.target)
                    ?.options ?? [];
                return (
                  <li key={`${word.target} ${word.from}`} className={row}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate" title={word.from}>
                        {word.from}
                      </span>
                      {chosen && chosen === word.to && !word.sure && (
                        <Badge variant="warning">{t("ai:people.check")}</Badge>
                      )}
                    </span>
                    <OptionSelect
                      size="sm"
                      className="w-full"
                      label={t("ai:people.import.wordOf", {
                        word: word.from,
                        column: label(word.target),
                      })}
                      value={chosen}
                      noneLabel={t("ai:people.import.asIs")}
                      onChange={(next) => {
                        const { [word.from]: _, ...rest } =
                          mapping.values[word.target] ?? {};
                        onChange({
                          ...mapping,
                          values: {
                            ...mapping.values,
                            [word.target]: next
                              ? { ...rest, [word.from]: next }
                              : rest,
                          },
                        });
                      }}
                      options={options.map((option) => ({
                        value: option,
                        label: option,
                      }))}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      {missing.length > 0 && (
        <p className="text-warning-foreground text-xs">
          {t("ai:people.import.missing", {
            columns: missing.map((one) => one.label).join(", "),
          })}
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        <Button
          type="button"
          size="xs"
          disabled={mapping.columns.every((one) => !one)}
          onClick={onUse}
        >
          {t("ai:people.import.use")}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>
          {t("ai:commercial.close")}
        </Button>
      </div>
    </section>
  );
}
