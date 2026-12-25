import { SearchX, Upload, UserRound } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { SiteFilter, useSearchText } from "@/components/inventory/list-parts";
import { CsvButton } from "@/components/lots/csv-button";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { RecordImportDialog } from "@/components/record-import/record-import-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  exportPeople,
  type PeopleQuery,
  type PersonRow,
} from "@/fetchers/people/people";
import { useImportPeople } from "@/hooks/mutations/people/use-people-mutations";
import { useDepartments, usePeople } from "@/hooks/queries/people/use-people";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { PersonLine, personLink } from "./people-ui";
import { DepartmentPicker } from "./person-picker";

const IMPORT_COLUMNS =
  "email, employee_number, title, department, manager_email, site, shift, work_center, phone, weekly_hours, started_on";

/** The address as the API's filters. */
export function peopleQuery(search: ModuleSearch): PeopleQuery {
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(search.departmentId ? { departmentId: search.departmentId } : {}),
    ...(search.siteId ? { siteId: search.siteId } : {}),
    ...(search.view === "team" ? { team: "true" as const } : {}),
    ...(search.view === "away" ? { away: "true" as const } : {}),
  };
}

/** Everybody in the workspace: what they do and where they belong. */
export function PeopleTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { canUpdatePeople } = useWorkspacePermission();
  const manages = canUpdatePeople();
  const query = peopleQuery(search);
  const people = usePeople(workspaceId, query);
  const departments = useDepartments(workspaceId);
  const load = useImportPeople(workspaceId);
  const [importing, setImporting] = useState(false);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));

  const rows = people.data?.pages.flatMap((page) => page.people) ?? [];
  const hasTeam = people.data?.pages[0]?.hasTeam ?? false;
  const clear = () => {
    setText("");
    onSearchChange({ q: "", departmentId: "", siteId: "", view: "" });
  };

  return (
    <>
      <PageActions>
        {user && (
          <HeaderAction
            variant="outline"
            icon={UserRound}
            label={t("people:people.mine")}
            tip="page.primary"
            render={personLink(workspaceId, user.id)}
          />
        )}
        {manages && (
          <MoreActions
            actions={[
              {
                id: "import",
                label: t("people:people.import.action"),
                icon: Upload,
                onSelect: () => setImporting(true),
              },
            ]}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          manages && rows.length > 0 ? (
            <CsvButton
              name="people"
              download={() => exportPeople(workspaceId, query)}
            />
          ) : undefined
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("people:people.search")}
        />
        {((departments.data?.length ?? 0) > 0 || search.departmentId) && (
          <DepartmentPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("people:people.department")}
            noneLabel={t("people:people.allDepartments")}
            value={search.departmentId ?? null}
            onChange={(id) => onSearchChange({ departmentId: id ?? "" })}
          />
        )}
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("people:people.who.label")}
          noneLabel={t("people:people.who.all")}
          value={
            search.view === "team" || search.view === "away"
              ? search.view
              : null
          }
          onChange={(view) => onSearchChange({ view: view ?? "" })}
          options={[
            ...(hasTeam || search.view === "team"
              ? [{ value: "team", label: t("people:people.who.team") }]
              : []),
            { value: "away", label: t("people:people.who.away") },
          ]}
        />
      </ListToolbar>

      {people.isPending ? (
        <RowsSkeleton />
      ) : people.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void people.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<SearchX aria-hidden />}
          title={
            search.view === "away"
              ? t("people:people.nobodyAway")
              : t("people:people.noMatchTitle")
          }
          description={t("people:people.noMatchDescription")}
          action={
            <Button variant="outline" size="sm" onClick={clear}>
              {t("people:people.clear")}
            </Button>
          }
        />
      ) : (
        <>
          <ListRows label={t("people:tabs.people")}>
            {rows.map((person) => (
              <li key={person.id}>
                <PersonListRow workspaceId={workspaceId} person={person} />
              </li>
            ))}
          </ListRows>
          {people.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button
                variant="outline"
                size="sm"
                loading={people.isFetchingNextPage}
                onClick={() => void people.fetchNextPage()}
              >
                {t("people:people.more")}
              </Button>
            </div>
          )}
        </>
      )}
      {manages && (
        <RecordImportDialog
          open={importing}
          onOpenChange={setImporting}
          title={t("people:people.import.title")}
          description={t("people:people.import.description")}
          columns={IMPORT_COLUMNS}
          importKind="people"
          send={load.mutateAsync}
          pending={load.isPending}
        />
      )}
    </>
  );
}

function PersonListRow({
  workspaceId,
  person,
}: {
  workspaceId: string;
  person: PersonRow;
}) {
  const { t } = useTranslation();
  return (
    <ListRowLink
      link={personLink(workspaceId, person.id)}
      title={<PersonLine person={person}>{person.title}</PersonLine>}
      meta={
        <>
          {person.awayToday && (
            <Badge variant="warning">{t("people:people.awayToday")}</Badge>
          )}
          <MetaLine
            parts={[
              person.department?.name,
              person.site?.name,
              person.shift?.name,
            ]}
          />
        </>
      }
    />
  );
}
