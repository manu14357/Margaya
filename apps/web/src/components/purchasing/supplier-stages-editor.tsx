import {
  ArrowDown,
  ArrowUp,
  Check,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { UpdatePurchasingSettingsInput } from "@/fetchers/purchasing/requests";
import { toast } from "@/lib/toast";
import { usePurchasingError } from "./supplier-ui";

const MAX_STAGES = 30;
const MAX_NAME = 60;

/**
 * The workspace's own supplier stages. Every step saves at once: a rename
 * takes the suppliers in that stage along, a removed stage is cleared.
 */
export function SupplierStagesEditor({
  stages,
  pending,
  onSave,
}: {
  stages: readonly string[];
  pending: boolean;
  onSave: (input: UpdatePurchasingSettingsInput) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const explain = usePurchasingError();
  const [adding, setAdding] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);

  const taken = (value: string, except?: string) =>
    stages.some(
      (stage) =>
        stage !== except && stage.toLowerCase() === value.trim().toLowerCase(),
    );

  const save = async (input: UpdatePurchasingSettingsInput) => {
    try {
      await onSave(input);
      return true;
    } catch (caught) {
      toast.error(explain(caught, t("purchasing:settings.saveError")));
      return false;
    }
  };

  const add = async () => {
    const stage = adding.trim();
    if (!stage || taken(stage)) return;
    if (await save({ supplierStages: [...stages, stage] })) setAdding("");
  };

  const rename = async () => {
    const next = name.trim();
    if (renaming === null || !next || taken(next, renaming)) return;
    const done =
      next === renaming ||
      (await save({
        supplierStages: stages.map((stage) =>
          stage === renaming ? next : stage,
        ),
        renamedStages: { [renaming]: next },
      }));
    if (done) setRenaming(null);
  };

  const move = (index: number, by: -1 | 1) => {
    const next = [...stages];
    const [stage] = next.splice(index, 1);
    if (stage === undefined) return;
    next.splice(index + by, 0, stage);
    void save({ supplierStages: next });
  };

  const icon = "size-8 text-muted-foreground";

  return (
    <div className="w-full space-y-2">
      {stages.length > 0 && (
        <ul className="divide-y divide-border/60 rounded-md border border-border">
          {stages.map((stage, index) => (
            <li
              key={stage}
              className="flex min-h-10 items-center gap-1 px-2 py-1 pointer-coarse:min-h-11"
            >
              {renaming === stage ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void rename();
                  }}
                >
                  <Input
                    autoFocus
                    size="sm"
                    value={name}
                    maxLength={MAX_NAME}
                    aria-label={t("purchasing:settings.stages.nameOf", {
                      stage,
                    })}
                    aria-invalid={taken(name, stage) || undefined}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={(event) =>
                      event.key === "Escape" && setRenaming(null)
                    }
                  />
                  <Button
                    type="submit"
                    variant="ghost"
                    size="icon-sm"
                    className={icon}
                    disabled={pending || !name.trim() || taken(name, stage)}
                    aria-label={t("purchasing:suppliers.form.save")}
                  >
                    <Check aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className={icon}
                    aria-label={t("common:actions.cancel")}
                    onClick={() => setRenaming(null)}
                  >
                    <X aria-hidden />
                  </Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 break-words px-1 text-sm">
                    {stage}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={icon}
                    disabled={pending || index === 0}
                    aria-label={t("purchasing:settings.stages.up", { stage })}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={icon}
                    disabled={pending || index === stages.length - 1}
                    aria-label={t("purchasing:settings.stages.down", { stage })}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={icon}
                    disabled={pending}
                    aria-label={t("purchasing:settings.stages.rename", {
                      stage,
                    })}
                    onClick={() => {
                      setName(stage);
                      setRenaming(stage);
                    }}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={icon}
                    disabled={pending}
                    aria-label={t("purchasing:settings.stages.remove", {
                      stage,
                    })}
                    onClick={() => setRemoving(stage)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {stages.length < MAX_STAGES && (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <Input
            className="sm:max-w-64"
            value={adding}
            maxLength={MAX_NAME}
            placeholder={t("purchasing:settings.stages.example")}
            aria-label={t("purchasing:settings.stages.newName")}
            aria-invalid={(adding.trim() && taken(adding)) || undefined}
            onChange={(event) => setAdding(event.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={pending || !adding.trim() || taken(adding)}
          >
            <Plus aria-hidden />
            {t("purchasing:settings.stages.add")}
          </Button>
        </form>
      )}
      <ConfirmDelete
        name={removing ?? ""}
        description={t("purchasing:settings.stages.removeHint")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={pending}
        onConfirm={() =>
          void save({
            supplierStages: stages.filter((stage) => stage !== removing),
          }).then((done) => done && setRemoving(null))
        }
      />
    </div>
  );
}
