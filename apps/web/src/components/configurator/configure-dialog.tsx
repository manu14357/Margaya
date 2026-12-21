import { useDeferredValue, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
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
import type {
  Answers,
  ItemConfiguration,
} from "@/fetchers/configurator/configurator";
import {
  useConfigurationPreview,
  useConfiguratorFamily,
} from "@/hooks/queries/configurator/use-configurator";
import {
  AnswerForm,
  ConfigurationResult,
  initialAnswers,
  toAnswers,
} from "./configurator-ui";

/**
 * Answers for a configurable item on a draft work order or quote line. The
 * result shows as the answers change; Apply saves it (the same answers
 * reuse the saved configuration) and hands back the answers.
 */
export function ConfigureDialog({
  workspaceId,
  itemId,
  title,
  description,
  current,
  open,
  onOpenChange,
  onApply,
  pending,
  error,
}: {
  workspaceId: string;
  itemId: string;
  title: string;
  description: string;
  current?: ItemConfiguration | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (answers: Answers) => void;
  pending?: boolean;
  error?: string | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const family = useConfiguratorFamily(workspaceId, itemId, open);
  const [draft, setDraft] = useState<ReturnType<typeof initialAnswers> | null>(
    null,
  );
  const parameters = family.data?.parameters ?? [];
  const values = draft ?? initialAnswers(parameters, current?.answers);
  const answers = useDeferredValue(toAnswers(parameters, values));
  const preview = useConfigurationPreview(
    workspaceId,
    itemId,
    answers,
    open && Boolean(family.data?.configurable),
  );
  const blocked =
    (preview.data?.problems.length ?? 0) > 0 || !family.data?.method;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-5">
          {family.isPending ? (
            <RowsSkeleton rows={3} />
          ) : family.isError ? (
            <LoadError onRetry={() => void family.refetch()} />
          ) : !family.data.configurable ? (
            <p className="text-muted-foreground text-sm">
              {t("configurator:configure.notConfigurable")}
            </p>
          ) : (
            <>
              <AnswerForm
                idPrefix={id}
                family={family.data}
                allowed={preview.data?.allowed}
                draft={values}
                onChange={setDraft}
                disabled={pending}
              />
              {!family.data.method && (
                <p role="alert" className="text-destructive-foreground text-sm">
                  {t("configurator:configure.noMethod")}
                </p>
              )}
              {preview.data && (
                <section
                  aria-label={t("configurator:configure.result")}
                  className="rounded-md border border-border bg-muted/30 p-3"
                >
                  <ConfigurationResult result={preview.data} />
                </section>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-destructive-foreground text-sm">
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
            type="button"
            loading={pending}
            disabled={!family.data?.configurable || blocked}
            onClick={() => onApply(toAnswers(parameters, values))}
          >
            {t("configurator:configure.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
