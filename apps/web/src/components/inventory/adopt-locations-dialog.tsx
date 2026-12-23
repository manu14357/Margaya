import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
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
import { useAdoptLocations } from "@/hooks/mutations/inventory/use-stock-mutations";
import { useAdoptableLocations } from "@/hooks/queries/inventory/use-stock";
import { toast } from "@/lib/toast";
import { FormField, useFormSite } from "./document-fields";
import { SitePicker } from "./pickers";

/** Lets locations that are already in the asset register hold stock. */
export function AdoptLocationsDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [site, setSite] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSite(null);
      setText("");
      setChosen(new Set());
      setError(null);
    }
  }
  const { siteId } = useFormSite(workspaceId, site);
  const offered = useAdoptableLocations(
    workspaceId,
    useDeferredValue(text.trim()),
    open,
  );
  const adopt = useAdoptLocations(workspaceId);
  const rows = offered.data?.locations ?? [];
  const all = rows.length > 0 && rows.every((row) => chosen.has(row.id));

  const toggle = (id: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const save = () => {
    if (!siteId) {
      setError(t("inventory:locations.form.siteMissing"));
      return;
    }
    adopt.mutate(
      { siteId, registerItemIds: [...chosen] },
      {
        onSuccess: ({ added }) => {
          toast.success(t("inventory:locations.adopt.done", { count: added }));
          onOpenChange(false);
        },
        onError: (caught) =>
          setError(errorText(caught, t("inventory:locations.adopt.failed"))),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("inventory:locations.adopt.title")}</DialogTitle>
          <DialogDescription>
            {t("inventory:locations.adopt.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <FormField id="adopt-site" label={t("inventory:locations.form.site")}>
            <SitePicker
              id="adopt-site"
              workspaceId={workspaceId}
              value={siteId}
              onChange={setSite}
            />
          </FormField>
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Input
                type="search"
                value={text}
                maxLength={200}
                placeholder={t("inventory:locations.search")}
                aria-label={t("inventory:locations.search")}
                onChange={(event) => setText(event.target.value)}
              />
              {rows.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setChosen((current) => {
                      const next = new Set(current);
                      for (const row of rows) {
                        if (all) next.delete(row.id);
                        else next.add(row.id);
                      }
                      return next;
                    })
                  }
                >
                  {all
                    ? t("common:qr.sheet.selectNone")
                    : t("common:qr.sheet.selectAll")}
                </Button>
              )}
            </div>
            {offered.isPending ? (
              <RowsSkeleton rows={3} />
            ) : offered.isError ? (
              <LoadError onRetry={() => void offered.refetch()} />
            ) : rows.length === 0 ? (
              <p className="rounded-md border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
                {text.trim()
                  ? t("inventory:pickers.bin.noMatch")
                  : t("inventory:locations.adopt.empty")}
              </p>
            ) : (
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border p-2">
                {rows.map((row) => (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                  <label
                    key={row.id}
                    className="flex min-h-9 items-center gap-2 text-sm"
                  >
                    <Checkbox
                      checked={chosen.has(row.id)}
                      onCheckedChange={(checked) =>
                        toggle(row.id, checked === true)
                      }
                    />
                    <span className="shrink-0 font-mono text-xs">
                      {row.code}
                    </span>
                    <span className="min-w-0 truncate">{row.name}</span>
                    {row.path && (
                      <span className="min-w-0 truncate text-muted-foreground text-xs">
                        {row.path}
                      </span>
                    )}
                  </label>
                ))}
              </div>
            )}
            {offered.data?.truncated && (
              <p className="text-muted-foreground text-xs">
                {t("inventory:locations.adopt.truncated")}
              </p>
            )}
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
          <Button
            loading={adopt.isPending}
            disabled={chosen.size === 0}
            onClick={save}
          >
            {t("inventory:locations.adopt.run", { count: chosen.size })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
