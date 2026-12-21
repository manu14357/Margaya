import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  type MaterialChoice,
  type MaterialProperty,
  setItemMaterial,
} from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import {
  useItemMaterial,
  useMaterialProperties,
} from "@/hooks/queries/configurator/use-configurator";
import { toast } from "@/lib/toast";

export const MATERIAL_KINDS = [
  "substance",
  "form",
  "grade",
  "finish",
  "dimension",
] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];
const FIELD: Record<MaterialKind, keyof MaterialChoice> = {
  substance: "substanceId",
  form: "formId",
  grade: "gradeId",
  finish: "finishId",
  dimension: "dimensionId",
};
/** Grades and finishes belong to a substance, dimensions to a form. */
export const PARENT: Partial<Record<MaterialKind, MaterialKind>> = {
  grade: "substance",
  finish: "substance",
  dimension: "form",
};

export function useMaterialKindLabel() {
  const { t } = useTranslation();
  return (kind: MaterialKind) =>
    ({
      substance: t("configurator:materials.kinds.substance"),
      form: t("configurator:materials.kinds.form"),
      grade: t("configurator:materials.kinds.grade"),
      finish: t("configurator:materials.kinds.finish"),
      dimension: t("configurator:materials.kinds.dimension"),
    })[kind];
}

/** The choices a kind offers once its parent is chosen; archived ones only if chosen. */
export function choicesFor(
  properties: readonly MaterialProperty[],
  kind: MaterialKind,
  choice: MaterialChoice,
) {
  const parentKind = PARENT[kind];
  const parentId = parentKind ? (choice[FIELD[parentKind]] ?? null) : null;
  return properties.filter(
    (property) =>
      property.kind === kind &&
      (!parentKind || property.parentId === parentId) &&
      (!property.archivedAt || property.id === choice[FIELD[kind]]),
  );
}

/** An item's substance, form, grade, finish and dimension. */
export function ItemMaterialSection({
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
  const kindLabel = useMaterialKindLabel();
  const properties = useMaterialProperties(workspaceId);
  const material = useItemMaterial(workspaceId, itemId);
  const write = useEngineeringWrite(workspaceId);
  const [draft, setDraft] = useState<MaterialChoice | null>(null);

  if (properties.isPending || material.isPending) {
    return (
      <RecordSection
        id={`${id}-title`}
        title={t("configurator:materials.itemTitle")}
      >
        <RowsSkeleton rows={2} />
      </RecordSection>
    );
  }
  if (properties.isError || material.isError) {
    return (
      <RecordSection
        id={`${id}-title`}
        title={t("configurator:materials.itemTitle")}
      >
        <LoadError
          onRetry={() => {
            void properties.refetch();
            void material.refetch();
          }}
        />
      </RecordSection>
    );
  }
  // Nothing to choose from yet and nothing set: the section stays out of the way.
  if (properties.data.length === 0 && !material.data) {
    return (
      <RecordSection
        id={`${id}-title`}
        title={t("configurator:materials.itemTitle")}
      >
        <SectionEmpty>{t("configurator:materials.noProperties")}</SectionEmpty>
      </RecordSection>
    );
  }
  const saved: MaterialChoice = {
    substanceId: material.data?.substanceId ?? null,
    formId: material.data?.formId ?? null,
    gradeId: material.data?.gradeId ?? null,
    finishId: material.data?.finishId ?? null,
    dimensionId: material.data?.dimensionId ?? null,
  };
  const choice = draft ?? saved;
  const pick = (kind: MaterialKind, value: string | null) => {
    const next = { ...choice, [FIELD[kind]]: value };
    // A new substance or form clears what belonged to the old one.
    for (const child of MATERIAL_KINDS) {
      if (PARENT[child] === kind) next[FIELD[child]] = null;
    }
    setDraft(next);
  };
  const save = () =>
    write.mutate(() => setItemMaterial(itemId, choice), {
      onSuccess: () => {
        setDraft(null);
        toast.success(t("configurator:materials.saved"));
      },
      onError: (caught) =>
        toast.error(errorText(caught, t("configurator:errors.generic"))),
    });

  return (
    <RecordSection
      id={`${id}-title`}
      title={t("configurator:materials.itemTitle")}
      actions={
        canEdit &&
        draft && (
          <>
            <Button size="xs" variant="ghost" onClick={() => setDraft(null)}>
              {t("configurator:actions.cancel")}
            </Button>
            <Button size="xs" loading={write.isPending} onClick={save}>
              {t("configurator:actions.save")}
            </Button>
          </>
        )
      }
    >
      <div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-3">
        {MATERIAL_KINDS.map((kind) => {
          const parentKind = PARENT[kind];
          const waiting = parentKind && !choice[FIELD[parentKind]];
          return (
            <div key={kind} className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${id}-${kind}`}>{kindLabel(kind)}</Label>
              <OptionSelect
                id={`${id}-${kind}`}
                value={choice[FIELD[kind]] ?? null}
                disabled={!canEdit || Boolean(waiting)}
                noneLabel={t("configurator:materials.none")}
                onChange={(value) => pick(kind, value)}
                options={choicesFor(properties.data, kind, choice).map(
                  (property) => ({
                    value: property.id,
                    label: `${property.name} (${property.code})`,
                  }),
                )}
              />
            </div>
          );
        })}
      </div>
      {material.data?.suggestedNumber && !draft && (
        <p className="text-muted-foreground text-xs">
          {t("configurator:materials.suggested", {
            number: material.data.suggestedNumber,
          })}
        </p>
      )}
    </RecordSection>
  );
}
