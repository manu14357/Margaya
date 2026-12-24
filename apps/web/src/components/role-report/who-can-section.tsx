import { statement } from "@margaya/permissions";
import { Check, KeyRound, Search, ShieldQuestion, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsSection,
} from "@/components/settings-layout";
import { useRoleLabel } from "@/components/team/invite-role-select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWhoCan } from "@/hooks/queries/role-report/use-who-can";
import { cn } from "@/lib/cn";
import { formatRelativeTime } from "@/lib/format";
import { getInitials } from "@/lib/get-initials";

type Option = { value: string; label: string; resource: string };

/**
 * "Who can do what" on the roles page: pick one permission, see the members
 * whose workspace role grants it and every role with whether it does. The
 * labels come from the roles page so both read the same.
 */
export function WhoCanSection({
  workspaceId,
  hiddenResources,
  resourceLabel,
  permissionLabel,
}: {
  workspaceId: string;
  hiddenResources: ReadonlySet<string>;
  resourceLabel: (resource: string) => string;
  permissionLabel: (resource: string, action: string) => string;
}) {
  const { t } = useTranslation();
  const [permission, setPermission] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const groups = useMemo(() => {
    const known = statement as Record<string, readonly string[]>;
    return Object.keys(known)
      .filter((resource) => !hiddenResources.has(resource))
      .map((resource) => ({
        resource,
        label: resourceLabel(resource),
        options: (known[resource] ?? []).map<Option>((action) => ({
          value: `${resource}:${action}`,
          label: permissionLabel(resource, action),
          resource,
        })),
      }));
  }, [hiddenResources, resourceLabel, permissionLabel]);

  const shown = useMemo(() => {
    // "delete tasks" is the action of one label and the resource of another,
    // so each word may match anywhere.
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return groups;
    return groups
      .map((group) => ({
        ...group,
        options: group.options.filter((option) => {
          const text =
            `${option.label} ${group.label} ${option.value}`.toLowerCase();
          return words.every((word) => text.includes(word));
        }),
      }))
      .filter((group) => group.options.length > 0);
  }, [groups, search]);

  const chosen = groups
    .flatMap((group) => group.options)
    .find((option) => option.value === permission);

  return (
    <SettingsSection
      title={t("settings:whoCan.title")}
      description={t("settings:whoCan.description")}
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-2">
          <div className="relative">
            <Search
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("settings:whoCan.search")}
              aria-label={t("settings:whoCan.search")}
              className="ps-8"
            />
          </div>
          <nav
            className="max-h-72 overflow-y-auto rounded-lg border bg-card p-1 md:max-h-96"
            aria-label={t("settings:whoCan.permission")}
          >
            {shown.length === 0 && (
              <p className="px-2 py-1.5 text-muted-foreground text-sm">
                {t("settings:whoCan.noMatch")}
              </p>
            )}
            {shown.map((group) => (
              <section key={group.resource} aria-label={group.label}>
                <h4 className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs">
                  {group.label}
                </h4>
                {group.options.map((option) => {
                  const selected = option.value === permission;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setPermission(option.value)}
                      className={cn(
                        "flex min-h-8 w-full items-center gap-2 rounded px-2 py-1 text-start text-sm outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                        selected && "bg-accent text-accent-foreground",
                      )}
                    >
                      <span className="min-w-0 flex-1 break-words">
                        {option.label}
                      </span>
                      {selected && (
                        <Check aria-hidden className="size-3.5 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </section>
            ))}
          </nav>
        </div>
        <div className="min-w-0" aria-live="polite">
          {chosen ? (
            <WhoCanResult
              workspaceId={workspaceId}
              permission={chosen.value}
              title={`${resourceLabel(chosen.resource)}: ${chosen.label}`}
            />
          ) : (
            <SettingsEmptyState
              icon={<ShieldQuestion aria-hidden />}
              title={t("settings:whoCan.prompt")}
            />
          )}
        </div>
      </div>
    </SettingsSection>
  );
}

function WhoCanResult({
  workspaceId,
  permission,
  title,
}: {
  workspaceId: string;
  permission: string;
  title: string;
}) {
  const { t, i18n } = useTranslation();
  const roleLabel = useRoleLabel();
  const report = useWhoCan(workspaceId, permission);
  const data = report.data?.permission === permission ? report.data : undefined;
  const label = (role: string) =>
    role
      .split(",")
      .map((name) => roleLabel(name.trim()))
      .join(", ");

  if (report.isError) {
    return (
      <SettingsGroup>
        <SettingsGroupMessage tone="error">
          {t("settings:whoCan.error")}{" "}
          <Button
            variant="link"
            size="xs"
            onClick={() => void report.refetch()}
          >
            {t("settings:whoCan.retry")}
          </Button>
        </SettingsGroupMessage>
      </SettingsGroup>
    );
  }
  if (!data) {
    return (
      <div role="status" aria-label={t("settings:whoCan.loading")}>
        <SettingsGroup>
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="size-7 rounded-full" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </SettingsGroup>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="break-words font-medium text-sm">{title}</h3>
        <p className="text-muted-foreground text-xs">
          {t("settings:whoCan.members", { count: data.members.length })}
        </p>
      </div>

      <div className="space-y-2">
        <p className="font-medium text-muted-foreground text-xs">
          {t("settings:whoCan.roles")}
        </p>
        <ul className="flex flex-wrap gap-1.5">
          {data.roles.map((role) => (
            <li key={role.role}>
              <Badge
                variant={role.grants ? "secondary" : "outline"}
                className={cn(!role.grants && "text-muted-foreground")}
              >
                {role.grants ? <Check aria-hidden /> : <X aria-hidden />}
                <span>{label(role.role)}</span>
                <span className="sr-only">
                  {role.grants
                    ? t("settings:whoCan.grants")
                    : t("settings:whoCan.doesNotGrant")}
                </span>
                <span className="font-normal text-muted-foreground">
                  {t("settings:whoCan.roleMembers", {
                    count: role.memberCount,
                  })}
                </span>
              </Badge>
            </li>
          ))}
        </ul>
      </div>

      {data.members.length === 0 ? (
        <SettingsGroup>
          <SettingsGroupMessage>
            {t("settings:whoCan.nobody")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : (
        <SettingsGroup>
          <ul aria-label={title}>
            {data.members.map((member) => (
              <li
                key={member.id}
                className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0"
              >
                <Avatar className="size-7">
                  {member.image && <AvatarImage src={member.image} alt="" />}
                  <AvatarFallback className="text-[10px]">
                    {getInitials(member.name)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 truncate font-medium text-sm">
                      {member.name}
                    </span>
                    {member.kind === "agent" && (
                      <Badge variant="outline" size="sm">
                        {t("settings:whoCan.agent")}
                      </Badge>
                    )}
                  </div>
                  <p className="truncate text-muted-foreground text-xs">
                    {[
                      member.email,
                      t("settings:whoCan.via", { role: label(member.role) }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {member.projectsOnly && (
                    <p className="text-muted-foreground text-xs">
                      {t("settings:whoCan.projectsOnly")}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </SettingsGroup>
      )}
      {(data.apiKeys?.length ?? 0) > 0 && (
        <div className="space-y-2">
          <p className="font-medium text-muted-foreground text-xs">
            {t("settings:whoCan.apiKeys", { count: data.apiKeys.length })}
          </p>
          <SettingsGroup>
            <ul aria-label={t("settings:whoCan.apiKeysLabel", { title })}>
              {data.apiKeys.map((key) => {
                const owner = data.members.find(
                  (member) => member.id === key.ownerId,
                );
                return (
                  <li
                    key={key.id}
                    className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0"
                  >
                    <KeyRound
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-sm">
                        {key.name || t("settings:whoCan.unnamedKey")}
                      </p>
                      <p className="break-words text-muted-foreground text-xs">
                        {[
                          t("settings:whoCan.keyOwner", {
                            name: owner?.name ?? "",
                          }),
                          t(`settings:whoCan.keyAccess.${key.access}`),
                          key.projectsOnly
                            ? t("settings:whoCan.keyProjectsOnly")
                            : null,
                          key.lastUsedAt
                            ? t("settings:whoCan.keyUsed", {
                                time: formatRelativeTime(
                                  key.lastUsedAt,
                                  i18n?.resolvedLanguage,
                                ),
                              })
                            : t("settings:whoCan.keyNeverUsed"),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </SettingsGroup>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        {t("settings:whoCan.note")}
      </p>
    </div>
  );
}
