import { FlaskConical, Pencil, Plus, Settings2, Trash2, X } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  LoadError,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type ConfiguratorFamily,
  type ConfiguratorParameter,
  type ConfiguratorRule,
  deleteGroup,
  deleteParameter,
  deleteRule,
  makeConfigurable,
  saveGroup,
  stopConfiguring,
} from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import {
  useConfigurationPreview,
  useConfiguratorFamily,
} from "@/hooks/queries/configurator/use-configurator";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  AnswerForm,
  ConfigurationResult,
  initialAnswers,
  toAnswers,
  useParameterTypeLabel,
  useRuleFieldLabel,
  useRuleKindLabel,
} from "./configurator-ui";
import { ParameterDialog } from "./parameter-dialog";
import { RULE_FIELDS, RuleDialog } from "./rule-dialog";

/**
 * The item page's Configure tab: questions, groups and rules of a made
 * item, and a test panel that shows what given answers produce. Empty, with
 * one button, until the item is made configurable.
 */
export function ItemConfigureTab({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: { id: string; name: string; supply: string; kind: string };
}) {
  const { t } = useTranslation();
  const { canUpdateConfigurator, isCheckingPermissions } =
    useWorkspacePermission();
  const mayEdit = !isCheckingPermissions && canUpdateConfigurator();
  const family = useConfiguratorFamily(workspaceId, item.id);
  const write = useEngineeringWrite(workspaceId);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("configurator:errors.generic")));

  if (family.isPending) return <RowsSkeleton rows={4} />;
  if (family.isError)
    return <LoadError onRetry={() => void family.refetch()} />;

  if (!family.data.configurable) {
    const made = item.supply === "make" && item.kind !== "service";
    return (
      <EmptyState
        icon={<Settings2 aria-hidden />}
        title={t("configurator:family.emptyTitle")}
        description={
          made
            ? t("configurator:family.emptyDescription")
            : t("configurator:family.onlyMade")
        }
        action={
          mayEdit && made ? (
            <Button
              loading={write.isPending}
              onClick={() =>
                write.mutate(() => makeConfigurable(item.id), {
                  onSuccess: () =>
                    toast.success(t("configurator:family.enabled")),
                  onError: failed,
                })
              }
            >
              {t("configurator:family.enable")}
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <Configurable
      workspaceId={workspaceId}
      itemId={item.id}
      itemName={item.name}
      family={family.data}
      mayEdit={mayEdit}
    />
  );
}

/** What one rule decides. A price rule may be hidden from this person. */
export function RuleText({
  rule,
  name,
}: {
  rule: ConfiguratorRule;
  name: string;
}) {
  const { t } = useTranslation();
  const kindLabel = useRuleKindLabel();
  const fieldLabel = useRuleFieldLabel();
  const parts = RULE_FIELDS[rule.kind]
    .filter((key) => rule.expressions[key])
    .map((key) => `${fieldLabel(key)}: ${rule.expressions[key]}`);
  if (rule.options.length > 0) parts.push(rule.options.join(", "));
  return (
    <div className="min-w-0 flex-1 space-y-0.5">
      <p className="flex flex-wrap items-center gap-1.5 text-sm">
        <Badge variant="outline">{kindLabel(rule.kind)}</Badge>
        {!rule.hidden && (
          <span className="break-words font-medium">{name}</span>
        )}
      </p>
      {rule.hidden ? (
        <p className="text-muted-foreground text-xs">
          {t("configurator:rules.priceHidden")}
        </p>
      ) : (
        <p className="break-words font-mono text-muted-foreground text-xs">
          {parts.join(" · ")}
        </p>
      )}
    </div>
  );
}

function Configurable({
  workspaceId,
  itemId,
  itemName,
  family,
  mayEdit,
}: {
  workspaceId: string;
  itemId: string;
  itemName: string;
  family: ConfiguratorFamily;
  mayEdit: boolean;
}) {
  const { t } = useTranslation();
  const typeLabel = useParameterTypeLabel();
  const kindLabel = useRuleKindLabel();
  const write = useEngineeringWrite(workspaceId);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("configurator:errors.generic")));
  const [parameterForm, setParameterForm] = useState<{
    parameter: ConfiguratorParameter | null;
  } | null>(null);
  const [ruleForm, setRuleForm] = useState<{
    rule: ConfiguratorRule | null;
  } | null>(null);
  const [removing, setRemoving] = useState<
    | { kind: "parameter"; id: string; name: string }
    | { kind: "rule"; id: string; name: string }
    | { kind: "group"; id: string; name: string }
    | { kind: "family"; name: string }
    | null
  >(null);
  const [groupName, setGroupName] = useState("");
  const groupId = useId();
  const groupOf = (id: string | null) =>
    family.groups.find((group) => group.id === id)?.name ?? null;

  const remove = () => {
    if (!removing) return;
    const send =
      removing.kind === "parameter"
        ? () => deleteParameter(itemId, removing.id)
        : removing.kind === "rule"
          ? () => deleteRule(itemId, removing.id)
          : removing.kind === "group"
            ? () => deleteGroup(itemId, removing.id)
            : () => stopConfiguring(itemId);
    write.mutate(send, {
      onSuccess: () => setRemoving(null),
      onError: failed,
    });
  };

  const ruleTarget = (rule: ConfiguratorRule) =>
    rule.kind === "line"
      ? rule.componentNumber
        ? `${rule.componentNumber} ${rule.componentName ?? ""}`
        : null
      : rule.kind === "operation"
        ? rule.operationName
        : rule.kind === "allowed"
          ? (family.parameters.find((p) => p.id === rule.parameterId)?.label ??
            null)
          : null;

  return (
    <div className="flex min-w-0 flex-col gap-8">
      {!family.method && (
        <p
          role="alert"
          className="rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-sm"
        >
          {t("configurator:family.noMethod")}
        </p>
      )}

      <RecordSection
        id="configurator-questions"
        title={t("configurator:parameters.title")}
        actions={
          mayEdit && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => setParameterForm({ parameter: null })}
            >
              <Plus aria-hidden />
              {t("configurator:parameters.add")}
            </Button>
          )
        }
      >
        {family.parameters.length === 0 ? (
          <SectionEmpty>{t("configurator:parameters.empty")}</SectionEmpty>
        ) : (
          <SectionList>
            {family.parameters.map((parameter) => (
              <li
                key={parameter.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium text-sm">
                    {parameter.label}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    <span className="font-mono">{parameter.key}</span>
                    {" · "}
                    {typeLabel(parameter.type)}
                    {parameter.type === "choice" && parameter.options.length > 0
                      ? ` · ${parameter.options.join(", ")}`
                      : ""}
                    {parameter.type === "number" &&
                    (parameter.min !== null || parameter.max !== null)
                      ? ` · ${parameter.min ?? "…"} – ${parameter.max ?? "…"}${parameter.unit ? ` ${parameter.unit}` : ""}`
                      : ""}
                    {groupOf(parameter.groupId)
                      ? ` · ${groupOf(parameter.groupId)}`
                      : ""}
                  </p>
                </div>
                {mayEdit && (
                  <div className="flex items-center gap-1">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("configurator:actions.editNamed", {
                        name: parameter.label,
                      })}
                      title={t("configurator:actions.edit")}
                      onClick={() => setParameterForm({ parameter })}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("configurator:actions.deleteNamed", {
                        name: parameter.label,
                      })}
                      title={t("configurator:actions.delete")}
                      onClick={() =>
                        setRemoving({
                          kind: "parameter",
                          id: parameter.id,
                          name: parameter.label,
                        })
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </SectionList>
        )}
        {(mayEdit || family.groups.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-muted-foreground text-xs">
              {t("configurator:groups.title")}
            </span>
            {family.groups.map((group) => (
              <Badge key={group.id} variant="secondary" className="gap-1">
                {group.name}
                {mayEdit && (
                  <button
                    type="button"
                    className="rounded-sm opacity-70 hover:opacity-100"
                    aria-label={t("configurator:actions.deleteNamed", {
                      name: group.name,
                    })}
                    onClick={() =>
                      setRemoving({
                        kind: "group",
                        id: group.id,
                        name: group.name,
                      })
                    }
                  >
                    <X aria-hidden className="size-3" />
                  </button>
                )}
              </Badge>
            ))}
            {mayEdit && (
              <form
                className="flex items-center gap-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = groupName.trim();
                  if (!name) return;
                  write.mutate(() => saveGroup(itemId, { name }), {
                    onSuccess: () => setGroupName(""),
                    onError: failed,
                  });
                }}
              >
                <Input
                  id={groupId}
                  size="sm"
                  className="w-36"
                  maxLength={120}
                  value={groupName}
                  aria-label={t("configurator:groups.new")}
                  placeholder={t("configurator:groups.new")}
                  onChange={(event) => setGroupName(event.target.value)}
                />
                <Button
                  type="submit"
                  size="xs"
                  variant="ghost"
                  disabled={!groupName.trim()}
                >
                  {t("configurator:groups.add")}
                </Button>
              </form>
            )}
          </div>
        )}
      </RecordSection>

      <RecordSection
        id="configurator-rules"
        title={t("configurator:rules.title")}
        actions={
          mayEdit && (
            <Button
              size="xs"
              variant="outline"
              disabled={family.parameters.length === 0}
              onClick={() => setRuleForm({ rule: null })}
            >
              <Plus aria-hidden />
              {t("configurator:rules.add")}
            </Button>
          )
        }
      >
        {family.rules.length === 0 ? (
          <SectionEmpty>{t("configurator:rules.empty")}</SectionEmpty>
        ) : (
          <SectionList>
            {family.rules.map((rule) => {
              const target = ruleTarget(rule);
              const name = rule.label || target || kindLabel(rule.kind);
              return (
                <li
                  key={rule.id}
                  className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2"
                >
                  <RuleText rule={rule} name={name} />
                  {mayEdit && !rule.hidden && (
                    <div className="flex items-center gap-1">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("configurator:actions.editNamed", {
                          name,
                        })}
                        title={t("configurator:actions.edit")}
                        onClick={() => setRuleForm({ rule })}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("configurator:actions.deleteNamed", {
                          name,
                        })}
                        title={t("configurator:actions.delete")}
                        onClick={() =>
                          setRemoving({ kind: "rule", id: rule.id, name })
                        }
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </SectionList>
        )}
      </RecordSection>

      <TestPanel workspaceId={workspaceId} itemId={itemId} family={family} />

      {mayEdit && (
        <div>
          <Button
            size="xs"
            variant="ghost"
            className="text-destructive-foreground"
            onClick={() => setRemoving({ kind: "family", name: itemName })}
          >
            {t("configurator:family.stop")}
          </Button>
        </div>
      )}

      {parameterForm && (
        <ParameterDialog
          workspaceId={workspaceId}
          itemId={itemId}
          family={family}
          parameter={parameterForm.parameter}
          open
          onOpenChange={(open) => !open && setParameterForm(null)}
        />
      )}
      {ruleForm && (
        <RuleDialog
          workspaceId={workspaceId}
          itemId={itemId}
          family={family}
          rule={ruleForm.rule}
          open
          onOpenChange={(open) => !open && setRuleForm(null)}
        />
      )}
      <ConfirmDelete
        name={removing?.name ?? ""}
        title={
          removing?.kind === "family"
            ? t("configurator:family.stopTitle")
            : undefined
        }
        action={
          removing?.kind === "family"
            ? t("configurator:family.stop")
            : undefined
        }
        description={
          removing?.kind === "family"
            ? t("configurator:family.stopDescription")
            : removing?.kind === "parameter"
              ? t("configurator:parameters.deleteDescription")
              : removing?.kind === "group"
                ? t("configurator:groups.deleteDescription")
                : t("configurator:rules.deleteDescription")
        }
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        onConfirm={remove}
        pending={write.isPending}
      />
    </div>
  );
}

function TestPanel({
  workspaceId,
  itemId,
  family,
}: {
  workspaceId: string;
  itemId: string;
  family: ConfiguratorFamily;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [draft, setDraft] = useState<ReturnType<typeof initialAnswers> | null>(
    null,
  );
  const values = draft ?? initialAnswers(family.parameters);
  const answers = useDeferredValue(toAnswers(family.parameters, values));
  const preview = useConfigurationPreview(
    workspaceId,
    itemId,
    answers,
    family.parameters.length > 0,
  );
  return (
    <RecordSection
      id="configurator-test"
      title={
        <span className="inline-flex items-center gap-1.5">
          <FlaskConical aria-hidden className="size-3.5" />
          {t("configurator:test.title")}
        </span>
      }
      actions={
        draft && (
          <Button size="xs" variant="ghost" onClick={() => setDraft(null)}>
            {t("configurator:test.reset")}
          </Button>
        )
      }
    >
      {family.parameters.length === 0 ? (
        <SectionEmpty>{t("configurator:test.empty")}</SectionEmpty>
      ) : (
        <div className="grid min-w-0 gap-4 rounded-md border border-border bg-card p-3 lg:grid-cols-2">
          <AnswerForm
            idPrefix={id}
            family={family}
            allowed={preview.data?.allowed}
            draft={values}
            onChange={setDraft}
          />
          <div className="min-w-0 border-border border-t pt-3 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-4">
            {preview.isError ? (
              <p role="alert" className="text-destructive-foreground text-sm">
                {errorText(preview.error, t("configurator:errors.generic"))}
              </p>
            ) : preview.data ? (
              <ConfigurationResult result={preview.data} />
            ) : (
              <RowsSkeleton rows={3} />
            )}
          </div>
        </div>
      )}
    </RecordSection>
  );
}
