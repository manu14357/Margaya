import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, PanelsLeftRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useCustomizeSidebarDialog } from "@/components/common/customize-sidebar-dialog";
import {
  SettingsEmptyState,
  SettingsPage,
  SettingsGroup as SettingsRows,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import {
  type SettingsEntry,
  type SettingsGroup,
  searchSettings,
} from "./settings-catalog";
import { SettingsSearchField } from "./settings-nav";
import { useSettingsCatalog } from "./use-settings-catalog";

/**
 * Settings' front page: one card per group (Workspace, Work, Manufacturing,
 * Security and access, Integrations, Account), each listing its pages, and
 * a search over every page's name and search words.
 */
export function SettingsOverview() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { groups, isLoading } = useSettingsCatalog();
  const [term, setTerm] = useState("");
  const results = searchSettings(groups, term);

  return (
    <SettingsPage
      title={t("navigation:page.settingsTitle")}
      documentTitle={t("navigation:page.settingsTitle")}
      description={t("settings:hub.overview.description")}
      width="wide"
    >
      <SettingsSearchField
        className="w-full sm:max-w-md"
        value={term}
        onChange={setTerm}
        onSubmit={() => {
          const first = results[0];
          if (first) void navigate({ to: first.to });
        }}
      />
      {term.trim() ? (
        results.length === 0 ? (
          <SettingsEmptyState
            title={t("settings:hub.search.empty")}
            description={t("settings:hub.search.emptyHint")}
          />
        ) : (
          <section aria-label={t("settings:hub.search.results")}>
            <SettingsRows>
              {results.map((entry) => (
                <EntryLink
                  key={`${entry.group}-${entry.id}`}
                  entry={entry}
                  hint={entry.groupLabel}
                  className="px-4 py-2.5"
                />
              ))}
            </SettingsRows>
          </section>
        )
      ) : isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((card) => (
            <Skeleton key={card} className="h-48 rounded-lg" />
          ))}
        </div>
      ) : (
        <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map((group) => (
            <GroupCard key={group.id} group={group} />
          ))}
        </div>
      )}
    </SettingsPage>
  );
}

function GroupCard({ group }: { group: SettingsGroup }) {
  const { t } = useTranslation();
  const { canManageWebhooks, isCheckingPermissions } = useWorkspacePermission();
  const openCustomize = useCustomizeSidebarDialog((state) => state.setOpen);
  const Icon = group.icon;
  const headingId = `settings-group-${group.id}`;

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4"
      data-group={group.id}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4"
        >
          <Icon />
        </span>
        <div className="min-w-0 flex-1">
          <h2
            id={headingId}
            className="font-semibold text-foreground text-sm leading-5"
          >
            {group.label}
          </h2>
          <p className="text-[13px] text-muted-foreground leading-5">
            {group.description}
          </p>
        </div>
      </div>
      <ul className="-mx-1.5 flex flex-col">
        {group.entries.map((entry) => (
          <li key={entry.id}>
            <EntryLink entry={entry} className="rounded-md px-1.5 py-1.5" />
          </li>
        ))}
      </ul>
      {group.id === "manufacturing" &&
        !isCheckingPermissions &&
        canManageWebhooks() && (
          <Button
            variant="ghost"
            size="xs"
            className="self-start text-muted-foreground"
            onClick={() => openCustomize(true)}
          >
            <PanelsLeftRight aria-hidden />
            {t("settings:hub.overview.manageApps")}
          </Button>
        )}
    </section>
  );
}

function EntryLink({
  entry,
  hint,
  className,
}: {
  entry: SettingsEntry;
  hint?: string;
  className?: string;
}) {
  const Icon = entry.icon;
  return (
    <Link
      to={entry.to}
      className={`flex min-w-0 items-center gap-2.5 text-foreground text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${className ?? ""}`}
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      {hint && (
        <span className="shrink-0 truncate text-muted-foreground text-xs">
          {hint}
        </span>
      )}
      <ChevronRight
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground/70 rtl:rotate-180"
      />
    </Link>
  );
}
