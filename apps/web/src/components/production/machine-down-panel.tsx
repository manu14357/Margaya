import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { submissionKey } from "@/components/inventory/count-errors";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMarkMachineDown } from "@/hooks/mutations/production/use-floor-mutations";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { BIG_BUTTON } from "./floor-ui";

/**
 * "The machine is down": a few words on what is wrong, and maintenance is
 * told. The floor and the plan stop sending work there until it is fixed.
 */
export function MachineDownPanel({
  workspaceId,
  workCenterId,
  name,
  onClose,
}: {
  workspaceId: string;
  workCenterId: string;
  name: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [note, setNote] = useState("");
  const mark = useMarkMachineDown(workspaceId);
  // One key per panel: a second tap or a retry raises nothing new.
  const key = useRef(submissionKey());

  const send = () =>
    mark.mutate(
      { workCenterId, note: note.trim(), key: key.current },
      {
        onSuccess: (answer) => {
          toast.success(
            answer.alreadyDown
              ? t("production:floor.down.already", { name })
              : t("production:floor.down.done", { name }),
          );
          onClose();
        },
        onError: (caught) =>
          toast.error(
            caught instanceof HttpError && caught.status === 409
              ? t("production:floor.down.noProject")
              : t("production:floor.down.failed"),
          ),
      },
    );

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      <div>
        <h3 id={`${id}-title`} className="font-semibold text-lg">
          {t("production:floor.down.title", { name })}
        </h3>
        <p className="text-base text-muted-foreground">
          {t("production:floor.down.hint")}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-note`} className="text-base">
          {t("production:floor.down.note")}
        </Label>
        <Textarea
          id={`${id}-note`}
          value={note}
          maxLength={500}
          className="min-h-20 text-base"
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button
          variant="destructive"
          className={BIG_BUTTON}
          disabled={!note.trim()}
          loading={mark.isPending}
          onClick={send}
        >
          {t("production:floor.down.send")}
        </Button>
        <Button variant="outline" className={BIG_BUTTON} onClick={onClose}>
          {t("common:actions.cancel")}
        </Button>
      </div>
    </section>
  );
}
