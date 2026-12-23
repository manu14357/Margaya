import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImportMatch } from "@/components/ai-people/import-match";
import { ImportProblems } from "@/components/record-import/import-problems";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AssetImportResult } from "@/fetchers/asset-register/asset-register";
import { useImportAssets } from "@/hooks/mutations/asset-register/use-asset-mutations";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

const MAX_FILE_BYTES = 1024 * 1024;
const SAMPLE =
  "code,name,kind,parent_code,status,external_ref\nP1,Plant 1,location,,,\nP1-L2,Line 2,location,P1,,\nPR-04,Press 4,asset,P1-L2,in_service,EQ-10004";

/**
 * CSV import: the file is checked first and the result shown; importing
 * writes it only when every row is fine.
 */
export function AssetImportDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const ids = { file: useId(), text: useId() };
  const importAssets = useImportAssets(workspaceId);
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<AssetImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCsv("");
      setResult(null);
      setError(null);
    }
  }

  const run = async (dryRun: boolean) => {
    setError(null);
    try {
      const next = await importAssets.mutateAsync({ csv, dryRun });
      setResult(next);
      if (next.applied) {
        toast.success(
          t("assets:import.done", {
            created: next.created,
            updated: next.updated,
          }),
        );
        onOpenChange(false);
      }
    } catch (caught) {
      setError(
        caught instanceof HttpError && caught.message
          ? caught.message
          : t("assets:import.failed"),
      );
    }
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError(t("assets:import.tooLarge"));
      return;
    }
    setCsv(await file.text());
    setResult(null);
  };

  const ready = result && result.problemCount === 0 && !result.applied;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("assets:import.title")}</DialogTitle>
          <DialogDescription>
            {t("assets:import.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={ids.file}>{t("assets:import.file")}</Label>
            <input
              id={ids.file}
              type="file"
              accept=".csv,text/csv"
              className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-sm"
              onChange={(event) => void readFile(event.target.files?.[0])}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.text}>{t("assets:import.paste")}</Label>
            <Textarea
              id={ids.text}
              rows={6}
              value={csv}
              placeholder={SAMPLE}
              className="font-mono text-xs"
              onChange={(event) => {
                setCsv(event.target.value);
                setResult(null);
              }}
            />
            <p className="text-muted-foreground text-xs">
              {t("assets:import.columns")}
            </p>
          </div>
          <ImportMatch
            kind="assets"
            csv={csv}
            onApply={(next) => {
              setCsv(next);
              setResult(null);
              setError(null);
            }}
          />
          {result && (
            <div aria-live="polite" className="space-y-2 text-sm">
              {result.problemCount === 0 ? (
                <p>
                  {t("assets:import.ready", {
                    created: result.created,
                    updated: result.updated,
                  })}
                </p>
              ) : (
                <>
                  <p className="text-destructive-foreground">
                    {t("assets:import.problems", {
                      count: result.problemCount,
                    })}
                  </p>
                  <ImportProblems problems={result.problems} />
                </>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive-foreground text-sm">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          {ready ? (
            <Button
              loading={importAssets.isPending}
              onClick={() => void run(false)}
            >
              {t("assets:import.apply")}
            </Button>
          ) : (
            <Button
              disabled={!csv.trim()}
              loading={importAssets.isPending}
              onClick={() => void run(true)}
            >
              {t("assets:import.check")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
