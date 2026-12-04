import { Plus, X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type {
  AssetDetail,
  AssetKind,
  AssetStatus,
} from "@/fetchers/asset-register/asset-register";
import {
  useCreateAsset,
  useUpdateAsset,
} from "@/hooks/mutations/asset-register/use-asset-mutations";
import { useAssets } from "@/hooks/queries/asset-register/use-assets";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { descendantIds, locationPaths } from "@/lib/asset-register/tree";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { useAssetLabels } from "./asset-badges";

const NO_PARENT = "none";
const MAX_PROPERTIES = 20;

type Property = { key: string; value: string };

type FormState = {
  kind: AssetKind;
  name: string;
  code: string;
  parentId: string;
  status: AssetStatus;
  externalRef: string;
  externalUrl: string;
  notes: string;
  properties: Property[];
  projectIds: string[];
};

function initialState(asset: AssetDetail | null | undefined): FormState {
  return {
    kind: asset?.kind ?? "asset",
    name: asset?.name ?? "",
    code: asset?.code ?? "",
    parentId: asset?.parentId ?? NO_PARENT,
    status: asset?.status ?? "in_service",
    externalRef: asset?.externalRef ?? "",
    externalUrl: asset?.externalUrl ?? "",
    notes: asset?.notes ?? "",
    properties: asset?.properties ?? [],
    projectIds: asset?.projectIds ?? [],
  };
}

/** Adds an item to the register, or edits one. */
export function AssetFormDialog({
  workspaceId,
  asset,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  /** The item to edit; leave out to add one. */
  asset?: AssetDetail | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const ids = {
    name: useId(),
    code: useId(),
    kind: useId(),
    parent: useId(),
    status: useId(),
    ref: useId(),
    url: useId(),
    notes: useId(),
  };
  const labels = useAssetLabels();
  const create = useCreateAsset();
  const update = useUpdateAsset();
  const [form, setForm] = useState<FormState>(() => initialState(asset));
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initialState(asset));
      setError(null);
    }
  }

  const all = useAssets(workspaceId, { limit: 5000 }, open);
  const { data: projects } = useGetProjects({ workspaceId });
  const items = all.data?.items ?? [];
  const paths = useMemo(() => locationPaths(items), [items]);
  // A location can't move into itself or anything inside it.
  const blocked = useMemo(
    () => (asset ? descendantIds(items, asset.id) : new Set<string>()),
    [items, asset],
  );
  const parents = items
    .filter((item) => item.kind === "location" && !blocked.has(item.id))
    .map((item) => ({ id: item.id, label: paths.get(item.id) ?? item.name }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const pending = create.isPending || update.isPending;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const body = {
      kind: form.kind,
      name: form.name,
      code: form.code,
      parentId: form.parentId === NO_PARENT ? null : form.parentId,
      status: form.status,
      externalRef: form.externalRef || null,
      externalUrl: form.externalUrl || null,
      notes: form.notes || null,
      properties: form.properties.filter(
        (property) => property.key.trim() || property.value.trim(),
      ),
      projectIds: form.projectIds,
    };
    try {
      const saved = asset
        ? await update.mutateAsync({ id: asset.id, json: body })
        : await create.mutateAsync({ workspaceId, ...body });
      toast.success(asset ? t("assets:toast.saved") : t("assets:toast.added"));
      onOpenChange(false);
      if (saved && "id" in saved) onSaved?.(saved.id);
    } catch (caught) {
      setError(
        caught instanceof HttpError && caught.message
          ? caught.message
          : t("assets:toast.saveError"),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {asset ? t("assets:form.editTitle") : t("assets:form.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("assets:form.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.kind}>{t("assets:form.kind")}</Label>
                <Select
                  value={form.kind}
                  onValueChange={(value) =>
                    set("kind", value === "location" ? "location" : "asset")
                  }
                >
                  <SelectTrigger id={ids.kind} className="w-full">
                    <SelectValue>{labels.kind[form.kind]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="asset">{labels.kind.asset}</SelectItem>
                    <SelectItem value="location">
                      {labels.kind.location}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.status}>{t("assets:form.status")}</Label>
                <Select
                  value={form.status}
                  onValueChange={(value) =>
                    set(
                      "status",
                      value === "out_of_service" || value === "retired"
                        ? value
                        : "in_service",
                    )
                  }
                >
                  <SelectTrigger id={ids.status} className="w-full">
                    <SelectValue>{labels.status[form.status]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="in_service">
                      {labels.status.in_service}
                    </SelectItem>
                    <SelectItem value="out_of_service">
                      {labels.status.out_of_service}
                    </SelectItem>
                    <SelectItem value="retired">
                      {labels.status.retired}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.name}>{t("assets:form.name")}</Label>
                <Input
                  id={ids.name}
                  required
                  maxLength={200}
                  value={form.name}
                  placeholder={t("assets:form.namePlaceholder")}
                  onChange={(event) => set("name", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.code}>{t("assets:form.code")}</Label>
                <Input
                  id={ids.code}
                  required
                  maxLength={64}
                  value={form.code}
                  placeholder={t("assets:form.codePlaceholder")}
                  aria-describedby={`${ids.code}-hint`}
                  onChange={(event) => set("code", event.target.value)}
                />
                <p
                  id={`${ids.code}-hint`}
                  className="text-muted-foreground text-xs"
                >
                  {t("assets:form.codeHint")}
                </p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.parent}>{t("assets:form.parent")}</Label>
              <Select
                value={form.parentId}
                onValueChange={(value) => set("parentId", String(value))}
              >
                <SelectTrigger id={ids.parent} className="w-full">
                  <SelectValue>
                    {form.parentId === NO_PARENT
                      ? t("assets:form.noParent")
                      : (paths.get(form.parentId) ?? t("assets:form.noParent"))}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PARENT}>
                    {t("assets:form.noParent")}
                  </SelectItem>
                  {parents.map((parent) => (
                    <SelectItem key={parent.id} value={parent.id}>
                      {parent.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.ref}>{t("assets:form.externalRef")}</Label>
                <Input
                  id={ids.ref}
                  maxLength={200}
                  value={form.externalRef}
                  placeholder={t("assets:form.externalRefPlaceholder")}
                  onChange={(event) => set("externalRef", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.url}>{t("assets:form.externalUrl")}</Label>
                <Input
                  id={ids.url}
                  type="url"
                  maxLength={2000}
                  value={form.externalUrl}
                  placeholder="https://"
                  onChange={(event) => set("externalUrl", event.target.value)}
                />
              </div>
            </div>
            <fieldset className="space-y-2">
              <legend className="font-medium text-sm">
                {t("assets:form.properties")}
              </legend>
              {form.properties.map((property, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id
                <div key={index} className="flex items-center gap-2">
                  <Input
                    aria-label={t("assets:form.propertyName")}
                    placeholder={t("assets:form.propertyName")}
                    maxLength={80}
                    value={property.key}
                    onChange={(event) =>
                      set(
                        "properties",
                        form.properties.map((entry, at) =>
                          at === index
                            ? { ...entry, key: event.target.value }
                            : entry,
                        ),
                      )
                    }
                  />
                  <Input
                    aria-label={t("assets:form.propertyValue")}
                    placeholder={t("assets:form.propertyValue")}
                    maxLength={500}
                    value={property.value}
                    onChange={(event) =>
                      set(
                        "properties",
                        form.properties.map((entry, at) =>
                          at === index
                            ? { ...entry, value: event.target.value }
                            : entry,
                        ),
                      )
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("assets:form.removeProperty")}
                    onClick={() =>
                      set(
                        "properties",
                        form.properties.filter((_, at) => at !== index),
                      )
                    }
                  >
                    <X />
                  </Button>
                </div>
              ))}
              {form.properties.length < MAX_PROPERTIES && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="gap-1"
                  onClick={() =>
                    set("properties", [
                      ...form.properties,
                      { key: "", value: "" },
                    ])
                  }
                >
                  <Plus className="size-3" />
                  {t("assets:form.addProperty")}
                </Button>
              )}
            </fieldset>
            {(projects?.length ?? 0) > 0 && (
              <fieldset className="space-y-2">
                <legend className="font-medium text-sm">
                  {t("assets:form.projects")}
                </legend>
                <p className="text-muted-foreground text-xs">
                  {t("assets:form.projectsHint")}
                </p>
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
                  {projects?.map((project) => (
                    // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                    <label
                      key={project.id}
                      className="flex min-h-9 items-center gap-2 text-sm"
                    >
                      <Checkbox
                        checked={form.projectIds.includes(project.id)}
                        onCheckedChange={(checked) =>
                          set(
                            "projectIds",
                            checked === true
                              ? [...form.projectIds, project.id]
                              : form.projectIds.filter(
                                  (id) => id !== project.id,
                                ),
                          )
                        }
                      />
                      <span className="min-w-0 truncate">{project.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={ids.notes}>{t("assets:form.notes")}</Label>
              <Textarea
                id={ids.notes}
                maxLength={10000}
                value={form.notes}
                onChange={(event) => set("notes", event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {asset ? t("assets:form.save") : t("assets:form.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
