import { Link, useNavigate } from "@tanstack/react-router";
import {
  ClipboardCheck,
  FlaskConical,
  Layers,
  type LucideIcon,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import { ViewTabs } from "@/components/common/view-tabs";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  HeaderAction,
  LoadError,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { ModuleIntroCard } from "@/components/module-help/module-intro-card";
import PageTitle from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import {
  createMaterialItem,
  deleteMaterialProperty,
  deleteSubstance,
  type MaterialChoice,
  type MaterialProperty,
  type Substance,
  saveMaterialProperty,
  saveSubstance,
} from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import {
  useConfiguratorFamilies,
  useEbomReviews,
  useMaterialProperties,
  useSubstances,
} from "@/hooks/queries/configurator/use-configurator";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { REGULATIONS, useComplianceLabels } from "./item-compliance-section";
import {
  choicesFor,
  MATERIAL_KINDS,
  type MaterialKind,
  PARENT,
  useMaterialKindLabel,
} from "./item-material-section";

export const CONFIGURATOR_TABS = [
  "families",
  "materials",
  "substances",
  "reviews",
] as const;
export type ConfiguratorTab = (typeof CONFIGURATOR_TABS)[number];

export function isConfiguratorTab(value: unknown): value is ConfiguratorTab {
  return (
    typeof value === "string" &&
    (CONFIGURATOR_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<ConfiguratorTab, LucideIcon> = {
  families: SlidersHorizontal,
  materials: Layers,
  substances: FlaskConical,
  reviews: ClipboardCheck,
};

const PAGE = "/dashboard/workspace/$workspaceId/configurator";
const ITEM_PAGE = "/dashboard/workspace/$workspaceId/items/item/$itemId";

/**
 * Configurator and engineering, under Items: the configurable items, the
 * material property lists, the compliance substances and the items whose
 * manufacturing BOM waits for a review after an engineering change.
 */
export default function ConfiguratorPage({
  workspaceId,
  tab,
}: {
  workspaceId: string;
  tab?: ConfiguratorTab;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="items">
      <PageTitle title={t("configurator:title")} />
      <ConfiguratorFrame workspaceId={workspaceId} tab={tab} />
    </AppGate>
  );
}

function ConfiguratorFrame({
  workspaceId,
  tab,
}: {
  workspaceId: string;
  tab?: ConfiguratorTab;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    canReadConfigurator,
    canReadItems,
    canReadItemMethods,
    canManageItemSettings,
    canCreateItems,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const [adding, setAdding] = useState(false);

  const allowed: Record<ConfiguratorTab, boolean> = {
    families: canReadConfigurator(),
    materials: canReadItems(),
    substances: canReadItems(),
    reviews: canReadItemMethods(),
  };
  const labels: Record<ConfiguratorTab, string> = {
    families: t("configurator:page.tabs.families"),
    materials: t("configurator:page.tabs.materials"),
    substances: t("configurator:page.tabs.substances"),
    reviews: t("configurator:page.tabs.reviews"),
  };
  const visible = CONFIGURATOR_TABS.filter((key) => allowed[key]);
  const current = tab && visible.includes(tab) ? tab : visible[0];
  const mayManage = !isCheckingPermissions && canManageItemSettings();
  const mayCreateItems = !isCheckingPermissions && canCreateItems();

  let action: ReactNode = null;
  if (current === "materials" && mayManage) {
    action = (
      <HeaderAction
        icon={Plus}
        label={t("configurator:materials.add")}
        onClick={() => setAdding(true)}
      />
    );
  } else if (current === "substances" && mayManage) {
    action = (
      <HeaderAction
        icon={Plus}
        label={t("configurator:substances.add")}
        onClick={() => setAdding(true)}
      />
    );
  }

  let body: ReactNode;
  if (isCheckingPermissions) {
    body = <RowsSkeleton />;
  } else if (!current) {
    body = (
      <EmptyState
        icon={<SlidersHorizontal aria-hidden />}
        title={t("configurator:page.noAccess.title")}
        description={t("configurator:page.noAccess.description")}
      />
    );
  } else if (current === "families") {
    body = <FamiliesTab workspaceId={workspaceId} />;
  } else if (current === "materials") {
    body = (
      <MaterialsTab
        workspaceId={workspaceId}
        canManage={mayManage}
        canCreateItems={mayCreateItems}
        adding={adding}
        onAddingChange={setAdding}
      />
    );
  } else if (current === "substances") {
    body = (
      <SubstancesTab
        workspaceId={workspaceId}
        canManage={mayManage}
        adding={adding}
        onAddingChange={setAdding}
      />
    );
  } else {
    body = <ReviewsTab workspaceId={workspaceId} />;
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("configurator:title")}
        actions={action ?? undefined}
      />
      {!isCheckingPermissions && current && (
        <ViewTabs
          label={t("configurator:title")}
          pageTitle={t("configurator:title")}
          value={current}
          tabs={visible.map((key) => ({
            value: key,
            label: labels[key],
            icon: TAB_ICONS[key],
            onSelect: () => {
              setAdding(false);
              void navigate({
                to: PAGE,
                params: { workspaceId },
                search: { tab: key },
                replace: true,
              });
            },
          }))}
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-4 md:px-6 md:py-6">
          {!isCheckingPermissions && current && current === visible[0] && (
            <ModuleIntroCard
              module="configurator"
              workspaceId={workspaceId}
              tabs={visible}
              onOpenTab={(key) => {
                setAdding(false);
                void navigate({
                  to: PAGE,
                  params: { workspaceId },
                  search: { tab: key as ConfiguratorTab },
                  replace: true,
                });
              }}
              className="mx-0 mt-0 sm:mx-0"
            />
          )}
          {body}
        </div>
      </div>
    </Layout>
  );
}

function FamiliesTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const families = useConfiguratorFamilies(workspaceId);
  if (families.isPending) return <RowsSkeleton />;
  if (families.isError)
    return <LoadError onRetry={() => void families.refetch()} />;
  if (families.data.length === 0) {
    return (
      <EmptyState
        icon={<SlidersHorizontal aria-hidden />}
        title={t("configurator:page.families.emptyTitle")}
        description={t("configurator:page.families.emptyDescription")}
      />
    );
  }
  return (
    <SectionList>
      {families.data.map((family) => (
        <li key={family.itemId}>
          <Link
            to={ITEM_PAGE}
            params={{ workspaceId, itemId: family.itemId }}
            search={{ view: "configure" }}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium tabular-nums">{family.number}</span>{" "}
              <span className="text-muted-foreground">{family.name}</span>
            </span>
            <Badge variant="outline">
              {t("configurator:page.families.questions", {
                count: family.parameterCount,
              })}
            </Badge>
            <Badge variant="outline">
              {t("configurator:page.families.rules", {
                count: family.ruleCount,
              })}
            </Badge>
            <span className="hidden text-muted-foreground text-xs sm:inline">
              {formatRelativeTime(family.updatedAt)}
            </span>
          </Link>
        </li>
      ))}
    </SectionList>
  );
}

function ReviewsTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const reviews = useEbomReviews(workspaceId);
  if (reviews.isPending) return <RowsSkeleton />;
  if (reviews.isError)
    return <LoadError onRetry={() => void reviews.refetch()} />;
  if (reviews.data.length === 0) {
    return (
      <EmptyState
        icon={<ClipboardCheck aria-hidden />}
        title={t("configurator:page.reviews.emptyTitle")}
        description={t("configurator:page.reviews.emptyDescription")}
      />
    );
  }
  return (
    <SectionList>
      {reviews.data.map((review) => (
        <li key={review.itemId}>
          <Link
            to={ITEM_PAGE}
            params={{ workspaceId, itemId: review.itemId }}
            search={{ view: "engineering" }}
            className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium tabular-nums">{review.number}</span>{" "}
              <span className="text-muted-foreground">{review.name}</span>
            </span>
            <Badge variant="warning">
              {t("configurator:page.reviews.badge")}
            </Badge>
          </Link>
        </li>
      ))}
    </SectionList>
  );
}

// --- materials ---------------------------------------------------------------

function MaterialsTab({
  workspaceId,
  canManage,
  canCreateItems,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  canManage: boolean;
  canCreateItems: boolean;
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const kindLabel = useMaterialKindLabel();
  const properties = useMaterialProperties(workspaceId);
  const write = useEngineeringWrite(workspaceId);
  const [editing, setEditing] = useState<MaterialProperty | null>(null);
  const [removing, setRemoving] = useState<MaterialProperty | null>(null);
  const [creatingItem, setCreatingItem] = useState(false);

  if (properties.isPending) return <RowsSkeleton />;
  if (properties.isError)
    return <LoadError onRetry={() => void properties.refetch()} />;
  const all = properties.data;
  const nameOf = (id: string | null) =>
    all.find((property) => property.id === id)?.name;

  return (
    <>
      <p className="text-muted-foreground text-sm">
        {t("configurator:materials.intro")}
      </p>
      {all.length > 0 && canCreateItems && (
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setCreatingItem(true)}
          >
            <Plus aria-hidden />
            {t("configurator:materials.newItem")}
          </Button>
        </div>
      )}
      {all.length === 0 ? (
        <EmptyState
          icon={<Layers aria-hidden />}
          title={t("configurator:materials.emptyTitle")}
          description={t("configurator:materials.emptyDescription")}
        />
      ) : (
        MATERIAL_KINDS.map((kind) => {
          const rows = all.filter((property) => property.kind === kind);
          return (
            <RecordSection
              key={kind}
              id={`material-kind-${kind}`}
              title={kindLabel(kind)}
            >
              {rows.length === 0 ? (
                <SectionEmpty>
                  {t("configurator:materials.noneOfKind")}
                </SectionEmpty>
              ) : (
                <SectionList>
                  {rows.map((property) => (
                    <li
                      key={property.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{property.name}</span>{" "}
                        <span className="font-mono text-muted-foreground text-xs">
                          {property.code}
                        </span>
                      </span>
                      {property.parentId && (
                        <span className="text-muted-foreground text-xs">
                          {nameOf(property.parentId)}
                        </span>
                      )}
                      {property.archivedAt && (
                        <Badge variant="secondary">
                          {t("configurator:materials.archived")}
                        </Badge>
                      )}
                      {canManage && (
                        <span className="flex items-center gap-0.5">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t("configurator:actions.editNamed", {
                              name: property.name,
                            })}
                            onClick={() => setEditing(property)}
                          >
                            <Pencil aria-hidden />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t("configurator:actions.deleteNamed", {
                              name: property.name,
                            })}
                            onClick={() => setRemoving(property)}
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        </span>
                      )}
                    </li>
                  ))}
                </SectionList>
              )}
            </RecordSection>
          );
        })
      )}
      {(adding || editing) && (
        <PropertyDialog
          workspaceId={workspaceId}
          properties={all}
          property={editing}
          onOpenChange={(open) => {
            if (open) return;
            setEditing(null);
            onAddingChange(false);
          }}
        />
      )}
      {creatingItem && (
        <MaterialItemDialog
          workspaceId={workspaceId}
          properties={all}
          onOpenChange={setCreatingItem}
        />
      )}
      <ConfirmDelete
        name={removing?.name ?? ""}
        description={t("configurator:materials.deleteDescription")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={write.isPending}
        onConfirm={() =>
          removing &&
          write.mutate(() => deleteMaterialProperty(workspaceId, removing.id), {
            onSuccess: () => setRemoving(null),
            onError: (caught) =>
              toast.error(errorText(caught, t("configurator:errors.generic"))),
          })
        }
      />
    </>
  );
}

function PropertyDialog({
  workspaceId,
  properties,
  property,
  onOpenChange,
}: {
  workspaceId: string;
  properties: readonly MaterialProperty[];
  property: MaterialProperty | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kindLabel = useMaterialKindLabel();
  const write = useEngineeringWrite(workspaceId);
  const [kind, setKind] = useState<MaterialKind>(property?.kind ?? "substance");
  const [name, setName] = useState(property?.name ?? "");
  const [code, setCode] = useState(property?.code ?? "");
  const [parentId, setParentId] = useState<string | null>(
    property?.parentId ?? null,
  );
  const [archived, setArchived] = useState(Boolean(property?.archivedAt));
  const [error, setError] = useState<string | null>(null);
  const parentKind = PARENT[kind];

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    write.mutate(
      () =>
        saveMaterialProperty(workspaceId, {
          ...(property ? { propertyId: property.id } : {}),
          kind,
          name: name.trim(),
          code: code.trim(),
          parentId: parentKind ? parentId : null,
          archived,
        }),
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
              {property
                ? t("configurator:materials.editTitle", { name: property.name })
                : t("configurator:materials.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:materials.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-kind`}>
                {t("configurator:materials.kind")}
              </Label>
              <OptionSelect
                id={`${id}-kind`}
                value={kind}
                disabled={Boolean(property)}
                onChange={(value) => {
                  setKind((value as MaterialKind) ?? "substance");
                  setParentId(null);
                }}
                options={MATERIAL_KINDS.map((value) => ({
                  value,
                  label: kindLabel(value),
                }))}
              />
            </div>
            {parentKind && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-parent`}>{kindLabel(parentKind)}</Label>
                <OptionSelect
                  id={`${id}-parent`}
                  value={parentId}
                  noneLabel={t("configurator:materials.anyParent")}
                  onChange={setParentId}
                  options={properties
                    .filter(
                      (entry) => entry.kind === parentKind && !entry.archivedAt,
                    )
                    .map((entry) => ({ value: entry.id, label: entry.name }))}
                />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`}>
                {t("configurator:materials.name")}
              </Label>
              <Input
                id={`${id}-name`}
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-code`}>
                {t("configurator:materials.code")}
              </Label>
              <Input
                id={`${id}-code`}
                required
                maxLength={10}
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                {t("configurator:materials.codeHint")}
              </p>
            </div>
            {property && (
              <Label className="flex items-center gap-2 font-normal sm:col-span-2">
                <Switch checked={archived} onCheckedChange={setArchived} />
                {t("configurator:materials.archive")}
              </Label>
            )}
            {error && (
              <p
                role="alert"
                className="text-destructive text-sm sm:col-span-2"
              >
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
            <Button type="submit" loading={write.isPending}>
              {t("configurator:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const FIELD: Record<MaterialKind, keyof MaterialChoice> = {
  substance: "substanceId",
  form: "formId",
  grade: "gradeId",
  finish: "finishId",
  dimension: "dimensionId",
};

/** A new material item from chosen properties; its number follows the pattern. */
function MaterialItemDialog({
  workspaceId,
  properties,
  onOpenChange,
}: {
  workspaceId: string;
  properties: readonly MaterialProperty[];
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const kindLabel = useMaterialKindLabel();
  const write = useEngineeringWrite(workspaceId);
  const [choice, setChoice] = useState<MaterialChoice>({});
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const pick = (kind: MaterialKind, value: string | null) => {
    const next = { ...choice, [FIELD[kind]]: value };
    for (const child of MATERIAL_KINDS) {
      if (PARENT[child] === kind) next[FIELD[child]] = null;
    }
    setChoice(next);
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    write.mutate(
      () =>
        createMaterialItem(workspaceId, {
          ...choice,
          name: name.trim() || null,
        }),
      {
        onSuccess: (created) => {
          onOpenChange(false);
          const item = created as { id: string; number: string };
          toast.success(
            t("configurator:materials.itemCreated", { number: item.number }),
          );
          void navigate({
            to: ITEM_PAGE,
            params: { workspaceId, itemId: item.id },
          });
        },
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
              {t("configurator:materials.newItemTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:materials.newItemDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="grid gap-3 sm:grid-cols-2">
            {MATERIAL_KINDS.map((kind) => {
              const parentKind = PARENT[kind];
              return (
                <div key={kind} className="flex flex-col gap-1.5">
                  <Label htmlFor={`${id}-${kind}`}>{kindLabel(kind)}</Label>
                  <OptionSelect
                    id={`${id}-${kind}`}
                    value={choice[FIELD[kind]] ?? null}
                    disabled={Boolean(parentKind && !choice[FIELD[parentKind]])}
                    noneLabel={t("configurator:materials.none")}
                    onChange={(value) => pick(kind, value)}
                    options={choicesFor(properties, kind, choice).map(
                      (property) => ({
                        value: property.id,
                        label: `${property.name} (${property.code})`,
                      }),
                    )}
                  />
                </div>
              );
            })}
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor={`${id}-name`}>
                {t("configurator:materials.itemName")}
              </Label>
              <Input
                id={`${id}-name`}
                placeholder={t("configurator:materials.itemNamePlaceholder")}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {error && (
              <p
                role="alert"
                className="text-destructive text-sm sm:col-span-2"
              >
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
            <Button
              type="submit"
              loading={write.isPending}
              disabled={!choice.substanceId}
            >
              {t("configurator:materials.createItem")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- substances ----------------------------------------------------------------

function SubstancesTab({
  workspaceId,
  canManage,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  canManage: boolean;
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useComplianceLabels();
  const substances = useSubstances(workspaceId);
  const write = useEngineeringWrite(workspaceId);
  const [editing, setEditing] = useState<Substance | null>(null);
  const [removing, setRemoving] = useState<Substance | null>(null);

  if (substances.isPending) return <RowsSkeleton />;
  if (substances.isError)
    return <LoadError onRetry={() => void substances.refetch()} />;
  return (
    <>
      <p className="text-muted-foreground text-sm">
        {t("configurator:substances.intro")}
      </p>
      {substances.data.length === 0 ? (
        <EmptyState
          icon={<FlaskConical aria-hidden />}
          title={t("configurator:substances.emptyTitle")}
          description={t("configurator:substances.emptyDescription")}
        />
      ) : (
        REGULATIONS.map((regulation) => {
          const rows = substances.data.filter(
            (substance) => substance.regulation === regulation,
          );
          if (rows.length === 0) return null;
          return (
            <RecordSection
              key={regulation}
              id={`substances-${regulation}`}
              title={labels.regulation(regulation)}
            >
              <SectionList>
                {rows.map((substance) => (
                  <li
                    key={substance.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{substance.name}</span>
                      {substance.casNumber && (
                        <span className="font-mono text-muted-foreground text-xs">
                          {" "}
                          {substance.casNumber}
                        </span>
                      )}
                    </span>
                    {substance.archivedAt && (
                      <Badge variant="secondary">
                        {t("configurator:materials.archived")}
                      </Badge>
                    )}
                    {canManage && (
                      <span className="flex items-center gap-0.5">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("configurator:actions.editNamed", {
                            name: substance.name,
                          })}
                          onClick={() => setEditing(substance)}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("configurator:actions.deleteNamed", {
                            name: substance.name,
                          })}
                          onClick={() => setRemoving(substance)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </span>
                    )}
                  </li>
                ))}
              </SectionList>
            </RecordSection>
          );
        })
      )}
      {(adding || editing) && (
        <SubstanceDialog
          workspaceId={workspaceId}
          substance={editing}
          onOpenChange={(open) => {
            if (open) return;
            setEditing(null);
            onAddingChange(false);
          }}
        />
      )}
      <ConfirmDelete
        name={removing?.name ?? ""}
        description={t("configurator:substances.deleteDescription")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={write.isPending}
        onConfirm={() =>
          removing &&
          write.mutate(() => deleteSubstance(workspaceId, removing.id), {
            onSuccess: () => setRemoving(null),
            onError: (caught) =>
              toast.error(errorText(caught, t("configurator:errors.generic"))),
          })
        }
      />
    </>
  );
}

function SubstanceDialog({
  workspaceId,
  substance,
  onOpenChange,
}: {
  workspaceId: string;
  substance: Substance | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useComplianceLabels();
  const write = useEngineeringWrite(workspaceId);
  const [regulation, setRegulation] = useState<Substance["regulation"]>(
    substance?.regulation ?? "rohs",
  );
  const [name, setName] = useState(substance?.name ?? "");
  const [casNumber, setCasNumber] = useState(substance?.casNumber ?? "");
  const [note, setNote] = useState(substance?.note ?? "");
  const [archived, setArchived] = useState(Boolean(substance?.archivedAt));
  const [error, setError] = useState<string | null>(null);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    write.mutate(
      () =>
        saveSubstance(workspaceId, {
          ...(substance ? { substanceId: substance.id } : {}),
          regulation,
          name: name.trim(),
          casNumber: casNumber.trim() || null,
          note: note.trim() || null,
          archived,
        }),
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
              {substance
                ? t("configurator:substances.editTitle", {
                    name: substance.name,
                  })
                : t("configurator:substances.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:substances.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-regulation`}>
                {t("configurator:compliance.regulation")}
              </Label>
              <OptionSelect
                id={`${id}-regulation`}
                value={regulation}
                disabled={Boolean(substance)}
                onChange={(value) =>
                  setRegulation((value as Substance["regulation"]) ?? "rohs")
                }
                options={REGULATIONS.map((value) => ({
                  value,
                  label: labels.regulation(value),
                }))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-cas`}>
                {t("configurator:substances.casNumber")}
              </Label>
              <Input
                id={`${id}-cas`}
                placeholder="7439-92-1"
                value={casNumber}
                onChange={(event) => setCasNumber(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor={`${id}-name`}>
                {t("configurator:substances.name")}
              </Label>
              <Input
                id={`${id}-name`}
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor={`${id}-note`}>
                {t("configurator:compliance.note")}
              </Label>
              <Textarea
                id={`${id}-note`}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {substance && (
              <Label className="flex items-center gap-2 font-normal sm:col-span-2">
                <Switch checked={archived} onCheckedChange={setArchived} />
                {t("configurator:materials.archive")}
              </Label>
            )}
            {error && (
              <p
                role="alert"
                className="text-destructive text-sm sm:col-span-2"
              >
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
            <Button type="submit" loading={write.isPending}>
              {t("configurator:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
