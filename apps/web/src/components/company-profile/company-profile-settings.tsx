import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
} from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsSaveFooter,
  SettingsSection,
} from "@/components/settings-layout";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { CompanyProfile } from "@/fetchers/company-profile/company-profile";
import { useSaveCompanyProfile } from "@/hooks/mutations/company-profile/use-save-company-profile";
import { useCompanyProfile } from "@/hooks/queries/company-profile/use-company-profile";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

const FIELDS = [
  "legalName",
  "addressLine1",
  "addressLine2",
  "postalCode",
  "city",
  "region",
  "country",
  "phone",
  "email",
  "website",
  "taxId",
  "currency",
] as const;
type Field = (typeof FIELDS)[number];
type Draft = Record<Field, string>;

const draftOf = (profile: CompanyProfile): Draft =>
  Object.fromEntries(
    FIELDS.map((field) => [field, profile[field] ?? ""]),
  ) as Draft;

const changedFields = (draft: Draft, saved: Draft) =>
  FIELDS.filter((field) => draft[field].trim() !== saved[field]);

/**
 * The company's name, address, tax ID and currency, printed on purchase
 * orders and other documents. Anyone in the workspace may read it; changing
 * it needs workspace:manage_settings.
 */
export function CompanyProfileSettings({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const profile = useCompanyProfile(workspaceId);
  return (
    <SettingsSection
      title={t("companyProfile:title")}
      description={t("companyProfile:description")}
    >
      <SettingsGroup>
        {profile.isPending ? (
          <div className="space-y-2 px-4 py-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : profile.isError ? (
          <LoadError onRetry={() => void profile.refetch()} />
        ) : (
          <ProfileForm workspaceId={workspaceId} profile={profile.data} />
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}

function ProfileForm({
  workspaceId,
  profile,
}: {
  workspaceId: string;
  profile: CompanyProfile;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const { canManageWorkspace } = useWorkspacePermission();
  const canEdit = canManageWorkspace();
  const save = useSaveCompanyProfile(workspaceId);
  const [draft, setDraft] = useState<Draft>(() => draftOf(profile));
  const [error, setError] = useState<string | null>(null);
  const savedRef = useRef(draftOf(profile));

  // Saved elsewhere: fields this person didn't touch follow.
  useEffect(() => {
    const before = savedRef.current;
    const saved = draftOf(profile);
    savedRef.current = saved;
    setDraft((current) => {
      const touched = new Set(changedFields(current, before));
      return Object.fromEntries(
        FIELDS.map((field) => [
          field,
          touched.has(field) ? current[field] : saved[field],
        ]),
      ) as Draft;
    });
  }, [profile]);

  const changed = changedFields(draft, draftOf(profile));

  const submit = () => {
    setError(null);
    save.mutate(
      Object.fromEntries(changed.map((field) => [field, draft[field].trim()])),
      {
        onSuccess: (next) => {
          savedRef.current = draftOf(next);
          setDraft(draftOf(next));
          toast.success(t("companyProfile:saved"));
        },
        onError: (caught) =>
          setError(errorText(caught, t("companyProfile:saveError"))),
      },
    );
  };

  const field = (
    name: Field,
    label: string,
    props: ComponentProps<typeof Input> = {},
    className = "",
  ) => (
    <div className={`min-w-0 space-y-1.5 ${className}`}>
      <Label htmlFor={`${baseId}-${name}`}>{label}</Label>
      <Input
        id={`${baseId}-${name}`}
        value={draft[name]}
        disabled={!canEdit}
        maxLength={200}
        onChange={(event) =>
          setDraft((current) => ({ ...current, [name]: event.target.value }))
        }
        {...props}
      />
    </div>
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (changed.length > 0) submit();
      }}
    >
      <div className="grid gap-4 px-4 py-4 sm:grid-cols-2">
        {field(
          "legalName",
          t("companyProfile:fields.legalName"),
          { placeholder: profile.displayName },
          "sm:col-span-2",
        )}
        {field("addressLine1", t("companyProfile:fields.addressLine1"))}
        {field("addressLine2", t("companyProfile:fields.addressLine2"))}
        {field("postalCode", t("companyProfile:fields.postalCode"), {
          maxLength: 30,
        })}
        {field("city", t("companyProfile:fields.city"), { maxLength: 100 })}
        {field("region", t("companyProfile:fields.region"), {
          maxLength: 100,
        })}
        {field("country", t("companyProfile:fields.country"), {
          maxLength: 100,
        })}
        {field("phone", t("companyProfile:fields.phone"), {
          type: "tel",
          maxLength: 60,
        })}
        {field("email", t("companyProfile:fields.email"), { type: "email" })}
        {field("website", t("companyProfile:fields.website"), {
          inputMode: "url",
          maxLength: 500,
        })}
        {field("taxId", t("companyProfile:fields.taxId"), { maxLength: 100 })}
        {field("currency", t("companyProfile:fields.currency"), {
          maxLength: 3,
          className: "uppercase",
        })}
        {error && (
          <p
            role="alert"
            className="text-destructive-foreground text-sm sm:col-span-2"
          >
            {error}
          </p>
        )}
      </div>
      {canEdit && (
        <SettingsSaveFooter
          dirty={changed.length > 0}
          saving={save.isPending}
          onSave={submit}
        />
      )}
    </form>
  );
}
