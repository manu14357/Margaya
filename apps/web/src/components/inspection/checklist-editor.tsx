import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import ProjectMemberPicker from "@/components/project/project-member-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  CreateChecklistInput,
  InspectionChecklist,
  InspectionItemKind,
} from "@/fetchers/inspection/inspection";
import {
  useCreateChecklist,
  useUpdateChecklist,
} from "@/hooks/mutations/inspection/use-inspection-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { toast } from "@/lib/toast";
import { inspectionError } from "./inspection-badges";

type FollowUpMode = InspectionChecklist["followUpMode"];

type DraftItem = {
  key: string;
  id?: string;
  kind: InspectionItemKind;
  label: string;
  help: string;
  required: boolean;
  photoOnFail: boolean;
  critical: boolean;
  weight: string;
  /** How a number's accepted values are given. */
  limits: LimitStyle;
  min: string;
  max: string;
  nominal: string;
  tolPlus: string;
  tolMinus: string;
  unit: string;
};

/** Lowest and highest, or a nominal with a plus and a minus tolerance. */
type LimitStyle = "range" | "tolerance";

type DraftSection = {
  key: string;
  id?: string;
  title: string;
  items: DraftItem[];
};

type Draft = {
  name: string;
  description: string;
  passScore: string;
  followUpMode: FollowUpMode;
  followUpProjectId: string | null;
  followUpAssigneeId: string | null;
  followUpDueDays: string;
  sections: DraftSection[];
};

const KINDS: InspectionItemKind[] = ["pass_fail", "number", "text", "photo"];
const MODES: FollowUpMode[] = ["off", "manual", "auto"];
const THIS_PROJECT = "__this__";

let counter = 0;
const newKey = () => {
  counter += 1;
  return `draft-${counter}`;
};

const numberText = (value: number | null | undefined) =>
  value === null || value === undefined ? "" : String(value);

function newItem(): DraftItem {
  return {
    key: newKey(),
    kind: "pass_fail",
    label: "",
    help: "",
    required: true,
    photoOnFail: false,
    critical: false,
    weight: "1",
    limits: "range",
    min: "",
    max: "",
    nominal: "",
    tolPlus: "",
    tolMinus: "",
    unit: "",
  };
}

function newSection(): DraftSection {
  return { key: newKey(), title: "", items: [newItem()] };
}

export function toDraft(checklist: InspectionChecklist | null): Draft {
  if (!checklist) {
    return {
      name: "",
      description: "",
      passScore: "100",
      followUpMode: "manual",
      followUpProjectId: null,
      followUpAssigneeId: null,
      followUpDueDays: "",
      sections: [newSection()],
    };
  }
  return {
    name: checklist.name,
    description: checklist.description ?? "",
    passScore: String(checklist.passScore),
    followUpMode: checklist.followUpMode,
    followUpProjectId: checklist.followUpProjectId,
    followUpAssigneeId: checklist.followUpAssigneeId,
    followUpDueDays: numberText(checklist.followUpDueDays),
    sections: checklist.sections.map((section) => ({
      key: newKey(),
      id: section.id,
      title: section.title,
      items: section.items.map((item) => ({
        key: newKey(),
        id: item.id,
        kind: item.kind,
        label: item.label,
        help: item.help ?? "",
        required: item.required,
        photoOnFail: item.photoOnFail,
        critical: item.critical,
        weight: String(item.weight),
        limits:
          item.nominal === null || item.nominal === undefined
            ? ("range" as const)
            : ("tolerance" as const),
        min: numberText(item.min),
        max: numberText(item.max),
        nominal: numberText(item.nominal),
        tolPlus: numberText(item.tolPlus),
        tolMinus: numberText(item.tolMinus),
        unit: item.unit ?? "",
      })),
    })),
  };
}

const parseNumber = (text: string) => {
  if (text.trim() === "") return null;
  const value = Number(text.replace(",", "."));
  return Number.isFinite(value) ? value : null;
};

/**
 * A number item's limits for the API, which takes either a nominal with
 * tolerances or a lowest and highest value, never both.
 */
function limitsOf(item: DraftItem) {
  if (item.kind !== "number") return { min: null, max: null };
  if (item.limits === "tolerance" && parseNumber(item.nominal) !== null) {
    return {
      min: null,
      max: null,
      nominal: parseNumber(item.nominal),
      tolPlus: parseNumber(item.tolPlus),
      tolMinus: parseNumber(item.tolMinus),
    };
  }
  return item.limits === "tolerance"
    ? { min: null, max: null }
    : { min: parseNumber(item.min), max: parseNumber(item.max) };
}

/** The first problem with a number item's tolerance, as an i18n key. */
function toleranceError(item: DraftItem): string | null {
  const plus = parseNumber(item.tolPlus);
  const minus = parseNumber(item.tolMinus);
  const empty =
    !item.nominal.trim() && !item.tolPlus.trim() && !item.tolMinus.trim();
  if (empty) return null;
  if (parseNumber(item.nominal) === null || (plus === null && minus === null)) {
    return "inspections:builder.errorTolerance";
  }
  return (plus ?? 0) < 0 || (minus ?? 0) < 0
    ? "inspections:builder.errorToleranceSign"
    : null;
}

/** The request body, or the i18n key of the first problem. */
export function toInput(
  draft: Draft,
): { ok: true; input: CreateChecklistInput } | { ok: false; error: string } {
  if (!draft.name.trim()) {
    return { ok: false, error: "inspections:builder.errorName" };
  }
  const items = draft.sections.flatMap((section) => section.items);
  if (items.length === 0) {
    return { ok: false, error: "inspections:builder.errorNoItems" };
  }
  if (items.some((item) => !item.label.trim())) {
    return { ok: false, error: "inspections:builder.errorLabel" };
  }
  for (const item of items) {
    if (item.kind !== "number") continue;
    if (item.limits === "tolerance") {
      const error = toleranceError(item);
      if (error) return { ok: false, error };
      continue;
    }
    const min = parseNumber(item.min);
    const max = parseNumber(item.max);
    if (min !== null && max !== null && min > max) {
      return { ok: false, error: "inspections:builder.errorLimits" };
    }
  }
  const graded = (kind: InspectionItemKind) =>
    kind === "pass_fail" || kind === "number";
  return {
    ok: true,
    input: {
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      passScore: Math.min(
        100,
        Math.max(0, Math.round(parseNumber(draft.passScore) ?? 100)),
      ),
      followUpMode: draft.followUpMode,
      followUpProjectId: draft.followUpProjectId,
      followUpAssigneeId: draft.followUpAssigneeId,
      followUpDueDays:
        parseNumber(draft.followUpDueDays) === null
          ? null
          : Math.min(
              365,
              Math.max(0, Math.round(parseNumber(draft.followUpDueDays) ?? 0)),
            ),
      sections: draft.sections
        .filter((section) => section.items.length > 0)
        .map((section) => ({
          ...(section.id ? { id: section.id } : {}),
          title: section.title.trim(),
          items: section.items.map((item) => ({
            ...(item.id ? { id: item.id } : {}),
            kind: item.kind,
            label: item.label.trim(),
            help: item.help.trim() || null,
            required: item.required,
            photoOnFail: graded(item.kind) ? item.photoOnFail : false,
            critical: graded(item.kind) ? item.critical : false,
            weight: graded(item.kind)
              ? Math.min(
                  100,
                  Math.max(0, Math.round(parseNumber(item.weight) ?? 1)),
                )
              : undefined,
            ...limitsOf(item),
            unit: item.kind === "number" ? item.unit.trim() || null : null,
          })),
        })),
    },
  };
}

function move<T>(list: T[], index: number, delta: number) {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  const [entry] = next.splice(index, 1);
  if (entry !== undefined) next.splice(target, 0, entry);
  return next;
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-9 items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
    </div>
  );
}

/** A small labelled number or text field of an item's limits. */
function LimitField({
  label,
  value,
  onChange,
  text = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  text?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col justify-end gap-1">
      <label htmlFor={id} className="text-muted-foreground text-xs">
        {label}
      </label>
      <Input
        id={id}
        inputMode={text ? undefined : "decimal"}
        maxLength={text ? 20 : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function ItemEditor({
  item,
  index,
  count,
  offerTolerance,
  onChange,
  onMove,
  onRemove,
}: {
  item: DraftItem;
  index: number;
  count: number;
  /** Nominal ± tolerance is for measured parts: the Quality app offers it. */
  offerTolerance: boolean;
  onChange: (patch: Partial<DraftItem>) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const ids = {
    label: useId(),
    help: useId(),
    weight: useId(),
  };
  const limitStyles: Record<LimitStyle, string> = {
    range: t("inspections:builder.limitsRange"),
    tolerance: t("inspections:builder.limitsTolerance"),
  };
  const graded = item.kind === "pass_fail" || item.kind === "number";
  const name =
    item.label || t("inspections:builder.itemNumber", { number: index + 1 });

  return (
    <li className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-40 flex-[2] flex-col gap-1">
          <label htmlFor={ids.label} className="text-muted-foreground text-xs">
            {t("inspections:builder.itemLabel")}
          </label>
          <Input
            id={ids.label}
            value={item.label}
            maxLength={200}
            onChange={(event) => onChange({ label: event.target.value })}
          />
        </div>
        <div className="flex min-w-36 flex-1 flex-col gap-1">
          <span className="text-muted-foreground text-xs">
            {t("inspections:builder.itemKind")}
          </span>
          <Select
            value={item.kind}
            onValueChange={(value) =>
              value && onChange({ kind: value as InspectionItemKind })
            }
          >
            <SelectTrigger aria-label={t("inspections:builder.itemKind")}>
              <SelectValue>{t(`inspections:kind.${item.kind}`)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {t(`inspections:kind.${kind}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("inspections:builder.moveUp", { name })}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("inspections:builder.moveDown", { name })}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("inspections:builder.removeItem", { name })}
            onClick={onRemove}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={ids.help} className="text-muted-foreground text-xs">
          {t("inspections:builder.itemHelp")}
        </label>
        <Input
          id={ids.help}
          value={item.help}
          maxLength={500}
          onChange={(event) => onChange({ help: event.target.value })}
        />
      </div>

      {item.kind === "number" && (
        <div className="space-y-3">
          {(offerTolerance || item.limits === "tolerance") && (
            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">
                {t("inspections:builder.limits")}
              </span>
              <Select
                value={item.limits}
                onValueChange={(value) =>
                  value && onChange({ limits: value as LimitStyle })
                }
              >
                <SelectTrigger
                  className="sm:w-64"
                  aria-label={t("inspections:builder.limits")}
                >
                  <SelectValue>{limitStyles[item.limits]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(["range", "tolerance"] as const).map((style) => (
                    <SelectItem key={style} value={style}>
                      {limitStyles[style]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {item.limits === "tolerance" ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <LimitField
                label={t("inspections:builder.nominal")}
                value={item.nominal}
                onChange={(nominal) => onChange({ nominal })}
              />
              <LimitField
                label={t("inspections:builder.tolPlus")}
                value={item.tolPlus}
                onChange={(tolPlus) => onChange({ tolPlus })}
              />
              <LimitField
                label={t("inspections:builder.tolMinus")}
                value={item.tolMinus}
                onChange={(tolMinus) => onChange({ tolMinus })}
              />
              <LimitField
                text
                label={t("inspections:builder.unit")}
                value={item.unit}
                onChange={(unit) => onChange({ unit })}
              />
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <LimitField
                label={t("inspections:builder.min")}
                value={item.min}
                onChange={(min) => onChange({ min })}
              />
              <LimitField
                label={t("inspections:builder.max")}
                value={item.max}
                onChange={(max) => onChange({ max })}
              />
              <LimitField
                text
                label={t("inspections:builder.unit")}
                value={item.unit}
                onChange={(unit) => onChange({ unit })}
              />
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <ToggleRow
          label={t("inspections:builder.required")}
          checked={item.required}
          onChange={(required) => onChange({ required })}
        />
        {graded && (
          <>
            <ToggleRow
              label={t("inspections:builder.photoOnFail")}
              checked={item.photoOnFail}
              onChange={(photoOnFail) => onChange({ photoOnFail })}
            />
            <ToggleRow
              label={t("inspections:builder.critical")}
              checked={item.critical}
              onChange={(critical) => onChange({ critical })}
            />
            <div className="flex items-center gap-2">
              <label htmlFor={ids.weight} className="text-sm">
                {t("inspections:builder.weight")}
              </label>
              <Input
                id={ids.weight}
                inputMode="numeric"
                className="w-16"
                value={item.weight}
                onChange={(event) => onChange({ weight: event.target.value })}
              />
            </div>
          </>
        )}
      </div>
    </li>
  );
}

/** Create or edit a checklist: its sections, items and follow-up settings. */
export default function ChecklistEditor({
  open,
  checklist,
  projectId,
  workspaceId,
  onOpenChange,
}: {
  open: boolean;
  /** null creates a new checklist. */
  checklist: InspectionChecklist | null;
  projectId: string;
  workspaceId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(() => toDraft(checklist));
  const create = useCreateChecklist(projectId);
  const update = useUpdateChecklist();
  const { data: projects } = useGetProjects({ workspaceId });
  const offerTolerance = useWorkspaceApps(workspaceId).isEnabled("quality");
  const ids = {
    name: useId(),
    description: useId(),
    passScore: useId(),
    dueDays: useId(),
    assignee: useId(),
  };

  // Reload the form when it opens for a checklist, not when a refetch
  // replaces the checklist object mid-edit.
  const session = open ? (checklist?.id ?? "new") : null;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (session !== loadedFor) {
    setLoadedFor(session);
    if (session) setDraft(toDraft(checklist));
  }

  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const setSections = (fn: (sections: DraftSection[]) => DraftSection[]) =>
    setDraft((current) => ({ ...current, sections: fn(current.sections) }));
  const setSection = (key: string, patch: Partial<DraftSection>) =>
    setSections((sections) =>
      sections.map((section) =>
        section.key === key ? { ...section, ...patch } : section,
      ),
    );
  const setItems = (key: string, fn: (items: DraftItem[]) => DraftItem[]) =>
    setSections((sections) =>
      sections.map((section) =>
        section.key === key
          ? { ...section, items: fn(section.items) }
          : section,
      ),
    );

  const save = () => {
    const result = toInput(draft);
    if (!result.ok) {
      toast.error(t(result.error));
      return;
    }
    const handlers = {
      onSuccess: () => {
        toast.success(t("inspections:builder.saved"));
        onOpenChange(false);
      },
      onError: (error: unknown) =>
        toast.error(inspectionError(error, t("inspections:builder.saveError"))),
    };
    if (checklist)
      update.mutate({ id: checklist.id, ...result.input }, handlers);
    else create.mutate(result.input, handlers);
  };

  const otherProjects = (projects ?? []).filter(
    (project) => project.id !== projectId,
  );
  const targetLabel =
    draft.followUpProjectId === null
      ? t("inspections:builder.thisProject")
      : (otherProjects.find((project) => project.id === draft.followUpProjectId)
          ?.name ?? t("inspections:builder.otherProject"));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {checklist
              ? t("inspections:builder.editTitle")
              : t("inspections:builder.createTitle")}
          </DialogTitle>
          <DialogDescription>
            {checklist
              ? t("inspections:builder.editDescription")
              : t("inspections:builder.createDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-6">
          <div className="space-y-3">
            <div className="flex flex-col gap-1">
              <label htmlFor={ids.name} className="font-medium text-sm">
                {t("inspections:builder.name")}
              </label>
              <Input
                id={ids.name}
                value={draft.name}
                maxLength={120}
                onChange={(event) => set({ name: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={ids.description} className="font-medium text-sm">
                {t("inspections:builder.description")}
              </label>
              <Textarea
                id={ids.description}
                value={draft.description}
                onChange={(event) => set({ description: event.target.value })}
              />
            </div>
          </div>

          {draft.sections.map((section, sectionIndex) => (
            <fieldset key={section.key} className="space-y-3">
              <div className="flex items-end gap-2">
                <div className="flex flex-1 flex-col gap-1">
                  <label
                    htmlFor={`${section.key}-title`}
                    className="font-medium text-sm"
                  >
                    {t("inspections:builder.sectionTitle", {
                      number: sectionIndex + 1,
                    })}
                  </label>
                  <Input
                    id={`${section.key}-title`}
                    value={section.title}
                    maxLength={120}
                    placeholder={t("inspections:builder.sectionPlaceholder")}
                    onChange={(event) =>
                      setSection(section.key, { title: event.target.value })
                    }
                  />
                </div>
                {draft.sections.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("inspections:builder.removeSection", {
                      number: sectionIndex + 1,
                    })}
                    onClick={() =>
                      setSections((sections) =>
                        sections.filter((entry) => entry.key !== section.key),
                      )
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
              <ul className="space-y-2">
                {section.items.map((item, index) => (
                  <ItemEditor
                    key={item.key}
                    item={item}
                    index={index}
                    count={section.items.length}
                    offerTolerance={offerTolerance}
                    onChange={(patch) =>
                      setItems(section.key, (items) =>
                        items.map((entry) =>
                          entry.key === item.key
                            ? { ...entry, ...patch }
                            : entry,
                        ),
                      )
                    }
                    onMove={(delta) =>
                      setItems(section.key, (items) =>
                        move(items, index, delta),
                      )
                    }
                    onRemove={() =>
                      setItems(section.key, (items) =>
                        items.filter((entry) => entry.key !== item.key),
                      )
                    }
                  />
                ))}
              </ul>
              <Button
                variant="outline"
                size="sm"
                className="gap-1"
                onClick={() =>
                  setItems(section.key, (items) => [...items, newItem()])
                }
              >
                <Plus className="size-3.5" />
                {t("inspections:builder.addItem")}
              </Button>
            </fieldset>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="gap-1"
            onClick={() =>
              setSections((sections) => [...sections, newSection()])
            }
          >
            <Plus className="size-3.5" />
            {t("inspections:builder.addSection")}
          </Button>

          <div className="space-y-3 border-t pt-4">
            <h3 className="font-medium text-sm">
              {t("inspections:builder.resultsHeading")}
            </h3>
            <div className="flex flex-col gap-1">
              <label htmlFor={ids.passScore} className="text-sm">
                {t("inspections:builder.passScore")}
              </label>
              <Input
                id={ids.passScore}
                inputMode="numeric"
                className="w-24"
                value={draft.passScore}
                onChange={(event) => set({ passScore: event.target.value })}
              />
              <p className="text-muted-foreground text-xs">
                {t("inspections:builder.passScoreHint")}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-sm">
                {t("inspections:builder.followUpMode")}
              </span>
              <Select
                value={draft.followUpMode}
                onValueChange={(value) =>
                  value && set({ followUpMode: value as FollowUpMode })
                }
              >
                <SelectTrigger
                  className="max-w-sm"
                  aria-label={t("inspections:builder.followUpMode")}
                >
                  <SelectValue>
                    {t(`inspections:followUpMode.${draft.followUpMode}`)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {MODES.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {t(`inspections:followUpMode.${mode}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {draft.followUpMode !== "off" && (
              <>
                <div className="flex flex-col gap-1">
                  <span className="text-sm">
                    {t("inspections:builder.followUpProject")}
                  </span>
                  <Select
                    value={draft.followUpProjectId ?? THIS_PROJECT}
                    onValueChange={(value) =>
                      set({
                        followUpProjectId:
                          !value || value === THIS_PROJECT ? null : value,
                      })
                    }
                  >
                    <SelectTrigger
                      className="max-w-sm"
                      aria-label={t("inspections:builder.followUpProject")}
                    >
                      <SelectValue>{targetLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={THIS_PROJECT}>
                        {t("inspections:builder.thisProject")}
                      </SelectItem>
                      {otherProjects.map((project) => (
                        <SelectItem key={project.id} value={project.id}>
                          {project.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={ids.assignee} className="text-sm">
                    {t("inspections:builder.followUpAssignee")}
                  </label>
                  <div className="max-w-sm">
                    <ProjectMemberPicker
                      id={ids.assignee}
                      workspaceId={workspaceId}
                      value={draft.followUpAssigneeId}
                      onChange={(followUpAssigneeId) =>
                        set({ followUpAssigneeId })
                      }
                      label={t("inspections:builder.followUpAssignee")}
                      noneLabel={t("inspections:builder.noAssignee")}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={ids.dueDays} className="text-sm">
                    {t("inspections:builder.followUpDueDays")}
                  </label>
                  <Input
                    id={ids.dueDays}
                    inputMode="numeric"
                    className="w-24"
                    value={draft.followUpDueDays}
                    onChange={(event) =>
                      set({ followUpDueDays: event.target.value })
                    }
                  />
                  <p className="text-muted-foreground text-xs">
                    {t("inspections:builder.followUpDueDaysHint")}
                  </p>
                </div>
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button loading={create.isPending || update.isPending} onClick={save}>
            {t("inspections:builder.save")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
