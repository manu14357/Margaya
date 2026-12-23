import { isAppKey } from "@margaya/apps";
import { useQuery } from "@tanstack/react-query";
import { PenLine, Trash2, Upload } from "lucide-react";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsReadOnlyNotice,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { fetchMySignatureImageFile } from "@/fetchers/signature/signature";
import {
  useDeleteMySignatureImage,
  useSaveSignatureSettings,
  useUploadMySignatureImage,
} from "@/hooks/mutations/signature/use-signature-mutations";
import {
  useMySignatureImage,
  useSignatureSettings,
} from "@/hooks/queries/signature/use-signatures";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { toast } from "@/lib/toast";

const KIND_KEYS: Record<string, { label: string; description: string }> = {
  change_request: {
    label: "signatures:kinds.change_request",
    description: "signatures:kinds.change_requestHint",
  },
  work_instruction: {
    label: "signatures:kinds.work_instruction",
    description: "signatures:kinds.work_instructionHint",
  },
  controlled_document: {
    label: "signatures:kinds.controlled_document",
    description: "signatures:kinds.controlled_documentHint",
  },
  inspection_review: {
    label: "signatures:kinds.inspection_review",
    description: "signatures:kinds.inspection_reviewHint",
  },
  supplier_bill: {
    label: "signatures:kinds.supplier_bill",
    description: "signatures:kinds.supplier_billHint",
  },
  quality_issue_close: {
    label: "signatures:kinds.quality_issue_close",
    description: "signatures:kinds.quality_issue_closeHint",
  },
  quality_disposition: {
    label: "signatures:kinds.quality_disposition",
    description: "signatures:kinds.quality_dispositionHint",
  },
  calibration_record: {
    label: "signatures:kinds.calibration_record",
    description: "signatures:kinds.calibration_recordHint",
  },
  inspection_decision: {
    label: "signatures:kinds.inspection_decision",
    description: "signatures:kinds.inspection_decisionHint",
  },
};

export const MAX_SIGNATURE_IMAGE_BYTES = 256 * 1024;

/** Settings → Electronic signatures: where they're asked, and my picture. */
export function SignatureSettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const settings = useSignatureSettings(workspaceId);
  const apps = useWorkspaceApps(workspaceId);
  const save = useSaveSignatureSettings(workspaceId);

  const kinds = (settings.data?.kinds ?? []).filter(
    (entry) =>
      KIND_KEYS[entry.kind] &&
      isAppKey(entry.appKey) &&
      apps.enabledKeys.includes(entry.appKey),
  );

  const toggle = (kind: string, on: boolean) => {
    const current = (settings.data?.kinds ?? [])
      .filter((entry) => entry.required)
      .map((entry) => entry.kind);
    const next = on
      ? [...new Set([...current, kind])]
      : current.filter((entry) => entry !== kind);
    save.mutate(next, {
      onSuccess: () =>
        toast.success(
          on
            ? t("signatures:settings.turnedOn")
            : t("signatures:settings.turnedOff"),
        ),
      onError: () => toast.error(t("signatures:settings.saveFailed")),
    });
  };

  return (
    <>
      {!canManage && (
        <SettingsReadOnlyNotice>
          {t("signatures:settings.readOnly")}
        </SettingsReadOnlyNotice>
      )}
      <SettingsSection
        title={t("signatures:settings.whereTitle")}
        description={t("signatures:settings.whereDescription")}
      >
        {settings.isPending || apps.isPending ? (
          <SettingsGroup>
            <SettingsGroupMessage>
              {t("signatures:settings.loading")}
            </SettingsGroupMessage>
          </SettingsGroup>
        ) : settings.isError ? (
          <SettingsGroup>
            <SettingsGroupMessage tone="error">
              {t("signatures:settings.loadFailed")}
            </SettingsGroupMessage>
          </SettingsGroup>
        ) : kinds.length === 0 ? (
          <SettingsEmptyState
            icon={<PenLine />}
            title={t("signatures:settings.noKinds")}
            description={t("signatures:settings.noKindsHint")}
          />
        ) : (
          <div data-tip="signatures.kinds">
            <SettingsGroup>
              {kinds.map((entry) => {
                const keys = KIND_KEYS[entry.kind];
                return (
                  <SettingsRow
                    key={entry.kind}
                    label={t(keys.label)}
                    description={t(keys.description)}
                    htmlFor={`signature-kind-${entry.kind}`}
                  >
                    <Switch
                      id={`signature-kind-${entry.kind}`}
                      checked={entry.required}
                      disabled={!canManage || save.isPending}
                      onCheckedChange={(checked) =>
                        toggle(entry.kind, Boolean(checked))
                      }
                    />
                  </SettingsRow>
                );
              })}
            </SettingsGroup>
          </div>
        )}
      </SettingsSection>
      <MySignatureImage />
    </>
  );
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Each person's handwritten signature, printed on the PDFs they sign. */
function MySignatureImage() {
  const { t } = useTranslation();
  const image = useMySignatureImage();
  const upload = useUploadMySignatureImage();
  const remove = useDeleteMySignatureImage();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const updatedAt = image.data?.image?.updatedAt ?? null;
  const file = useQuery({
    queryKey: ["signature-image", "file", updatedAt],
    queryFn: fetchMySignatureImageFile,
    enabled: Boolean(updatedAt),
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file.data) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(file.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file.data]);

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    if (picked.type !== "image/png" && picked.type !== "image/jpeg") {
      toast.error(t("signatures:image.wrongType"));
      return;
    }
    if (picked.size > MAX_SIGNATURE_IMAGE_BYTES) {
      toast.error(t("signatures:image.tooBig"));
      return;
    }
    upload.mutate(
      { contentType: picked.type, data: await readAsDataUrl(picked) },
      {
        onSuccess: () => toast.success(t("signatures:image.saved")),
        onError: () => toast.error(t("signatures:image.saveFailed")),
      },
    );
  };

  return (
    <SettingsSection
      title={t("signatures:image.title")}
      description={t("signatures:image.description")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("signatures:image.label")}
          description={t("signatures:image.hint")}
        >
          {image.isPending ? (
            <Skeleton className="h-12 w-40" />
          ) : image.isError ? (
            <span className="text-destructive text-xs">
              {t("signatures:image.loadFailed")}
            </span>
          ) : (
            <>
              {url ? (
                <img
                  src={url}
                  alt={t("signatures:image.alt")}
                  className="h-12 max-w-48 rounded border bg-white object-contain p-1"
                />
              ) : (
                <span className="text-muted-foreground text-xs">
                  {t("signatures:image.none")}
                </span>
              )}
              <input
                ref={inputRef}
                id={inputId}
                type="file"
                accept="image/png,image/jpeg"
                className="sr-only"
                onChange={(event) => void choose(event)}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={upload.isPending}
                data-tip="signatures.image"
                onClick={() => inputRef.current?.click()}
              >
                <Upload aria-hidden />
                {image.data?.image
                  ? t("signatures:image.replace")
                  : t("signatures:image.upload")}
              </Button>
              {image.data?.image && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  loading={remove.isPending}
                  aria-label={t("signatures:image.remove")}
                  onClick={() =>
                    remove.mutate(undefined, {
                      onSuccess: () =>
                        toast.success(t("signatures:image.removed")),
                      onError: () =>
                        toast.error(t("signatures:image.saveFailed")),
                    })
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </>
          )}
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}
