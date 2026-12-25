import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { FileText, Sparkles, Trash2 } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FormError } from "@/components/purchasing/supplier-ui";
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
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { getAiAvailability } from "@/fetchers/ai/ai";
import type { DocumentReadingKind } from "@/fetchers/ai-extract/readings";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import {
  useDeleteReading,
  useStartReading,
} from "@/hooks/mutations/ai-extract/use-reading-mutations";
import { aiKeys } from "@/hooks/queries/ai/use-ai";
import { useUnfinishedReadings } from "@/hooks/queries/ai-extract/use-readings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatRelativeTime } from "@/lib/format";
import { isSharedDeviceMode } from "@/lib/shared-device";
import { toast } from "@/lib/toast";
import { useReadingError } from "./reading-error";
import { isReadableFile, KINDS, kindsForRecord } from "./reading-form";
import { ReadingProgress } from "./reading-progress";

const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPT = ".pdf,application/pdf,image/png,image/jpeg,image/webp";

/** The kinds this person may read here: AI on for the app, and the right. */
export function useReadableKinds(
  workspaceId: string,
  kinds: readonly DocumentReadingKind[],
): DocumentReadingKind[] {
  // The workspace-wide answer the other AI buttons share, asked by id.
  const ai = useQuery({
    queryKey: aiKeys.availability(workspaceId, null),
    queryFn: () => getAiAvailability(workspaceId),
    enabled: Boolean(workspaceId) && !isSharedDeviceMode(),
    staleTime: 60_000,
    retry: false,
  });
  const can = useWorkspacePermission();
  if (ai.data?.available !== true) return [];
  const allowed: Record<DocumentReadingKind, boolean> = {
    supplier_bill: can.canCreateSupplierBills(),
    supplier_quote: can.canCreateRfqs(),
    customer_request: can.canCreateSalesQuotes(),
    customer_order: can.canCreateSalesOrders(),
    certificate: can.canUpdateLots(),
    packing_slip: can.canReadStock() && can.canMoveStock(),
  };
  return kinds.filter(
    (kind) =>
      allowed[kind] && !ai.data?.disabledApps?.includes(KINDS[kind].app),
  );
}

function useOpenReview(workspaceId: string) {
  const navigate = useNavigate();
  return ({ id, kind }: { id: string; kind: DocumentReadingKind }) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/read-document/$readingId",
      params: { workspaceId, readingId: id },
      search: { app: KINDS[kind].app },
    });
}

/**
 * One small AI button on a list page. Nothing is read until a file is
 * picked, and nothing is made until the person checks it.
 */
export function ReadDocumentButton({
  workspaceId,
  kind,
}: {
  workspaceId: string;
  kind: DocumentReadingKind;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [readable] = useReadableKinds(workspaceId, [kind]);
  if (!readable) return null;
  const label = t("ai:extract.entry.button");
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        className="gap-1"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
        data-testid="read-document-button"
      >
        <Sparkles aria-hidden className="size-3" />
        <span className="hidden sm:inline">{label}</span>
      </Button>
      {open && (
        <ReadDocumentDialog
          workspaceId={workspaceId}
          kind={kind}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ReadDocumentDialog({
  workspaceId,
  kind,
  onClose,
}: {
  workspaceId: string;
  kind: DocumentReadingKind;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const problemOf = useReadingError();
  const inputRef = useRef<HTMLInputElement>(null);
  const start = useStartReading(workspaceId);
  const unfinished = useUnfinishedReadings(workspaceId);
  const remove = useDeleteReading(workspaceId);
  const openReview = useOpenReview(workspaceId);
  const waiting = (unfinished.data?.readings ?? []).filter(
    (reading) => reading.kind === kind,
  );

  const [tooLarge, setTooLarge] = useState(false);
  const [started, setStarted] = useState<string | null>(null);
  const pick = (file: File | undefined) => {
    if (!file) return;
    // Not sent to be refused: the server takes no more either.
    setTooLarge(file.size > MAX_BYTES);
    if (file.size > MAX_BYTES) {
      start.reset();
      return;
    }
    setStarted(null);
    start.mutate(
      { kind, file, onStarted: setStarted },
      {
        onSuccess: ({ reading, readError }) => {
          if (readError) {
            toast.error(problemOf(readError, t("ai:extract.entry.readFailed")));
          }
          onClose();
          openReview(reading);
        },
      },
    );
  };

  return (
    // Closing does not stop the reading: a long document may take minutes,
    // and it waits under "Not finished yet".
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("ai:extract.entry.title")}</DialogTitle>
          <DialogDescription>
            {t(`ai:extract.entry.description.${kind}`)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            hidden
            data-testid="read-document-input"
            onChange={(event) => {
              const [file] = Array.from(event.target.files ?? []);
              event.target.value = "";
              pick(file);
            }}
          />
          {start.isPending ? (
            <div className="rounded-lg border bg-card px-3 py-4">
              <ReadingProgress workspaceId={workspaceId} readingId={started} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                pick(event.dataTransfer.files[0]);
              }}
              className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed bg-card px-4 py-6 text-center outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <FileText aria-hidden className="size-5 text-muted-foreground" />
              <span className="font-medium text-sm">
                {t("ai:extract.entry.choose")}
              </span>
              <span className="text-muted-foreground text-xs">
                {t("ai:extract.entry.limits")}
              </span>
            </button>
          )}
          <FormError>
            {tooLarge
              ? t("ai:extract.entry.tooLarge")
              : start.error
                ? problemOf(start.error, t("ai:extract.entry.uploadFailed"))
                : null}
          </FormError>
          {waiting.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="font-medium text-muted-foreground text-xs">
                {t("ai:extract.entry.unfinished")}
              </h3>
              <ul className="divide-y rounded-lg border bg-card">
                {waiting.map((reading) => (
                  <li
                    key={reading.id}
                    className="flex min-w-0 items-center gap-2 px-3 py-1.5"
                  >
                    <Link
                      to="/dashboard/workspace/$workspaceId/read-document/$readingId"
                      params={{ workspaceId, readingId: reading.id }}
                      search={{ app: KINDS[reading.kind].app }}
                      className="min-w-0 flex-1 truncate text-sm underline-offset-4 hover:underline"
                    >
                      {reading.fileName}
                    </Link>
                    <span className="shrink-0 text-muted-foreground text-xs">
                      {formatRelativeTime(reading.updatedAt)}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("ai:extract.entry.remove", {
                        name: reading.fileName,
                      })}
                      title={t("ai:extract.entry.remove", {
                        name: reading.fileName,
                      })}
                      loading={
                        remove.isPending && remove.variables === reading.id
                      }
                      onClick={() => remove.mutate(reading.id)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("ai:extract.entry.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type RecordFileReading = {
  /** "Read with AI" for a file, or null when it can't be read here. */
  actionFor: (file: RecordFile) => {
    label: string;
    icon: typeof Sparkles;
    onSelect: () => void;
  } | null;
  dialog: ReactNode;
};

const NO_READING: RecordFileReading = { actionFor: () => null, dialog: null };

/**
 * "Read with AI" on a record's files. Records whose files can't become a
 * draft get nothing, and ask nothing of the server.
 */
export function RecordFileReader({
  workspaceId,
  recordType,
  children,
}: {
  workspaceId: string;
  recordType: string;
  children: (reading: RecordFileReading) => ReactNode;
}) {
  const kinds = kindsForRecord(recordType);
  if (kinds.length === 0) return children(NO_READING);
  return (
    <ActiveReader workspaceId={workspaceId} kinds={kinds}>
      {children}
    </ActiveReader>
  );
}

function ActiveReader({
  workspaceId,
  kinds,
  children,
}: {
  workspaceId: string;
  kinds: DocumentReadingKind[];
  children: (reading: RecordFileReading) => ReactNode;
}) {
  const { t } = useTranslation();
  const readable = useReadableKinds(workspaceId, kinds);
  const [file, setFile] = useState<RecordFile | null>(null);
  return children({
    actionFor: (target) =>
      readable.length > 0 && isReadableFile(target)
        ? {
            label: t("ai:extract.file.action"),
            icon: Sparkles,
            onSelect: () => setFile(target),
          }
        : null,
    dialog: file && (
      <ReadFileDialog
        key={file.id}
        workspaceId={workspaceId}
        file={file}
        kinds={readable}
        onClose={() => setFile(null)}
      />
    ),
  });
}

/** Asks which kind of document the file is, then reads it. */
function ReadFileDialog({
  workspaceId,
  file,
  kinds,
  onClose,
}: {
  workspaceId: string;
  file: RecordFile;
  kinds: DocumentReadingKind[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const problemOf = useReadingError();
  const [kind, setKind] = useState<DocumentReadingKind | null>(null);
  const start = useStartReading(workspaceId);
  const openReview = useOpenReview(workspaceId);
  const chosen = kind ?? kinds[0] ?? null;

  const [started, setStarted] = useState<string | null>(null);
  const read = () => {
    if (!chosen) return;
    setStarted(null);
    start.mutate(
      { kind: chosen, fileId: file.id, onStarted: setStarted },
      {
        onSuccess: ({ reading, readError }) => {
          if (readError) {
            toast.error(problemOf(readError, t("ai:extract.entry.readFailed")));
          }
          onClose();
          openReview(reading);
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("ai:extract.file.title")}</DialogTitle>
          <DialogDescription>
            {t("ai:extract.file.description", { name: file.fileName })}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          {kinds.length > 1 && (
            <RadioGroup
              value={chosen}
              onValueChange={(value) => setKind(value as DocumentReadingKind)}
              aria-label={t("ai:extract.file.kind")}
              className="gap-2"
            >
              {kinds.map((option) => (
                <Label
                  key={option}
                  className="flex cursor-pointer items-center gap-2 font-normal"
                >
                  <Radio value={option} />
                  {t(`ai:extract.kind.${option}`)}
                </Label>
              ))}
            </RadioGroup>
          )}
          {start.isPending && (
            <ReadingProgress workspaceId={workspaceId} readingId={started} />
          )}
          <FormError>
            {start.error
              ? problemOf(start.error, t("ai:extract.entry.uploadFailed"))
              : null}
          </FormError>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("ai:extract.entry.cancel")}
          </Button>
          <Button loading={start.isPending} disabled={!chosen} onClick={read}>
            <Sparkles aria-hidden />
            {t("ai:extract.file.read")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
