import { Plus, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useSaveItemGtins } from "@/hooks/mutations/printing/use-printing-mutations";
import { useItemGtins } from "@/hooks/queries/printing/use-printing";
import { errorCode } from "@/lib/ai/schedules";
import { toast } from "@/lib/toast";

const ERROR_KEYS: Record<string, string> = {
  INVALID_GTIN: "printing:gtins.invalid",
  GTIN_TAKEN: "printing:gtins.taken",
  TOO_MANY_GTINS: "printing:gtins.tooMany",
};

/**
 * The GTINs an item goes by, one per pack level: a scanned GS1 label finds
 * the item by them, and its labels print them in their GS1 codes.
 */
export function ItemGtinsSection({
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
  const query = useItemGtins(workspaceId, itemId);
  const save = useSaveItemGtins(workspaceId, itemId);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const gtins = query.data?.gtins ?? [];

  // Nothing to show to someone who can't add one.
  if (query.data && gtins.length === 0 && !canEdit) return null;

  const store = (next: string[], onDone?: () => void) =>
    save.mutate(next, {
      onSuccess: () => {
        setError(null);
        onDone?.();
      },
      onError: (caught) => {
        const key = ERROR_KEYS[errorCode(caught) ?? ""];
        if (key) setError(t(key));
        else toast.error(t("printing:gtins.saveFailed"));
      },
    });

  const add = (event: FormEvent) => {
    event.preventDefault();
    const value = text.replace(/\s+/g, "");
    if (!value) return;
    store([...gtins, value], () => {
      setText("");
      setAdding(false);
    });
  };

  return (
    <RecordSection
      id={`${id}-title`}
      title={t("printing:gtins.title")}
      actions={
        canEdit &&
        !adding && (
          <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t("printing:gtins.add")}
          </Button>
        )
      }
    >
      {query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Skeleton className="h-8 w-full" />
      ) : gtins.length === 0 && !adding ? (
        <SectionEmpty>{t("printing:gtins.empty")}</SectionEmpty>
      ) : (
        gtins.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {gtins.map((gtin) => (
              <li key={gtin}>
                <Badge
                  variant="outline"
                  className="gap-1 font-mono font-normal"
                >
                  {gtin}
                  {canEdit && (
                    <button
                      type="button"
                      className="-me-1 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
                      aria-label={t("printing:gtins.remove", { gtin })}
                      disabled={save.isPending}
                      onClick={() =>
                        store(gtins.filter((entry) => entry !== gtin))
                      }
                    >
                      <X aria-hidden className="size-3" />
                    </button>
                  )}
                </Badge>
              </li>
            ))}
          </ul>
        )
      )}
      {adding && (
        <form onSubmit={add} className="flex flex-wrap items-start gap-2">
          <Input
            id={`${id}-gtin`}
            aria-label={t("printing:gtins.label")}
            value={text}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            maxLength={20}
            placeholder={t("printing:gtins.placeholder")}
            className="w-56 font-mono"
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" size="sm" loading={save.isPending}>
            {t("printing:save")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setAdding(false);
              setText("");
              setError(null);
            }}
          >
            {t("printing:cancel")}
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      )}
    </RecordSection>
  );
}
