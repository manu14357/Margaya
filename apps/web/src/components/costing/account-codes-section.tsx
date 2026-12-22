import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CostingSettings } from "@/fetchers/costing/costing";
import { useUpdateCostingSettings } from "@/hooks/mutations/costing/use-costing-mutations";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

export const ACCOUNT_KINDS = [
  "labour",
  "machine",
  "overhead",
  "expense",
  "material",
] as const;
type AccountKind = (typeof ACCOUNT_KINDS)[number];
type Codes = Partial<Record<AccountKind, string>>;

/** What the API takes: letters, digits, spaces and . _ : / - */
const CODE_PATTERN = "[A-Za-z0-9][A-Za-z0-9 ._:/\\-]*";

/**
 * The account code of each kind of cost in the outside books. The cost
 * export writes it on every line; an empty code leaves the column empty.
 */
export function AccountCodesSection({
  workspaceId,
  canManage,
  codes,
}: {
  workspaceId: string;
  canManage: boolean;
  codes: CostingSettings["accountCodes"];
}) {
  const { t } = useTranslation();
  const save = useUpdateCostingSettings(workspaceId);
  const [draft, setDraft] = useState<Codes | null>(null);
  const shown: Codes = draft ?? codes;
  const labels: Record<AccountKind, string> = {
    labour: t("costing:accountCodes.kinds.labour"),
    machine: t("costing:accountCodes.kinds.machine"),
    overhead: t("costing:accountCodes.kinds.overhead"),
    expense: t("costing:accountCodes.kinds.expense"),
    material: t("costing:accountCodes.kinds.material"),
  };
  const changed =
    draft !== null &&
    ACCOUNT_KINDS.some(
      (kind) => (draft[kind] ?? "").trim() !== (codes[kind] ?? ""),
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    save.mutate(
      {
        accountCodes: Object.fromEntries(
          ACCOUNT_KINDS.map((kind) => [kind, draft[kind]?.trim() || null]),
        ),
      },
      {
        onSuccess: () => {
          setDraft(null);
          toast.success(t("costing:accountCodes.saved"));
        },
        onError: (failure) =>
          toast.error(
            failure instanceof HttpError && failure.message
              ? failure.message
              : t("costing:settings.saveError"),
          ),
      },
    );
  };

  return (
    <SettingsSection
      title={t("costing:accountCodes.title")}
      description={t("costing:accountCodes.description")}
    >
      <form onSubmit={submit}>
        <SettingsGroup>
          {ACCOUNT_KINDS.map((kind) => (
            <SettingsRow
              key={kind}
              label={labels[kind]}
              htmlFor={`costing-account-${kind}`}
            >
              <Input
                id={`costing-account-${kind}`}
                value={shown[kind] ?? ""}
                maxLength={40}
                pattern={CODE_PATTERN}
                title={t("costing:accountCodes.pattern")}
                placeholder={t("costing:accountCodes.none")}
                disabled={!canManage}
                autoComplete="off"
                className="w-full font-mono sm:w-44"
                onChange={(event) =>
                  setDraft({ ...shown, [kind]: event.target.value })
                }
              />
            </SettingsRow>
          ))}
        </SettingsGroup>
        {canManage && changed && (
          <div className="mt-3 flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={save.isPending}
              onClick={() => setDraft(null)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" size="sm" loading={save.isPending}>
              {t("costing:settings.save")}
            </Button>
          </div>
        )}
      </form>
    </SettingsSection>
  );
}
