import { useQueryClient } from "@tanstack/react-query";
import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import {
  type ComplianceReport,
  type Declaration,
  deleteDeclaration,
  downloadComplianceReport,
  saveDeclaration,
} from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import {
  engineeringKeys,
  useComplianceReport,
  useItemDeclarations,
  useSubstances,
} from "@/hooks/queries/configurator/use-configurator";
import { useItemSuppliers } from "@/hooks/queries/purchasing/use-suppliers";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

type Regulation = Declaration["regulation"];
type Status = Declaration["status"];
type Source =
  ComplianceReport["regulations"][number]["nodes"][number]["source"];
export const REGULATIONS: readonly Regulation[] = [
  "rohs",
  "reach",
  "conflict_minerals",
];
/** All of it: the API refuses more. */
const MAX_PPM = 1_000_000;
const STATUSES: readonly Status[] = [
  "compliant",
  "exempt",
  "not_compliant",
  "unknown",
];
export const STATUS_VARIANT = {
  compliant: "success",
  exempt: "info",
  not_compliant: "error",
  unknown: "warning",
} as const;

export function useComplianceLabels() {
  const { t } = useTranslation();
  return {
    regulation: (regulation: Regulation) =>
      ({
        rohs: t("configurator:compliance.regulations.rohs"),
        reach: t("configurator:compliance.regulations.reach"),
        conflict_minerals: t(
          "configurator:compliance.regulations.conflict_minerals",
        ),
      })[regulation],
    status: (status: Status) =>
      ({
        compliant: t("configurator:compliance.statuses.compliant"),
        exempt: t("configurator:compliance.statuses.exempt"),
        not_compliant: t("configurator:compliance.statuses.not_compliant"),
        unknown: t("configurator:compliance.statuses.unknown"),
      })[status],
    source: (source: Source) =>
      ({
        item: t("configurator:compliance.sources.item"),
        supplier_item: t("configurator:compliance.sources.supplier_item"),
        supplier: t("configurator:compliance.sources.supplier"),
        components: t("configurator:compliance.sources.components"),
        none: t("configurator:compliance.sources.none"),
      })[source],
  };
}

/**
 * Compliance of an item: its own declarations (and its suppliers' for this
 * item), and the roll-up through its BOM per regulation.
 */
export function ItemComplianceSection({
  workspaceId,
  itemId,
  canEdit,
}: {
  workspaceId: string;
  itemId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useComplianceLabels();
  const report = useComplianceReport(workspaceId, itemId);
  const declarations = useItemDeclarations(workspaceId, itemId);
  const write = useEngineeringWrite(workspaceId);
  const [regulation, setRegulation] = useState<Regulation>("rohs");
  const [editing, setEditing] = useState<Declaration | "new" | null>(null);
  const [removing, setRemoving] = useState<Declaration | null>(null);
  const [exporting, setExporting] = useState(false);
  const title = t("configurator:compliance.title");

  if (report.isPending || declarations.isPending) {
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <RowsSkeleton rows={3} />
      </RecordSection>
    );
  }
  if (report.isError || declarations.isError) {
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <LoadError
          onRetry={() => {
            void report.refetch();
            void declarations.refetch();
          }}
        />
      </RecordSection>
    );
  }
  const exportCsv = async () => {
    setExporting(true);
    try {
      const { blob, fileName } = await downloadComplianceReport(itemId);
      saveFile(blob, fileName);
    } catch (caught) {
      toast.error(errorText(caught, t("configurator:errors.generic")));
    } finally {
      setExporting(false);
    }
  };
  const shown = report.data.regulations.find(
    (entry) => entry.regulation === regulation,
  );

  return (
    <RecordSection
      id={`${id}-title`}
      title={title}
      actions={
        <>
          <Button
            size="xs"
            variant="outline"
            loading={exporting}
            onClick={() => void exportCsv()}
          >
            <Download aria-hidden />
            {t("configurator:compliance.export")}
          </Button>
          {canEdit && (
            <Button size="xs" onClick={() => setEditing("new")}>
              <Plus aria-hidden />
              {t("configurator:compliance.declare")}
            </Button>
          )}
        </>
      }
    >
      <div
        role="tablist"
        aria-label={title}
        className="grid gap-2 sm:grid-cols-3"
      >
        {report.data.regulations.map((entry) => (
          <button
            key={entry.regulation}
            type="button"
            role="tab"
            aria-selected={entry.regulation === regulation}
            onClick={() => setRegulation(entry.regulation)}
            className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-start text-sm aria-selected:border-primary aria-selected:ring-1 aria-selected:ring-primary"
          >
            <span className="font-medium">
              {labels.regulation(entry.regulation)}
            </span>
            <Badge variant={STATUS_VARIANT[entry.status]}>
              {labels.status(entry.status)}
            </Badge>
          </button>
        ))}
      </div>
      {shown && (
        <div className="overflow-x-auto rounded-md border border-border bg-card">
          <table className="w-full min-w-[26rem] text-sm">
            <thead className="text-muted-foreground text-xs">
              <tr className="border-border border-b">
                <th className="px-3 py-1.5 text-start font-medium">
                  {t("configurator:compliance.part")}
                </th>
                <th className="px-3 py-1.5 text-start font-medium">
                  {t("configurator:compliance.status")}
                </th>
                <th className="px-3 py-1.5 text-start font-medium">
                  {t("configurator:compliance.source")}
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.nodes.map((node) => (
                <tr
                  key={node.key}
                  className="border-border/60 border-b last:border-0"
                >
                  <td className="px-3 py-1.5">
                    <span
                      style={{ paddingInlineStart: `${node.level * 1}rem` }}
                      className="block truncate"
                    >
                      <span className="font-medium tabular-nums">
                        {node.number}
                      </span>{" "}
                      <span className="text-muted-foreground">{node.name}</span>
                    </span>
                    {node.substances.length > 0 && (
                      <span
                        style={{ paddingInlineStart: `${node.level * 1}rem` }}
                        className="block text-muted-foreground text-xs"
                      >
                        {node.substances.join(", ")}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5">
                    <Badge variant={STATUS_VARIANT[node.status]}>
                      {labels.status(node.status)}
                    </Badge>
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground text-xs">
                    {labels.source(node.source)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {report.data.truncated && (
        <p className="text-muted-foreground text-xs">
          {t("configurator:compliance.truncated")}
        </p>
      )}
      <h3 className="font-medium text-muted-foreground text-xs">
        {t("configurator:compliance.declarations")}
      </h3>
      {declarations.data.length === 0 ? (
        <SectionEmpty>
          {t("configurator:compliance.noDeclarations")}
        </SectionEmpty>
      ) : (
        <SectionList>
          {declarations.data.map((declaration) => (
            <li
              key={declaration.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1">
                <span className="font-medium">
                  {labels.regulation(declaration.regulation)}
                </span>
                <span className="text-muted-foreground">
                  {" · "}
                  {declaration.supplierName ??
                    t("configurator:compliance.ownDeclaration")}
                  {declaration.validUntil &&
                    ` · ${t("configurator:compliance.validUntil", { date: declaration.validUntil })}`}
                </span>
              </span>
              <Badge variant={STATUS_VARIANT[declaration.status]}>
                {labels.status(declaration.status)}
              </Badge>
              {canEdit && (
                <span className="flex items-center gap-0.5">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("configurator:actions.edit")}
                    onClick={() => setEditing(declaration)}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("configurator:actions.delete")}
                    onClick={() => setRemoving(declaration)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </SectionList>
      )}
      {editing && (
        <DeclarationDialog
          workspaceId={workspaceId}
          itemId={itemId}
          declaration={editing === "new" ? null : editing}
          existing={declarations.data}
          onOpenChange={(open) => !open && setEditing(null)}
        />
      )}
      <ConfirmDelete
        name={removing ? labels.regulation(removing.regulation) : ""}
        description={t("configurator:compliance.deleteDescription")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={write.isPending}
        onConfirm={() =>
          removing &&
          write.mutate(() => deleteDeclaration(workspaceId, removing.id), {
            onSuccess: () => setRemoving(null),
            onError: (caught) =>
              toast.error(errorText(caught, t("configurator:errors.generic"))),
          })
        }
      />
    </RecordSection>
  );
}

function DeclarationDialog({
  workspaceId,
  itemId,
  declaration,
  existing,
  onOpenChange,
}: {
  workspaceId: string;
  itemId: string;
  declaration: Declaration | null;
  /** The item's declarations: there is one per regulation and declarer. */
  existing: readonly Declaration[];
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const labels = useComplianceLabels();
  const queryClient = useQueryClient();
  const write = useEngineeringWrite(workspaceId);
  const apps = useWorkspaceApps(workspaceId);
  const { canReadSuppliers } = useWorkspacePermission();
  const withSuppliers = apps.isEnabled("purchasing") && canReadSuppliers();
  const suppliers = useItemSuppliers(workspaceId, itemId, withSuppliers);
  const substances = useSubstances(workspaceId);
  const [picked, setPicked] = useState<Regulation | null>(null);
  // A new one starts on the first regulation the item has not declared yet.
  const regulation =
    declaration?.regulation ??
    picked ??
    REGULATIONS.find(
      (value) =>
        !existing.some((row) => row.regulation === value && !row.supplierId),
    ) ??
    "rohs";
  const [supplierId, setSupplierId] = useState<string | null>(
    declaration?.supplierId ?? null,
  );
  const [status, setStatus] = useState<Status>(
    declaration?.status ?? "compliant",
  );
  const [exemption, setExemption] = useState(declaration?.exemption ?? "");
  const [validUntil, setValidUntil] = useState(declaration?.validUntil ?? "");
  const [documentUrl, setDocumentUrl] = useState(
    declaration?.documentUrl ?? "",
  );
  const [note, setNote] = useState(declaration?.note ?? "");
  // Substance id to its amount in ppm, as typed: a save replaces the list.
  const [chosen, setChosen] = useState<ReadonlyMap<string, string | null>>(
    new Map(declaration?.substances.map((row) => [row.substanceId, row.ppm])),
  );
  /** The amount as the API takes it: null for none, undefined when wrong. */
  const ppmOf = (typed: string | null) => {
    const value = typedDecimal(typed ?? "");
    if (!value) return null;
    return /^\d{1,7}(\.\d{1,3})?$/.test(value) && Number(value) <= MAX_PPM
      ? value
      : undefined;
  };
  const [error, setError] = useState<string | null>(null);
  const offered = (substances.data ?? []).filter(
    (substance) =>
      substance.regulation === regulation &&
      (!substance.archivedAt || chosen.has(substance.id)),
  );
  // Declaring the same thing again would replace the earlier declaration.
  const declared =
    !declaration &&
    !write.isPending &&
    existing.some(
      (row) =>
        row.regulation === regulation &&
        (row.supplierId ?? null) === supplierId,
    );
  const blocked = declared || !substances.data;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (blocked) return;
    const amounts = [...chosen].map(([substanceId, typed]) => ({
      substanceId,
      ppm: ppmOf(typed),
    }));
    if (amounts.some((entry) => entry.ppm === undefined)) {
      setError(
        t("configurator:compliance.ppmInvalid", {
          max: MAX_PPM.toLocaleString(i18n.language),
        }),
      );
      return;
    }
    setError(null);
    write.mutate(
      async () => {
        await saveDeclaration(workspaceId, {
          regulation,
          itemId,
          supplierId,
          status,
          exemption: status === "exempt" ? exemption.trim() || null : null,
          validUntil: validUntil || null,
          documentUrl: documentUrl.trim() || null,
          note: note.trim() || null,
          substances: amounts,
        });
        // A save replaces the substances: opened again on the old list, the
        // dialog would take the new amounts back.
        await queryClient.refetchQueries({
          queryKey: engineeringKeys.declarations(workspaceId, itemId),
        });
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: (caught) =>
          setError(errorText(caught, t("configurator:errors.generic"))),
      },
    );
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {declaration
                ? t("configurator:compliance.editTitle")
                : t("configurator:compliance.declareTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:compliance.declareDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-regulation`}>
                  {t("configurator:compliance.regulation")}
                </Label>
                <OptionSelect
                  id={`${id}-regulation`}
                  value={regulation}
                  disabled={Boolean(declaration)}
                  onChange={(value) => {
                    setPicked((value as Regulation) ?? "rohs");
                    // Each substance belongs to one regulation.
                    setChosen(new Map());
                  }}
                  options={REGULATIONS.map((value) => ({
                    value,
                    label: labels.regulation(value),
                  }))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-status`}>
                  {t("configurator:compliance.status")}
                </Label>
                <OptionSelect
                  id={`${id}-status`}
                  value={status}
                  onChange={(value) =>
                    setStatus((value as Status) ?? "compliant")
                  }
                  options={STATUSES.map((value) => ({
                    value,
                    label: labels.status(value),
                  }))}
                />
              </div>
              {withSuppliers && (
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <Label htmlFor={`${id}-supplier`}>
                    {t("configurator:compliance.supplier")}
                  </Label>
                  <OptionSelect
                    id={`${id}-supplier`}
                    value={supplierId}
                    disabled={Boolean(declaration)}
                    noneLabel={t("configurator:compliance.ownDeclaration")}
                    onChange={setSupplierId}
                    options={(suppliers.data?.items ?? []).map((row) => ({
                      value: row.supplier.id,
                      label: row.supplier.name,
                    }))}
                  />
                </div>
              )}
              {status === "exempt" && (
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <Label htmlFor={`${id}-exemption`}>
                    {t("configurator:compliance.exemption")}
                  </Label>
                  <Input
                    id={`${id}-exemption`}
                    value={exemption}
                    onChange={(event) => setExemption(event.target.value)}
                  />
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-valid`}>
                  {t("configurator:compliance.validUntilLabel")}
                </Label>
                <Input
                  id={`${id}-valid`}
                  type="date"
                  value={validUntil}
                  onChange={(event) => setValidUntil(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-document`}>
                  {t("configurator:compliance.documentUrl")}
                </Label>
                <Input
                  id={`${id}-document`}
                  type="url"
                  value={documentUrl}
                  onChange={(event) => setDocumentUrl(event.target.value)}
                />
              </div>
            </div>
            {declared && (
              <p role="alert" className="text-destructive text-sm">
                {t("configurator:compliance.alreadyDeclared")}
              </p>
            )}
            {substances.isPending ? (
              <RowsSkeleton rows={1} />
            ) : (
              !substances.data && (
                <LoadError onRetry={() => void substances.refetch()} />
              )
            )}
            {offered.length > 0 && (
              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1.5 font-medium text-sm">
                  {t("configurator:compliance.substances")}
                </legend>
                <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
                  {offered.map((substance) => (
                    <div
                      key={substance.id}
                      className="flex min-h-8 items-center justify-between gap-2"
                    >
                      <Label className="flex min-w-0 items-center gap-2 font-normal">
                        <Checkbox
                          checked={chosen.has(substance.id)}
                          onCheckedChange={(checked) => {
                            const next = new Map(chosen);
                            if (checked) next.set(substance.id, null);
                            else next.delete(substance.id);
                            setChosen(next);
                            setPicked(regulation);
                          }}
                        />
                        <span className="truncate">
                          {substance.name}
                          {substance.casNumber && (
                            <span className="text-muted-foreground">
                              {" "}
                              ({substance.casNumber})
                            </span>
                          )}
                        </span>
                      </Label>
                      {chosen.has(substance.id) && (
                        <span className="flex shrink-0 items-center gap-1.5 pe-1 text-muted-foreground text-xs">
                          <Input
                            size="sm"
                            inputMode="decimal"
                            className="w-24"
                            aria-label={t("configurator:compliance.ppmOf", {
                              name: substance.name,
                            })}
                            aria-invalid={
                              (error !== null &&
                                ppmOf(chosen.get(substance.id) ?? null) ===
                                  undefined) ||
                              undefined
                            }
                            value={chosen.get(substance.id) ?? ""}
                            onChange={(event) =>
                              setChosen(
                                new Map(chosen).set(
                                  substance.id,
                                  event.target.value,
                                ),
                              )
                            }
                          />
                          {t("configurator:compliance.ppm")}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-note`}>
                {t("configurator:compliance.note")}
              </Label>
              <Textarea
                id={`${id}-note`}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("configurator:actions.cancel")}
            </Button>
            <Button type="submit" loading={write.isPending} disabled={blocked}>
              {t("configurator:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
