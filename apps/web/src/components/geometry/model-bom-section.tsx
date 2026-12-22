import { Boxes, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { ItemPicker } from "@/components/item-method/item-picker";
import { ITEM_SUPPLIES, useItemLabels } from "@/components/items/item-labels";
import {
  useDescribeItemProblem,
  useItemErrorText,
} from "@/components/items/item-problems";
import {
  LoadError,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import type {
  BomLevels,
  BomProposalLine,
  CreatedDraftBom,
} from "@/fetchers/geometry/geometry";
import type { ItemSupply } from "@/fetchers/item/item";
import { useCreateDraftBom } from "@/hooks/mutations/geometry/use-create-draft-bom";
import {
  type ModelRef,
  useModelBomProposal,
} from "@/hooks/queries/geometry/use-geometry";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

// The parts of the model as BOM lines a person goes through: each one an
// existing item, a new one, or left out. Saved as a draft method, so what is
// in use stays as it is until somebody activates it.

const COMPONENT_KINDS = ["part", "material", "consumable"] as const;

type Choice = {
  use: boolean;
  quantity: string;
  item: { id: string; code: string; name: string } | null;
  /** For a new item. */
  supply: ItemSupply;
};

function firstChoice(line: BomProposalLine, canCreate: boolean): Choice {
  return {
    use: line.item !== null || canCreate,
    quantity: String(line.quantity),
    item: line.item && {
      id: line.item.id,
      code: line.item.number,
      name: line.item.name,
    },
    supply: "make",
  };
}

const quantityOf = (choice: Choice) => Number(typedDecimal(choice.quantity));
const isValid = (choice: Choice) => {
  const quantity = quantityOf(choice);
  return quantity > 0 && quantity <= 1_000_000;
};

export function ModelBomSection({
  workspaceId,
  itemId,
  model,
  canCreateItems,
  onSaved,
}: {
  workspaceId: string;
  itemId: string;
  model: ModelRef;
  canCreateItems: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <RecordSection id={id} title={t("items:model3d.bom.title")}>
      {open ? (
        <Review
          workspaceId={workspaceId}
          itemId={itemId}
          model={model}
          canCreateItems={canCreateItems}
          onClose={() => setOpen(false)}
          onSaved={onSaved}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card p-3">
          <p className="min-w-0 flex-1 basis-60 text-muted-foreground text-sm">
            {t("items:model3d.bom.description")}
          </p>
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Boxes aria-hidden />
            {t("items:model3d.bom.start")}
          </Button>
        </div>
      )}
    </RecordSection>
  );
}

function Review({
  workspaceId,
  itemId,
  model,
  canCreateItems,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  itemId: string;
  model: ModelRef;
  canCreateItems: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [levels, setLevels] = useState<BomLevels>("top");
  const proposal = useModelBomProposal(model, levels, itemId);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const create = useCreateDraftBom(workspaceId, model.id);
  const preflight = usePreflight<CreatedDraftBom>();
  const describe = useDescribeItemProblem();
  const errorText = useItemErrorText();

  const lines = proposal.data?.lines ?? [];
  const choiceOf = (line: BomProposalLine) =>
    choices[line.key] ?? firstChoice(line, canCreateItems);
  const used = lines.filter((line) => choiceOf(line).use);
  const ready =
    used.length > 0 && used.every((line) => isValid(choiceOf(line)));

  const save = async () => {
    const body = {
      itemId,
      lines: used.map((line) => {
        const choice = choiceOf(line);
        return {
          quantity: quantityOf(choice),
          ...(choice.item
            ? { itemId: choice.item.id }
            : { newItem: { name: line.name, supply: choice.supply } }),
        };
      }),
    };
    try {
      const made = await preflight.run((acknowledgedWarnings) =>
        create.mutateAsync({ ...body, acknowledgedWarnings }),
      );
      if (!made) return;
      toast.success(
        t("items:model3d.bom.saved", {
          version: made.version,
          count: made.createdItems,
        }),
      );
      onSaved();
    } catch (error) {
      if (!readPreflight(error)) toast.error(errorText(error));
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <OptionSelect
        value={levels}
        label={t("items:model3d.bom.levels")}
        className="sm:max-w-72"
        options={[
          { value: "top", label: t("items:model3d.bom.levelsTop") },
          { value: "parts", label: t("items:model3d.bom.levelsParts") },
        ]}
        onChange={(next) => {
          setLevels((next ?? "top") as BomLevels);
          setChoices({});
        }}
      />
      {proposal.isError ? (
        <LoadError onRetry={() => void proposal.refetch()} />
      ) : proposal.isPending ? (
        <RowsSkeleton rows={4} />
      ) : lines.length === 0 ? (
        <SectionEmpty>{t("items:model3d.bom.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {lines.map((line) => (
            <Line
              key={line.key}
              workspaceId={workspaceId}
              itemId={itemId}
              line={line}
              choice={choiceOf(line)}
              canCreateItems={canCreateItems}
              onChange={(patch) =>
                setChoices((all) => ({
                  ...all,
                  [line.key]: { ...choiceOf(line), ...patch },
                }))
              }
            />
          ))}
        </SectionList>
      )}
      {proposal.data?.truncated && (
        <p className="text-muted-foreground text-sm">
          {t("items:model3d.bom.truncated")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          loading={create.isPending}
          disabled={!ready}
          onClick={() => void save()}
        >
          {t("items:model3d.bom.save", { count: used.length })}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {t("common:actions.cancel")}
        </Button>
        <p className="basis-full text-muted-foreground text-xs">
          {t("items:model3d.bom.draftHint")}
        </p>
      </div>
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </div>
  );
}

function Line({
  workspaceId,
  itemId,
  line,
  choice,
  canCreateItems,
  onChange,
}: {
  workspaceId: string;
  itemId: string;
  line: BomProposalLine;
  choice: Choice;
  canCreateItems: boolean;
  onChange: (patch: Partial<Choice>) => void;
}) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const [open, setOpen] = useState(false);
  const target = choice.item
    ? `${choice.item.code} · ${choice.item.name}`
    : canCreateItems
      ? t("items:model3d.bom.newItem", { supply: labels.supply[choice.supply] })
      : t("items:model3d.bom.chooseItem");
  const lacksItem = !choice.item && !canCreateItems;
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
      <Checkbox
        checked={choice.use}
        disabled={lacksItem}
        aria-label={t("items:model3d.bom.use", { name: line.name })}
        onCheckedChange={(checked) => onChange({ use: checked === true })}
      />
      <div className="min-w-0 flex-1 basis-40">
        <p className="break-words text-sm">{line.name}</p>
        {line.assembly && (
          <p className="text-muted-foreground text-xs">
            {t("items:model3d.bom.assembly")}
          </p>
        )}
      </div>
      <div className="flex min-w-0 basis-full items-center gap-2 ps-7 sm:basis-auto sm:ps-0">
        <Input
          inputMode="decimal"
          className="w-20 shrink-0"
          value={choice.quantity}
          disabled={!choice.use}
          aria-label={t("items:model3d.bom.quantity", { name: line.name })}
          aria-invalid={(choice.use && !isValid(choice)) || undefined}
          onChange={(event) => onChange({ quantity: event.target.value })}
        />
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button
                variant="outline"
                className="min-w-0 flex-1 justify-between sm:w-64 sm:flex-none"
                aria-label={t("items:model3d.bom.itemOf", {
                  name: line.name,
                  item: target,
                })}
              />
            }
          >
            <span className="min-w-0 truncate">{target}</span>
            <ChevronDown aria-hidden />
          </PopoverTrigger>
          <PopoverPopup align="end" className="w-80 max-w-[calc(100vw-2rem)]">
            <div className="flex flex-col gap-3">
              {canCreateItems && (
                <fieldset className="flex flex-col gap-1.5">
                  <legend className="mb-1.5 font-medium text-sm">
                    {t("items:model3d.bom.makeNew")}
                  </legend>
                  <div className="flex flex-wrap gap-1.5">
                    {ITEM_SUPPLIES.map((supply) => (
                      <Button
                        key={supply}
                        size="sm"
                        variant={
                          !choice.item && choice.supply === supply
                            ? "secondary"
                            : "outline"
                        }
                        aria-pressed={!choice.item && choice.supply === supply}
                        onClick={() => {
                          onChange({ item: null, supply, use: true });
                          setOpen(false);
                        }}
                      >
                        {labels.supply[supply]}
                      </Button>
                    ))}
                  </div>
                </fieldset>
              )}
              <ItemPicker
                workspaceId={workspaceId}
                kinds={COMPONENT_KINDS}
                excludeIds={[itemId]}
                value={null}
                label={t("items:model3d.bom.chooseItem")}
                onChange={(item) => {
                  onChange({
                    item: { id: item.id, code: item.number, name: item.name },
                    use: true,
                  });
                  setOpen(false);
                }}
              />
            </div>
          </PopoverPopup>
        </Popover>
      </div>
    </li>
  );
}
