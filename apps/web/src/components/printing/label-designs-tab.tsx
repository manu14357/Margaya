import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Plus, Tags } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsSection,
} from "@/components/settings-layout";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { LabelKind, LabelKindInfo } from "@/fetchers/printing/printing";
import { useCreateLabelTemplate } from "@/hooks/mutations/printing/use-printing-mutations";
import { useLabelTemplates } from "@/hooks/queries/printing/use-printing";
import { toast } from "@/lib/toast";
import { KIND_KEYS } from "./printing-labels";

/** Common label stock sizes, in millimetres. */
export const LABEL_SIZES = [
  { w: 100, h: 50 },
  { w: 100, h: 150 },
  { w: 57, h: 32 },
  { w: 50, h: 25 },
  { w: 102, h: 76 },
] as const;

/** The label designs of the workspace, by kind. */
export function LabelDesignsTab({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const templates = useLabelTemplates(workspaceId);
  const [creating, setCreating] = useState(false);
  const list = templates.data?.templates ?? [];
  const kinds = (templates.data?.kinds ?? []).filter((kind) => kind.available);

  return (
    <SettingsSection
      title={t("printing:labels.title")}
      description={t("printing:labels.description")}
      actions={
        canManage && list.length > 0 ? (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden />
            {t("printing:labels.new")}
          </Button>
        ) : null
      }
    >
      {templates.isPending ? (
        <SettingsGroup>
          <SettingsGroupMessage>{t("printing:loading")}</SettingsGroupMessage>
        </SettingsGroup>
      ) : templates.isError ? (
        <SettingsGroup>
          <SettingsGroupMessage tone="error">
            {t("printing:loadFailed")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : list.length === 0 ? (
        <SettingsEmptyState
          icon={<Tags />}
          title={t("printing:labels.empty")}
          description={t("printing:labels.emptyHint")}
          action={
            canManage ? (
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus aria-hidden />
                {t("printing:labels.new")}
              </Button>
            ) : null
          }
        />
      ) : (
        <SettingsGroup>
          {list.map((template) => (
            <Link
              key={template.id}
              to="/dashboard/settings/workspace/printing/labels/$templateId"
              params={{ templateId: template.id }}
              className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {template.name}
                  {template.isDefault && (
                    <Badge variant="secondary">
                      {t("printing:labels.default")}
                    </Badge>
                  )}
                </p>
                <p className="text-muted-foreground text-xs">
                  {t(KIND_KEYS[template.kind])} ·{" "}
                  {t("printing:labels.size", {
                    w: template.widthMm,
                    h: template.heightMm,
                  })}
                </p>
              </div>
              <ChevronRight
                className="size-4 text-muted-foreground"
                aria-hidden
              />
            </Link>
          ))}
        </SettingsGroup>
      )}
      {creating && (
        <NewDesignDialog
          workspaceId={workspaceId}
          kinds={kinds}
          onClose={() => setCreating(false)}
        />
      )}
    </SettingsSection>
  );
}

function NewDesignDialog({
  workspaceId,
  kinds,
  onClose,
}: {
  workspaceId: string;
  kinds: LabelKindInfo[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateLabelTemplate(workspaceId);
  const [kind, setKind] = useState<LabelKind>(kinds[0]?.kind ?? "item");
  const [name, setName] = useState("");
  const [size, setSize] = useState("0");
  const ids = { name: useId(), kind: useId(), size: useId() };
  const chosen = LABEL_SIZES[Number(size)] ?? LABEL_SIZES[0];
  const sizeLabel = (entry: { w: number; h: number }) =>
    t("printing:labels.size", { w: entry.w, h: entry.h });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      {
        name: name.trim() || t(KIND_KEYS[kind]),
        kind,
        widthMm: chosen.w,
        heightMm: chosen.h,
      },
      {
        onSuccess: (template) => {
          onClose();
          void navigate({
            to: "/dashboard/settings/workspace/printing/labels/$templateId",
            params: { templateId: template.id },
          });
        },
        onError: () => toast.error(t("printing:saveFailed")),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("printing:labels.newTitle")}</DialogTitle>
            <DialogDescription>
              {t("printing:labels.newDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.kind}>{t("printing:labels.kind")}</Label>
              <Select
                value={kind}
                onValueChange={(value) => {
                  const next = kinds.find((entry) => entry.kind === value);
                  if (next) setKind(next.kind);
                }}
              >
                <SelectTrigger id={ids.kind} className="w-full">
                  <SelectValue>{t(KIND_KEYS[kind])}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {kinds.map((entry) => (
                    <SelectItem key={entry.kind} value={entry.kind}>
                      {t(KIND_KEYS[entry.kind])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>{t("printing:labels.name")}</Label>
              <Input
                id={ids.name}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t(KIND_KEYS[kind])}
                maxLength={80}
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.size}>{t("printing:labels.stock")}</Label>
              <Select
                value={size}
                onValueChange={(value) => setSize(String(value))}
              >
                <SelectTrigger id={ids.size} className="w-full">
                  <SelectValue>{sizeLabel(chosen)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {LABEL_SIZES.map((entry, index) => (
                    <SelectItem
                      key={`${entry.w}x${entry.h}`}
                      value={String(index)}
                    >
                      {sizeLabel(entry)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">
                {t("printing:labels.stockHint")}
              </p>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("printing:cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending}
              disabled={kinds.length === 0}
            >
              {t("printing:labels.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
