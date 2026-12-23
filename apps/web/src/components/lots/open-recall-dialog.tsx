import { useNavigate } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { LotSummary } from "@/fetchers/lots/lots";
import { useOpenRecall } from "@/hooks/mutations/lots/use-lot-mutations";
import { useLotSettings } from "@/hooks/queries/lot/use-lot-settings";
import { useLots, useRecallPreview } from "@/hooks/queries/lots/use-lots";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { useLotError } from "./lot-ui";
import { TraceStopped } from "./trace";

type SuspectLot = Pick<LotSummary, "id" | "number" | "item">;
const MAX_LOTS = 100;
const NO_TASK = "no-task";

/**
 * Opens a recall: which lots are suspect, what that reaches, and why. From a
 * lot's page it starts with that lot.
 */
export function OpenRecallDialog({
  workspaceId,
  lot,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  lot?: SuspectLot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const navigate = useNavigate();
  const explain = useLotError();
  const recall = useOpenRecall(workspaceId);
  const { keyFor, settle } = useSubmissionKey();
  const { canCreateTasks } = useWorkspacePermission();
  const [lots, setLots] = useState<SuspectLot[]>([]);
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [hold, setHold] = useState(true);
  const [project, setProject] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const projects = useGetProjects({ workspaceId: open ? workspaceId : "" });
  const usual = useLotSettings(open ? workspaceId : "").data?.recallProject;
  const lotIds = lots.map((entry) => entry.id);
  const preview = useRecallPreview(workspaceId, lotIds, open);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setLots(lot ? [lot] : []);
    setTitle(lot ? `${lot.item.name} ${lot.number}` : "");
    setReason("");
    setHold(true);
    setProject(null);
    setError(null);
  }, [open]);

  const submit = () => {
    const input = {
      lotIds,
      title: title.trim(),
      reason: reason.trim(),
      hold,
      // Left out: the project of the Lots settings, or no task without one.
      ...(project === NO_TASK || !canCreateTasks()
        ? { projectId: null }
        : project
          ? { projectId: project }
          : {}),
    };
    recall.mutate(
      { ...input, idempotencyKey: keyFor(JSON.stringify(input)) },
      {
        onSuccess: (opened) => {
          settle();
          toast.success(
            t("lots:recalls.toast.opened", { number: opened.number }),
          );
          onOpenChange(false);
          void navigate({
            to: "/dashboard/workspace/$workspaceId/lots/recalls/$recallId",
            params: { workspaceId, recallId: opened.id },
          });
        },
        onError: (caught) => {
          settle(caught);
          setError(explain(caught));
        },
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("lots:recalls.open.title")}
      description={t("lots:recalls.open.description")}
      submitLabel={t("lots:recalls.open.submit")}
      submitDisabled={
        lots.length === 0 || !title.trim() || reason.trim().length < 3
      }
      pending={recall.isPending}
      error={error}
      onSubmit={submit}
    >
      <SuspectLots
        workspaceId={workspaceId}
        lots={lots}
        onChange={setLots}
        open={open}
      />
      {lots.length > 0 &&
        (preview.isError ? (
          <p role="alert" className="text-destructive-foreground text-sm">
            {explain(preview.error)}
          </p>
        ) : !preview.data ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            <RecallReach
              totals={preview.data.totals}
              partners={preview.data.partners}
            />
            <TraceStopped stopped={preview.data.stopped} />
          </>
        ))}
      <FormField id={`${base}-title`} label={t("lots:recalls.fields.title")}>
        <Input
          id={`${base}-title`}
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
        />
      </FormField>
      <FormField id={`${base}-reason`} label={t("lots:recalls.fields.reason")}>
        <Textarea
          id={`${base}-reason`}
          value={reason}
          maxLength={1000}
          placeholder={t("lots:recalls.open.reasonPlaceholder")}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
      <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
        <Checkbox
          checked={hold}
          onCheckedChange={(checked) => setHold(checked === true)}
        />
        {t("lots:recalls.open.hold")}
      </label>
      {canCreateTasks() && (
        <FormField
          id={`${base}-project`}
          label={t("lots:recalls.open.project")}
        >
          <OptionSelect
            id={`${base}-project`}
            value={project}
            noneLabel={usual?.name ?? t("lots:recalls.open.noTask")}
            options={[
              ...(usual
                ? [{ value: NO_TASK, label: t("lots:recalls.open.noTask") }]
                : []),
              ...(projects.data ?? [])
                .filter((entry) => entry.id !== usual?.id)
                .map((entry) => ({ value: entry.id, label: entry.name })),
            ]}
            onChange={setProject}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

/** The suspect lots, and a search to add more. */
function SuspectLots({
  workspaceId,
  lots,
  onChange,
  open,
}: {
  workspaceId: string;
  lots: SuspectLot[];
  onChange: (lots: SuspectLot[]) => void;
  open: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const found = useLots(workspaceId, { q }, open && q.length > 0);
  const chosen = new Set(lots.map((lot) => lot.id));
  const options = (found.data?.pages[0]?.lots ?? [])
    .filter((lot) => !chosen.has(lot.id))
    .slice(0, 8);
  return (
    <FormField id={id} label={t("lots:recalls.open.lots")}>
      {lots.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 pb-1">
          {lots.map((lot) => (
            <li
              key={lot.id}
              className="inline-flex min-h-8 max-w-full items-center gap-1 rounded-md border border-border bg-card ps-2.5 text-sm"
            >
              <span className="min-w-0 truncate">
                {lot.number}{" "}
                <span className="text-muted-foreground">{lot.item.name}</span>
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t("lots:recalls.open.removeLot", {
                  number: lot.number,
                })}
                onClick={() =>
                  onChange(lots.filter((entry) => entry.id !== lot.id))
                }
              >
                <X aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        type="search"
        value={text}
        autoComplete="off"
        disabled={lots.length >= MAX_LOTS}
        placeholder={t("lots:recalls.open.findLot")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // Enter adds the best match; it never sends the form from here.
          if (event.key !== "Enter") return;
          event.preventDefault();
          const [first] = options;
          if (!first || q !== text.trim()) return;
          onChange([...lots, first]);
          setText("");
        }}
      />
      {q && found.data && (
        <ul className="divide-y divide-border/60 rounded-md border border-border">
          {options.map((lot) => (
            <li key={lot.id}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  onChange([...lots, lot]);
                  setText("");
                }}
              >
                <Plus
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 break-words">
                  {lot.number}{" "}
                  <span className="text-muted-foreground">{lot.item.name}</span>
                </span>
              </button>
            </li>
          ))}
          {options.length === 0 && (
            <li className="px-3 py-2.5 text-muted-foreground text-sm">
              {t("lots:recalls.open.noLotFound")}
            </li>
          )}
        </ul>
      )}
    </FormField>
  );
}

type Reach = {
  totals: {
    lots: number;
    inStock: number | null;
    unavailable: number;
    shipped: number | null;
  };
  partners: readonly { name: string; lots: number }[] | null;
};

/** How far a recall goes, in one or two sentences. */
export function RecallReach({ totals, partners }: Reach) {
  const { t, i18n } = useTranslation();
  const facts = [
    t("lots:recalls.reach.lots", { count: totals.lots }),
    totals.inStock !== null &&
      t("lots:recalls.reach.inStock", { count: totals.inStock }),
    totals.shipped !== null &&
      t("lots:recalls.reach.shipped", { count: totals.shipped }),
  ].filter((fact) => fact !== false);
  const names = (partners ?? []).slice(0, 5).map((partner) => partner.name);
  const more = (partners?.length ?? 0) - names.length;
  return (
    <div className="rounded-md border border-border px-3 py-2.5 text-sm">
      <p>{facts.join(" · ")}</p>
      {names.length > 0 && (
        <p className="break-words text-muted-foreground">
          {t("lots:recalls.reach.receivedBy", {
            names: new Intl.ListFormat(i18n.language).format(
              more > 0
                ? [...names, t("lots:recalls.reach.others", { count: more })]
                : names,
            ),
          })}
        </p>
      )}
    </div>
  );
}
