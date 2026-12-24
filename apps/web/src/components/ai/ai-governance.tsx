import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsPage,
  SettingsRow,
  SettingsSaveFooter,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  type AiSettings,
  type AiSettingsPatch,
  exportAiUsageCsv,
} from "@/fetchers/ai/ai";
import { useUpdateAiSettings } from "@/hooks/mutations/ai/use-ai-mutations";
import { useAiSettings } from "@/hooks/queries/ai/use-ai";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { usageRangeDays } from "@/lib/ai/format";
import {
  AI_DESTINATION_KEYS,
  AI_PROVIDER_KEYS,
  AI_ROUTE_KEYS,
  AI_TIER_KEYS,
} from "@/lib/ai/labels";
import { toast } from "@/lib/toast";
import { UsageExportButton } from "./ai-usage-dashboard";

type Policy = AiSettings["policy"];
type PolicyRoute = Policy["routes"][number];
type DataTier = PolicyRoute["dataTier"];
type Narrowed = "local" | "blocked";

const TIER_KEYS = {
  public: {
    label: "ai:governance.publicData",
    hint: "ai:governance.publicDataHint",
  },
  private: {
    label: "ai:instance.privateRoute",
    hint: "ai:instance.privateRouteHint",
  },
  restricted: {
    label: "ai:instance.restrictedRoute",
    hint: "ai:instance.restrictedRouteHint",
  },
} as const satisfies Record<DataTier, { label: string; hint: string }>;

const BLOCKED_KEYS = {
  instance: "ai:governance.blocked.instance",
  workspace: "ai:governance.blocked.workspace",
  allow_list: "ai:governance.blocked.allow_list",
  no_local_model: "ai:governance.blocked.no_local_model",
  not_configured: "ai:governance.blocked.not_configured",
} as const satisfies Record<NonNullable<PolicyRoute["blockedBy"]>, string>;

const PROVIDER_KEYS: Record<string, string> = {
  ...AI_PROVIDER_KEYS,
  local: AI_DESTINATION_KEYS.local,
};

const USE_KEYS = {
  ...AI_TIER_KEYS,
  local: AI_DESTINATION_KEYS.local,
  embeddings: "ai:workspace.semanticSearch",
  speech: "ai:features.speech",
} as const satisfies Record<Policy["models"][number]["uses"][number], string>;

const MAX_RETENTION_DAYS = 3650;
const MAX_EXPORT_DAYS = 366;
const DAY_MS = 86_400_000;

type Save = (patch: Omit<AiSettingsPatch, "workspaceId">) => Promise<boolean>;

/** Settings → Workspace → AI governance (ai:manage). */
export function AiGovernancePage() {
  const { t } = useTranslation();
  const { workspace, canManageAi, isCheckingPermissions } =
    useWorkspacePermission();
  const workspaceId = workspace?.id ?? "";
  const allowed = !isCheckingPermissions && canManageAi();
  const settings = useAiSettings(workspaceId, allowed);

  return (
    <SettingsPage
      title={t("ai:governance.title")}
      description={t("ai:governance.subtitle")}
    >
      {isCheckingPermissions || (allowed && settings.isLoading) ? (
        <Skeleton className="h-40 w-full" />
      ) : !allowed ? (
        <SettingsGroup>
          <SettingsGroupMessage>
            {t("ai:workspace.noAccess")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : settings.isError || !settings.data ? (
        <SettingsGroup>
          <div className="flex items-center gap-3 px-4 py-4 text-muted-foreground text-xs">
            <span>{t("ai:workspace.loadError")}</span>
            <Button
              variant="outline"
              size="xs"
              onClick={() => void settings.refetch()}
            >
              {t("ai:usage.retry")}
            </Button>
          </div>
        </SettingsGroup>
      ) : (
        <GovernanceForm
          key={workspaceId}
          workspaceId={workspaceId}
          settings={settings.data}
        />
      )}
    </SettingsPage>
  );
}

function GovernanceForm({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: AiSettings;
}) {
  const { t } = useTranslation();
  const update = useUpdateAiSettings();

  const save: Save = async (patch) => {
    try {
      await update.mutateAsync({ workspaceId, ...patch });
      toast.success(t("ai:workspace.saved"));
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t("ai:workspace.saveError"),
      );
      return false;
    }
  };

  return (
    <>
      <EffectivePolicySection policy={settings.policy} />
      <RoutesSection
        settings={settings}
        onSave={save}
        pending={update.isPending}
      />
      <AllowListSection
        settings={settings}
        onSave={save}
        pending={update.isPending}
      />
      <RetentionSection
        settings={settings}
        onSave={save}
        pending={update.isPending}
      />
      <ExportSection workspaceId={workspaceId} />
      <p className="text-muted-foreground text-xs">
        {t("ai:governance.auditNote")}
      </p>
    </>
  );
}

function providerLabel(
  t: (key: string) => string,
  provider: string | null,
): string {
  if (!provider) return "";
  const key = PROVIDER_KEYS[provider];
  return key ? t(key) : provider;
}

function EffectivePolicySection({ policy }: { policy: Policy }) {
  const { t } = useTranslation();
  return (
    <SettingsSection
      title={t("ai:governance.policyTitle")}
      description={t("ai:governance.policyDescription")}
    >
      <SettingsGroup>
        {policy.routes.map((route) => (
          <SettingsRow
            key={route.dataTier}
            label={t(TIER_KEYS[route.dataTier].label)}
            description={t(TIER_KEYS[route.dataTier].hint)}
            note={
              route.blockedBy ? t(BLOCKED_KEYS[route.blockedBy]) : undefined
            }
          >
            <span
              className="flex min-w-0 flex-wrap items-center gap-2"
              data-testid={`ai-policy-${route.dataTier}`}
            >
              {route.blockedBy ? (
                <Badge variant="outline">{t("ai:governance.notSent")}</Badge>
              ) : (
                <>
                  <Badge variant="outline">
                    {providerLabel(t, route.provider)}
                  </Badge>
                  {route.model && (
                    <span className="min-w-0 break-all font-mono text-muted-foreground text-xs">
                      {route.model}
                    </span>
                  )}
                  {route.redacted && (
                    <Badge variant="outline">
                      {t("ai:governance.redacted")}
                    </Badge>
                  )}
                </>
              )}
            </span>
          </SettingsRow>
        ))}
        {policy.embeddingsAllowed !== null && (
          <SettingsRow
            label={t("ai:workspace.semanticSearch")}
            description={t("ai:governance.embeddingsHint")}
          >
            <Badge variant="outline">
              {policy.embeddingsAllowed
                ? t("ai:governance.allowed")
                : t("ai:governance.notSent")}
            </Badge>
          </SettingsRow>
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}

type SectionProps = { settings: AiSettings; onSave: Save; pending: boolean };

/** The choices stricter than what the server already does for a tier. */
function stricterChoices(route: PolicyRoute): Narrowed[] {
  if (route.instanceTarget === "blocked") return [];
  return route.instanceTarget === "cloud" ? ["local", "blocked"] : ["blocked"];
}

function RoutesSection({ settings, onSave, pending }: SectionProps) {
  const { t } = useTranslation();
  const { workspace, instance, policy } = settings;
  return (
    <SettingsSection
      title={t("ai:governance.routesTitle")}
      description={t("ai:governance.routesDescription")}
    >
      <SettingsGroup>
        {policy.routes.map((route) => {
          const tier = route.dataTier;
          const choices = stricterChoices(route);
          const stored = workspace.dataRoutes[tier];
          const current =
            stored && choices.includes(stored) ? stored : "follow";
          const follow = t("ai:governance.followServer", {
            target: t(AI_ROUTE_KEYS[route.instanceTarget]),
          });
          const id = `ai-governance-route-${tier}`;
          return (
            <SettingsRow
              key={tier}
              label={t(TIER_KEYS[tier].label)}
              htmlFor={id}
              description={t(TIER_KEYS[tier].hint)}
              note={
                choices.includes("local") && !instance.localAvailable
                  ? t("ai:workspace.localOnlyUnavailable")
                  : undefined
              }
            >
              <Select
                value={current}
                disabled={pending || choices.length === 0}
                onValueChange={(value) => {
                  const next = { ...workspace.dataRoutes };
                  if (value === "local" || value === "blocked") {
                    next[tier] = value;
                  } else {
                    delete next[tier];
                  }
                  void onSave({ dataRoutes: next });
                }}
              >
                <SelectTrigger id={id} className="w-full sm:w-80">
                  <SelectValue>
                    {current === "follow" ? follow : t(AI_ROUTE_KEYS[current])}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="follow">{follow}</SelectItem>
                  {choices.map((choice) => (
                    <SelectItem
                      key={choice}
                      value={choice}
                      disabled={choice === "local" && !instance.localAvailable}
                    >
                      {t(AI_ROUTE_KEYS[choice])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
          );
        })}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-muted-foreground text-xs">
          <span>{t("ai:governance.moreInSettings")}</span>
          <Link
            to="/dashboard/settings/workspace/ai"
            className="font-medium text-foreground underline underline-offset-2"
          >
            {t("settings:nav.aiSettings")}
          </Link>
        </div>
      </SettingsGroup>
    </SettingsSection>
  );
}

function sameList(a: readonly string[] | null, b: readonly string[] | null) {
  if (a === null || b === null) return a === b;
  return (
    a.length === b.length &&
    [...a].sort().join("\n") === [...b].sort().join("\n")
  );
}

function toggle(list: string[], value: string, on: boolean): string[] {
  return on
    ? list.includes(value)
      ? list
      : [...list, value]
    : list.filter((item) => item !== value);
}

function AllowListSection({ settings, onSave, pending }: SectionProps) {
  const { t } = useTranslation();
  const id = useId();
  const { workspace, policy } = settings;
  const offeredProviders = policy.providers
    .filter((row) => row.offered)
    .map((row) => row.id);
  const offeredModels = policy.models
    .filter((row) => row.provider !== null)
    .map((row) => row.model);
  const [limitProviders, setLimitProviders] = useState(
    workspace.allowedProviders !== null,
  );
  const [providers, setProviders] = useState<string[]>(
    workspace.allowedProviders ?? offeredProviders,
  );
  const [limitModels, setLimitModels] = useState(
    workspace.allowedModels !== null,
  );
  const [models, setModels] = useState<string[]>(
    workspace.allowedModels ?? offeredModels,
  );

  const nextProviders = limitProviders ? providers : null;
  const nextModels = limitModels ? models : null;
  const dirty =
    !sameList(nextProviders, workspace.allowedProviders) ||
    !sameList(nextModels, workspace.allowedModels);
  const providersEmpty = limitProviders && providers.length === 0;
  const modelsEmpty = limitModels && models.length === 0;

  return (
    <SettingsSection
      title={t("ai:governance.allowTitle")}
      description={t("ai:governance.allowDescription")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("ai:governance.limitProviders")}
          htmlFor={`${id}-limit-providers`}
          description={t("ai:governance.limitProvidersHint")}
          note={providersEmpty ? t("ai:governance.chooseOne") : undefined}
        >
          <Switch
            id={`${id}-limit-providers`}
            checked={limitProviders}
            disabled={pending}
            onCheckedChange={setLimitProviders}
          />
        </SettingsRow>
        {limitProviders && (
          <ul
            aria-label={t("ai:governance.limitProviders")}
            className="flex flex-col gap-2 px-4 py-3"
          >
            {policy.providers.length === 0 && (
              <li className="text-muted-foreground text-xs">
                {t("ai:governance.nothingOffered")}
              </li>
            )}
            {policy.providers.map((row) => (
              <li key={row.id} className="flex min-w-0 items-center gap-2">
                <Checkbox
                  id={`${id}-provider-${row.id}`}
                  checked={providers.includes(row.id)}
                  disabled={pending}
                  onCheckedChange={(checked) =>
                    setProviders((list) =>
                      toggle(list, row.id, checked === true),
                    )
                  }
                />
                <Label
                  htmlFor={`${id}-provider-${row.id}`}
                  className="min-w-0 flex-wrap font-normal text-sm"
                >
                  {providerLabel(t, row.id)}
                  {!row.offered && (
                    <span className="text-muted-foreground text-xs">
                      {t("ai:governance.notOffered")}
                    </span>
                  )}
                </Label>
              </li>
            ))}
          </ul>
        )}
        <SettingsRow
          label={t("ai:governance.limitModels")}
          htmlFor={`${id}-limit-models`}
          description={t("ai:governance.limitModelsHint")}
          note={modelsEmpty ? t("ai:governance.chooseOne") : undefined}
        >
          <Switch
            id={`${id}-limit-models`}
            checked={limitModels}
            disabled={pending}
            onCheckedChange={setLimitModels}
          />
        </SettingsRow>
        {limitModels && (
          <ul
            aria-label={t("ai:governance.limitModels")}
            className="flex flex-col gap-2 px-4 py-3"
          >
            {policy.models.length === 0 && (
              <li className="text-muted-foreground text-xs">
                {t("ai:governance.nothingOffered")}
              </li>
            )}
            {policy.models.map((row) => (
              <li key={row.model} className="flex min-w-0 items-start gap-2">
                <Checkbox
                  id={`${id}-model-${row.model}`}
                  className="mt-0.5"
                  checked={models.includes(row.model)}
                  disabled={pending}
                  onCheckedChange={(checked) =>
                    setModels((list) =>
                      toggle(list, row.model, checked === true),
                    )
                  }
                />
                <Label
                  htmlFor={`${id}-model-${row.model}`}
                  className="min-w-0 flex-wrap font-normal text-sm"
                >
                  <span className="break-all font-mono text-xs">
                    {row.model}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {row.provider === null
                      ? t("ai:governance.notOffered")
                      : [
                          providerLabel(t, row.provider),
                          ...row.uses
                            .filter((use) => use !== "local")
                            .map((use) => t(USE_KEYS[use])),
                        ].join(" · ")}
                  </span>
                </Label>
              </li>
            ))}
          </ul>
        )}
        <p className="px-4 py-3 text-muted-foreground text-xs">
          {t("ai:governance.allowScope")}
        </p>
        <SettingsSaveFooter
          dirty={dirty}
          saving={pending}
          disabled={providersEmpty || modelsEmpty}
          onSave={() =>
            void onSave({
              allowedProviders:
                nextProviders as AiSettingsPatch["allowedProviders"],
              allowedModels: nextModels,
            })
          }
        />
      </SettingsGroup>
    </SettingsSection>
  );
}

const daysInput = (value: number | null) => (value === null ? "" : `${value}`);

/** "" keeps the data (null); otherwise whole days, or NaN when invalid. */
function parseDays(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const days = Number(trimmed);
  return Number.isInteger(days) && days >= 1 && days <= MAX_RETENTION_DAYS
    ? days
    : Number.NaN;
}

function RetentionSection({ settings, onSave, pending }: SectionProps) {
  const { t } = useTranslation();
  const { workspace, instance } = settings;
  const saved = {
    run: daysInput(workspace.runRetentionDays),
    prompt: daysInput(workspace.promptRetentionDays),
    conversation: daysInput(workspace.conversationRetentionDays),
  };
  const [run, setRun] = useState(saved.run);
  const [prompt, setPrompt] = useState(saved.prompt);
  const [conversation, setConversation] = useState(saved.conversation);

  const fields = [
    {
      id: "ai-governance-run-days",
      label: t("ai:governance.runDays"),
      hint: t("ai:governance.runDaysHint"),
      value: run,
      set: setRun,
      off: undefined,
    },
    {
      id: "ai-governance-prompt-days",
      label: t("ai:governance.promptDays"),
      hint: t("ai:governance.promptDaysHint"),
      value: prompt,
      set: setPrompt,
      off: instance.storePrompts ? undefined : t("ai:governance.promptDaysOff"),
    },
    {
      id: "ai-governance-conversation-days",
      label: t("ai:governance.conversationDays"),
      hint: t("ai:governance.conversationDaysHint"),
      value: conversation,
      set: setConversation,
      off: workspace.storeConversations
        ? undefined
        : t("ai:governance.conversationDaysOff"),
    },
  ];
  const parsed = {
    run: parseDays(run),
    prompt: parseDays(prompt),
    conversation: parseDays(conversation),
  };
  const invalid = Object.values(parsed).some((days) => Number.isNaN(days));
  const dirty =
    run.trim() !== saved.run ||
    prompt.trim() !== saved.prompt ||
    conversation.trim() !== saved.conversation;

  return (
    <SettingsSection
      title={t("ai:governance.retentionTitle")}
      description={t("ai:governance.retentionDescription")}
    >
      <SettingsGroup>
        {fields.map((field) => {
          const bad = Number.isNaN(parseDays(field.value));
          return (
            <SettingsRow
              key={field.id}
              label={field.label}
              htmlFor={field.id}
              description={field.hint}
              note={bad ? t("ai:governance.invalidDays") : field.off}
            >
              <Input
                id={field.id}
                inputMode="numeric"
                className="w-24"
                placeholder={t("ai:governance.keep")}
                value={field.value}
                aria-invalid={bad || undefined}
                disabled={pending}
                onChange={(event) => field.set(event.target.value)}
              />
              <span className="text-muted-foreground text-xs">
                {t("ai:governance.daysUnit")}
              </span>
            </SettingsRow>
          );
        })}
        <p className="px-4 py-3 text-muted-foreground text-xs">
          {t("ai:governance.retentionLedger")}
        </p>
        <SettingsSaveFooter
          dirty={dirty}
          saving={pending}
          disabled={invalid}
          onSave={() =>
            void onSave({
              runRetentionDays: parsed.run,
              promptRetentionDays: parsed.prompt,
              conversationRetentionDays: parsed.conversation,
            })
          }
        />
      </SettingsGroup>
    </SettingsSection>
  );
}

function ExportSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const [range, setRange] = useState(() => usageRangeDays("thisMonth"));
  const from = Date.parse(`${range.from}T00:00:00.000Z`);
  const to = Date.parse(`${range.to}T00:00:00.000Z`);
  const invalid =
    Number.isNaN(from) ||
    Number.isNaN(to) ||
    to < from ||
    to - from >= MAX_EXPORT_DAYS * DAY_MS;

  return (
    <SettingsSection
      title={t("ai:governance.exportTitle")}
      description={t("ai:governance.exportDescription")}
    >
      <SettingsGroup>
        <div className="flex flex-wrap items-end gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="ai-governance-export-from" className="text-xs">
              {t("ai:governance.exportFrom")}
            </Label>
            <Input
              id="ai-governance-export-from"
              type="date"
              className="w-40"
              value={range.from}
              max={range.to}
              aria-invalid={invalid || undefined}
              onChange={(event) =>
                setRange((current) => ({
                  ...current,
                  from: event.target.value,
                }))
              }
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="ai-governance-export-to" className="text-xs">
              {t("ai:governance.exportTo")}
            </Label>
            <Input
              id="ai-governance-export-to"
              type="date"
              className="w-40"
              value={range.to}
              min={range.from}
              aria-invalid={invalid || undefined}
              onChange={(event) =>
                setRange((current) => ({ ...current, to: event.target.value }))
              }
            />
          </div>
          {!invalid && (
            <UsageExportButton
              fileName={`ai-usage-${range.from}-${range.to}.csv`}
              load={() => exportAiUsageCsv({ workspaceId, ...range })}
            />
          )}
        </div>
        {invalid && (
          <p className="px-4 py-3 text-warning-foreground text-xs" role="alert">
            {t("ai:governance.exportRangeInvalid")}
          </p>
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}
