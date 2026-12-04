import { Mail, MailX } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSetIntakeReporterNote } from "@/hooks/mutations/intake/use-set-intake-reporter-note";
import { toast } from "@/lib/toast";
import type { IntakeItem } from "@/types/intake";

const MAX_NOTE = 1_000;

/**
 * A request-form report's reporter: whether they get status emails, and the
 * note their private status link shows. Only for reports with that link.
 */
export default function IntakeReporterPanel({
  item,
  canTriage,
}: {
  item: IntakeItem;
  canTriage: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const saved = item.reporter?.note ?? "";
  const [note, setNote] = useState(saved);
  const save = useSetIntakeReporterNote();

  useEffect(() => setNote(saved), [saved]);

  if (!item.reporter) return null;
  const Icon = item.reporter.updates ? Mail : MailX;

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-2 rounded-md border p-3"
    >
      <h3 id={`${id}-title`} className="font-medium text-sm">
        {t("intake:reporter.title")}
      </h3>
      <p className="flex items-start gap-2 text-muted-foreground text-xs">
        <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        {item.reporter.updates
          ? t("intake:reporter.updatesOn")
          : t("intake:reporter.updatesOff")}
      </p>
      {canTriage ? (
        <div className="space-y-1.5">
          <Label htmlFor={id}>{t("intake:reporter.note")}</Label>
          <Textarea
            id={id}
            rows={2}
            maxLength={MAX_NOTE}
            value={note}
            aria-describedby={`${id}-hint`}
            onChange={(event) => setNote(event.target.value)}
          />
          <p id={`${id}-hint`} className="text-muted-foreground text-xs">
            {t("intake:reporter.noteHintLinkOnly")}
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={note.trim() === saved.trim()}
            loading={save.isPending}
            onClick={() =>
              save.mutate(
                { id: item.id, note },
                {
                  onSuccess: () => toast.success(t("intake:reporter.saved")),
                  onError: () => toast.error(t("intake:reporter.saveError")),
                },
              )
            }
          >
            {t("intake:reporter.save")}
          </Button>
        </div>
      ) : (
        item.reporter.note && (
          <p className="whitespace-pre-line text-sm">{item.reporter.note}</p>
        )
      )}
    </section>
  );
}
