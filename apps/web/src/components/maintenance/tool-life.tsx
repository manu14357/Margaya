import { Link } from "@tanstack/react-router";
import { Hash, RotateCcw, ShieldAlert, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import type {
  ToolDetail,
  ToolLife,
  ToolLifeEntry,
} from "@/fetchers/tool/tools";
import {
  useOverrideToolLife,
  useRecordToolUses,
  useResetToolLife,
} from "@/hooks/mutations/tool/use-tool-mutations";
import { formatWhen } from "@/lib/maintenance/datetime";
import { toast } from "@/lib/toast";
import {
  errorText,
  MetaLine,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "./maintenance-common";

// Tool life: how many uses a cutter or die has had against its limit, the
// state badge, the section on the tool page and its three dialogs.

const LINK =
  "rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Shown only when the tool's life needs attention. */
export function ToolLifeBadge({ life }: { life: ToolLife }) {
  const { t } = useTranslation();
  if (life.state === "due") {
    return (
      <Badge variant="outline" className="gap-1.5 font-medium">
        <span
          aria-hidden
          className="size-1.5 rounded-full bg-(--priority-medium)"
        />
        {t("maintenance:tools.life.state.due")}
      </Badge>
    );
  }
  if (life.state === "spent") {
    return (
      <Badge variant="outline" className="gap-1 font-medium">
        <TriangleAlert
          aria-hidden
          className="size-3 text-(--priority-urgent)"
        />
        {t("maintenance:tools.life.state.spent")}
      </Badge>
    );
  }
  if (life.state === "overridden") {
    return (
      <Badge variant="outline" className="gap-1 font-medium">
        <ShieldAlert aria-hidden className="size-3 text-(--priority-high)" />
        {t("maintenance:tools.life.state.overridden")}
      </Badge>
    );
  }
  return null;
}

type Dialogs = "count" | "reset" | "override" | null;

export function ToolLifeSection({
  workspaceId,
  tool,
  canIssue,
  canUpdate,
  canReadOrders,
}: {
  workspaceId: string;
  tool: ToolDetail;
  canIssue: boolean;
  canUpdate: boolean;
  canReadOrders: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<Dialogs>(null);
  const life = tool.life;
  const when = (iso: string | null) => formatWhen(iso, i18n.language);
  const close = (next: boolean) => {
    if (!next) setOpen(null);
  };

  const actions = (
    <>
      {canIssue && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1"
          onClick={() => setOpen("count")}
        >
          <Hash className="size-3" aria-hidden />
          {t("maintenance:tools.life.count")}
        </Button>
      )}
      {canUpdate && life.state === "spent" && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1"
          onClick={() => setOpen("override")}
        >
          <ShieldAlert className="size-3" aria-hidden />
          {t("maintenance:tools.life.override")}
        </Button>
      )}
      {canUpdate && life.used > 0 && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1"
          onClick={() => setOpen("reset")}
        >
          <RotateCcw className="size-3" aria-hidden />
          {t("maintenance:tools.life.reset")}
        </Button>
      )}
    </>
  );

  const percent =
    life.limit !== null
      ? Math.min(100, Math.round((life.used / life.limit) * 100))
      : 0;

  return (
    <div data-tip="tool.life">
      <RecordSection
        id="tool-life"
        title={t("maintenance:tools.life.title")}
        actions={canIssue || canUpdate ? actions : undefined}
      >
        {life.limit === null && life.used === 0 && tool.lifeLog.length === 0 ? (
          <SectionEmpty>{t("maintenance:tools.life.empty")}</SectionEmpty>
        ) : (
          <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="font-medium text-sm tabular-nums">
                {life.limit !== null
                  ? t("maintenance:tools.life.usedOf", {
                      used: life.used.toLocaleString(i18n.language),
                      limit: life.limit.toLocaleString(i18n.language),
                    })
                  : t("maintenance:tools.life.usedNoLimit", {
                      used: life.used.toLocaleString(i18n.language),
                    })}
              </span>
              <ToolLifeBadge life={life} />
            </div>
            {life.limit !== null && (
              <Progress
                value={percent}
                aria-label={t("maintenance:tools.life.title")}
              />
            )}
            <MetaLine
              parts={[
                life.remaining !== null && life.remaining > 0
                  ? t("maintenance:tools.life.remaining", {
                      count: life.remaining,
                      formatted: life.remaining.toLocaleString(i18n.language),
                    })
                  : null,
                life.dueAt !== null && life.used < life.dueAt
                  ? t("maintenance:tools.life.noticeAt", {
                      count: life.dueAt,
                      formatted: life.dueAt.toLocaleString(i18n.language),
                    })
                  : null,
                life.limit === null
                  ? t("maintenance:tools.life.noLimit")
                  : null,
              ]}
            />
            {life.state === "spent" && (
              <p className="text-muted-foreground text-xs">
                {t("maintenance:tools.life.spentHint")}
              </p>
            )}
            {life.override && (
              <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
                {t("maintenance:tools.life.overrideReason", {
                  reason: life.override.reason,
                  when: when(life.override.at),
                })}
              </p>
            )}
          </div>
        )}
        {tool.lifeLog.length > 0 && (
          <SectionList>
            {tool.lifeLog.map((entry) => (
              <LifeEntryRow
                key={entry.id}
                workspaceId={workspaceId}
                entry={entry}
                canReadOrders={canReadOrders}
              />
            ))}
          </SectionList>
        )}
      </RecordSection>

      <CountUsesDialog
        tool={open === "count" ? tool : null}
        onOpenChange={close}
      />
      <ResetLifeDialog
        tool={open === "reset" ? tool : null}
        onOpenChange={close}
      />
      <OverrideLifeDialog
        tool={open === "override" ? tool : null}
        onOpenChange={close}
      />
    </div>
  );
}

function LifeEntryRow({
  workspaceId,
  entry,
  canReadOrders,
}: {
  workspaceId: string;
  entry: ToolLifeEntry;
  canReadOrders: boolean;
}) {
  const { t, i18n } = useTranslation();
  const n = (value: number) => value.toLocaleString(i18n.language);
  const title =
    entry.kind === "reset"
      ? t("maintenance:tools.life.entry.reset", { before: n(entry.quantity) })
      : entry.kind === "override"
        ? t("maintenance:tools.life.entry.override")
        : entry.quantity < 0
          ? t("maintenance:tools.life.entry.corrected", {
              count: -entry.quantity,
              formatted: n(-entry.quantity),
            })
          : t("maintenance:tools.life.entry.used", {
              count: entry.quantity,
              formatted: n(entry.quantity),
            });
  const order = entry.workOrder;
  return (
    <li className="flex min-w-0 flex-col gap-1 px-3 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 font-medium text-sm">{title}</span>
        {entry.kind !== "override" && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {t("maintenance:tools.life.entry.after", {
              used: n(entry.usedAfter),
            })}
          </span>
        )}
      </div>
      <MetaLine
        parts={[
          order ? (
            canReadOrders ? (
              <Link
                key="order"
                className={LINK}
                to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                params={{ workspaceId, orderId: order.id }}
              >
                {t("maintenance:tools.life.entry.fromOrder", {
                  number: order.number,
                })}
              </Link>
            ) : (
              t("maintenance:tools.life.entry.fromOrder", {
                number: order.number,
              })
            )
          ) : null,
          entry.by
            ? t("maintenance:tools.life.entry.by", {
                when: formatWhen(entry.createdAt, i18n.language),
                name: entry.by.name,
              })
            : formatWhen(entry.createdAt, i18n.language),
        ]}
      />
      {entry.note && (
        <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
          {entry.note}
        </p>
      )}
    </li>
  );
}

type LifeTool = Pick<ToolDetail, "id" | "number" | "name" | "life">;

/** Shared open/reset handling for the three small dialogs. */
function useDialogState(open: boolean) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setNote("");
      setError(null);
    }
  }
  return { note, setNote, error, setError };
}

export function CountUsesDialog({
  tool,
  onOpenChange,
}: {
  tool: LifeTool | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const record = useRecordToolUses();
  const open = tool !== null;
  const state = useDialogState(open);
  const [quantity, setQuantity] = useState("1");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setQuantity("1");
  }
  const parsed = Number(quantity);
  const valid =
    quantity.trim() !== "" && Number.isInteger(parsed) && parsed !== 0;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tool || !valid) return;
    state.setError(null);
    try {
      await record.mutateAsync({
        id: tool.id,
        quantity: parsed,
        note: state.note.trim() || null,
      });
      toast.success(
        t("maintenance:tools.life.counted", { number: tool.number }),
      );
      onOpenChange(false);
    } catch (caught) {
      state.setError(errorText(caught, t("maintenance:tools.life.countError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("maintenance:tools.life.countTitle", {
                name: tool?.name ?? "",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:tools.life.countDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${base}-quantity`}>
                {t("maintenance:tools.life.uses")}
              </Label>
              <Input
                id={`${base}-quantity`}
                type="number"
                inputMode="numeric"
                step={1}
                required
                value={quantity}
                aria-describedby={`${base}-quantity-hint`}
                onChange={(event) => setQuantity(event.target.value)}
              />
              <p
                id={`${base}-quantity-hint`}
                className="text-muted-foreground text-xs"
              >
                {t("maintenance:tools.life.usesHint")}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${base}-note`}>
                {t("maintenance:tools.note")}
              </Label>
              <Textarea
                id={`${base}-note`}
                maxLength={2000}
                value={state.note}
                onChange={(event) => state.setNote(event.target.value)}
              />
            </div>
            {state.error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {state.error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("maintenance:common.cancel")}
            </Button>
            <Button type="submit" disabled={!valid} loading={record.isPending}>
              {t("maintenance:tools.life.count")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ResetLifeDialog({
  tool,
  onOpenChange,
}: {
  tool: LifeTool | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const base = useId();
  const reset = useResetToolLife();
  const open = tool !== null;
  const state = useDialogState(open);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tool) return;
    state.setError(null);
    try {
      await reset.mutateAsync({
        id: tool.id,
        note: state.note.trim() || null,
      });
      toast.success(
        t("maintenance:tools.life.wasReset", { number: tool.number }),
      );
      onOpenChange(false);
    } catch (caught) {
      state.setError(errorText(caught, t("maintenance:tools.life.resetError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("maintenance:tools.life.resetTitle", {
                name: tool?.name ?? "",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:tools.life.resetDescription", {
                used: (tool?.life.used ?? 0).toLocaleString(i18n.language),
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${base}-note`}>
                {t("maintenance:tools.note")}
              </Label>
              <Textarea
                id={`${base}-note`}
                maxLength={2000}
                placeholder={t("maintenance:tools.life.resetPlaceholder")}
                value={state.note}
                onChange={(event) => state.setNote(event.target.value)}
              />
            </div>
            {state.error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {state.error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("maintenance:common.cancel")}
            </Button>
            <Button type="submit" loading={reset.isPending}>
              {t("maintenance:tools.life.reset")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function OverrideLifeDialog({
  tool,
  onOpenChange,
}: {
  tool: LifeTool | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const override = useOverrideToolLife();
  const open = tool !== null;
  const state = useDialogState(open);
  const reason = state.note.trim();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tool || !reason) return;
    state.setError(null);
    try {
      await override.mutateAsync({ id: tool.id, reason });
      toast.success(
        t("maintenance:tools.life.overridden", { number: tool.number }),
      );
      onOpenChange(false);
    } catch (caught) {
      state.setError(
        errorText(caught, t("maintenance:tools.life.overrideError")),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("maintenance:tools.life.overrideTitle", {
                name: tool?.name ?? "",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:tools.life.overrideDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${base}-reason`}>
                {t("maintenance:tools.life.reason")}
              </Label>
              <Textarea
                id={`${base}-reason`}
                required
                maxLength={2000}
                value={state.note}
                onChange={(event) => state.setNote(event.target.value)}
              />
            </div>
            {state.error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {state.error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("maintenance:common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!reason}
              loading={override.isPending}
            >
              {t("maintenance:tools.life.override")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
