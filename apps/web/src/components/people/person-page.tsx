import { useNavigate } from "@tanstack/react-router";
import {
  CalendarOff,
  GraduationCap,
  History,
  Lock,
  Pencil,
  Plus,
  SearchX,
  UserRound,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  EmptyState,
  LoadError,
  MetaLine,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { PersonAvatar } from "@/components/module/module-people";
import PageTitle from "@/components/page-title";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import {
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { PersonTrainingSection } from "@/components/training/person-training";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  Absence,
  PersonDetail,
  PersonFieldValue,
} from "@/fetchers/people/people";
import { useAbsences, usePerson } from "@/hooks/queries/people/use-people";
import { usePersonSkills } from "@/hooks/queries/people/use-skills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatNumber } from "@/lib/format";
import { shiftSpanText } from "@/lib/hours";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { addDays, dayOf } from "@/lib/schedule/zoned";
import { AbsenceDialog, usePlannable } from "./absence-dialogs";
import { AbsenceRow } from "./absences-tab";
import { GiveSkillDialog } from "./held-skill-dialogs";
import { HeldSkillRows } from "./held-skills";
import { usePersonHistory } from "./people-history";
import { PERSON_RECORD, PersonLine, peopleLink, personLink } from "./people-ui";
import { PersonEditDialog } from "./person-edit-dialog";

const VIEWS = ["profile", "skills", "absences", "history"] as const;
type View = (typeof VIEWS)[number];

type PersonPageProps = {
  workspaceId: string;
  userId: string;
  search: ModuleSearch;
};

/** One person: their work, their team, what they can do, when they are away. */
export function PersonPage({ workspaceId, userId, search }: PersonPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="people">
      <PageTitle title={t("people:title")} />
      <PersonLoader workspaceId={workspaceId} userId={userId} search={search} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while People is off. */
function PersonLoader({ workspaceId, userId, search }: PersonPageProps) {
  const { t } = useTranslation();
  const person = usePerson(workspaceId, userId);
  const missing =
    person.error instanceof HttpError &&
    (person.error.status === 404 || person.error.status === 403);
  const back = (
    <TopBarBack
      label={t("people:people.back")}
      link={peopleLink(workspaceId, "people")}
    />
  );
  if (person.data && !missing) {
    return (
      <PersonView
        key={person.data.id}
        workspaceId={workspaceId}
        person={person.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("people:title")} back={back} />
      <Layout.Content>
        {person.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("people:people.notFoundTitle")}
            description={t("people:people.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void person.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function PersonView({
  workspaceId,
  person,
  back,
  search,
}: {
  workspaceId: string;
  person: PersonDetail;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { canReadSkills } = useWorkspacePermission();
  const history = usePersonHistory();
  const [editing, setEditing] = useState(false);
  const skills = canReadSkills();
  const shown = VIEWS.filter((one) => one !== "skills" || skills);
  const view: View = shown.find((one) => one === search.view) ?? "profile";
  const mine = user?.id === person.id;
  const hasOwn = person.can.edit || person.can.editOwn;

  return (
    <>
      <RecordPageShell
        title={person.name}
        place={t("people:title")}
        back={back}
        thumbnail={<PersonAvatar person={person} className="size-14" />}
        status={
          person.awayToday && (
            <Badge variant="warning">{t("people:people.awayToday")}</Badge>
          )
        }
        meta={
          <MetaLine
            parts={[
              person.title,
              person.department?.name,
              mine && t("people:people.you"),
            ]}
          />
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={PERSON_RECORD}
              recordId={person.id}
              name={person.name}
              path={`people/person/${person.id}`}
            />
            {hasOwn && (
              <RecordPrimaryAction
                icon={Pencil}
                label={t("people:people.edit.action")}
                onClick={() => setEditing(true)}
              />
            )}
          </>
        }
        tabs={[
          {
            value: "profile",
            label: t("people:people.page.profile"),
            icon: UserRound,
          },
          ...(skills
            ? [
                {
                  value: "skills",
                  label: t("people:tabs.skills"),
                  icon: GraduationCap,
                },
              ]
            : []),
          {
            value: "absences",
            label: t("people:tabs.absences"),
            icon: CalendarOff,
          },
          {
            value: "history",
            label: t("people:people.page.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/people/person/$userId",
            params: { workspaceId, userId: person.id },
            search: next === "profile" ? {} : { view: next },
            replace: true,
          })
        }
        propertiesOpen
        properties={
          <PersonProperties workspaceId={workspaceId} person={person} />
        }
      >
        {view === "profile" && (
          <Profile workspaceId={workspaceId} person={person} />
        )}
        {view === "skills" && (
          <div className="flex min-w-0 flex-col gap-8">
            <PersonSkills workspaceId={workspaceId} person={person} />
            <PersonTrainingSection
              workspaceId={workspaceId}
              userId={person.id}
            />
          </div>
        )}
        {view === "absences" && (
          <PersonAbsences workspaceId={workspaceId} person={person} />
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={PERSON_RECORD}
            recordId={person.id}
            {...history}
          />
        )}
      </RecordPageShell>
      {editing && (
        <PersonEditDialog
          workspaceId={workspaceId}
          person={person}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

const Unset = () => (
  <span className="text-muted-foreground" aria-hidden>
    —
  </span>
);

function PersonProperties({
  workspaceId,
  person,
}: {
  workspaceId: string;
  person: PersonDetail;
}) {
  const { t } = useTranslation();
  const day = useDay();
  return (
    <div className="flex flex-col gap-3">
      <PropertyPanel title={t("people:people.page.details")}>
        {person.email && (
          <PropertyRow label={t("people:people.fields.email")}>
            <a
              href={`mailto:${person.email}`}
              className={`${TEXT_LINK} min-w-0 truncate`}
            >
              {person.email}
            </a>
          </PropertyRow>
        )}
        <PropertyRow label={t("people:people.fields.phone")}>
          {person.phone ? (
            <a href={`tel:${person.phone}`} className={TEXT_LINK}>
              {person.phone}
            </a>
          ) : (
            <Unset />
          )}
        </PropertyRow>
        <PropertyRow label={t("people:people.fields.department")}>
          {person.department?.name ?? <Unset />}
        </PropertyRow>
        <PropertyRow label={t("people:people.fields.manager")}>
          {person.manager ? (
            personLink(
              workspaceId,
              person.manager.id,
              <PersonLine person={person.manager} />,
            )
          ) : (
            <Unset />
          )}
        </PropertyRow>
        <PropertyRow label={t("people:people.fields.site")}>
          {person.site?.name ?? <Unset />}
        </PropertyRow>
        <PropertyRow label={t("people:people.fields.shift")}>
          {person.shift ? (
            <>
              {person.shift.name}
              <span className="text-muted-foreground text-xs tabular-nums">
                {shiftSpanText(person.shift.startTime, person.shift.endTime)}
              </span>
            </>
          ) : (
            <Unset />
          )}
        </PropertyRow>
        <PropertyRow label={t("people:people.fields.workCenter")}>
          {person.workCenter?.name ?? <Unset />}
        </PropertyRow>
      </PropertyPanel>
      {person.sees.employment && (
        <>
          <PropertyPanel title={t("people:people.page.employment")}>
            <PropertyRow label={t("people:people.fields.employeeNumber")}>
              {person.employeeNumber ?? <Unset />}
            </PropertyRow>
            <PropertyRow label={t("people:people.fields.startedOn")}>
              {person.startedOn ? day(person.startedOn) : <Unset />}
            </PropertyRow>
            <PropertyRow label={t("people:people.fields.weeklyHours")}>
              {person.weeklyHours ? (
                formatNumber(Number(person.weeklyHours))
              ) : (
                <Unset />
              )}
            </PropertyRow>
          </PropertyPanel>
          <PrivacyNote>{t("people:people.page.employmentPrivate")}</PrivacyNote>
        </>
      )}
    </div>
  );
}

function PrivacyNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-muted-foreground text-xs">
      <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      {children}
    </p>
  );
}

function useFieldText() {
  const { t } = useTranslation();
  const day = useDay();
  return ({ type, value }: PersonFieldValue) =>
    value === null
      ? null
      : typeof value === "boolean"
        ? value
          ? t("people:people.yes")
          : t("people:people.no")
        : typeof value === "number"
          ? formatNumber(value)
          : type === "date"
            ? day(value)
            : value;
}

/** Their own fields, what the managers wrote down, and their team. */
function Profile({
  workspaceId,
  person,
}: {
  workspaceId: string;
  person: PersonDetail;
}) {
  const { t } = useTranslation();
  const fieldText = useFieldText();
  const filled = person.fields.filter(
    (field) => field.value !== null || field.editable || person.can.edit,
  );
  const nothing =
    filled.length === 0 &&
    person.reports.length === 0 &&
    !person.sees.privateNotes;
  if (nothing) {
    return <SectionEmpty>{t("people:people.page.nothingMore")}</SectionEmpty>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {filled.length > 0 && (
        <RecordSection
          id="person-fields"
          title={t("people:people.page.fields")}
        >
          <dl className="divide-y divide-border/60 rounded-md border border-border bg-card">
            {filled.map((field) => (
              <div
                key={field.id}
                className="grid gap-x-4 gap-y-0.5 px-3 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)]"
              >
                <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
                  <span className="min-w-0 break-words">{field.label}</span>
                  {field.isPrivate && (
                    <Lock
                      role="img"
                      aria-label={t("people:people.privateField")}
                      className="size-3 shrink-0"
                    />
                  )}
                </dt>
                <dd className="min-w-0 break-words text-sm">
                  {fieldText(field) ?? <Unset />}
                </dd>
              </div>
            ))}
          </dl>
        </RecordSection>
      )}
      {person.reports.length > 0 && (
        <RecordSection id="person-team" title={t("people:people.page.team")}>
          <SectionList>
            {person.reports.map((one) => (
              <li key={one.id} className="px-3 py-2 text-sm">
                {personLink(
                  workspaceId,
                  one.id,
                  <PersonLine person={one}>{one.title}</PersonLine>,
                )}
              </li>
            ))}
          </SectionList>
        </RecordSection>
      )}
      {person.sees.privateNotes && (
        <RecordSection
          id="person-notes"
          title={t("people:people.fields.privateNotes")}
        >
          {person.privateNotes ? (
            <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-card px-3 py-2.5 text-sm">
              {person.privateNotes}
            </p>
          ) : (
            <SectionEmpty>{t("people:people.page.noNotes")}</SectionEmpty>
          )}
          <PrivacyNote>{t("people:people.page.notesPrivate")}</PrivacyNote>
        </RecordSection>
      )}
    </div>
  );
}

function PersonSkills({
  workspaceId,
  person,
}: {
  workspaceId: string;
  person: PersonDetail;
}) {
  const { t } = useTranslation();
  const { canUpdateSkills } = useWorkspacePermission();
  const skills = usePersonSkills(workspaceId, person.id);
  const [giving, setGiving] = useState(false);
  return (
    <RecordSection
      id="person-skills"
      title={t("people:tabs.skills")}
      actions={
        canUpdateSkills() && (
          <Button size="xs" variant="outline" onClick={() => setGiving(true)}>
            <Plus aria-hidden />
            {t("people:skills.give.toPerson")}
          </Button>
        )
      }
    >
      {skills.isPending ? (
        <RowsSkeleton rows={3} />
      ) : !skills.data ? (
        <LoadError onRetry={() => void skills.refetch()} />
      ) : skills.data.length === 0 ? (
        <SectionEmpty>{t("people:skills.noneYet")}</SectionEmpty>
      ) : (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <HeldSkillRows
            workspaceId={workspaceId}
            held={skills.data}
            show="skill"
          />
        </div>
      )}
      {giving && (
        <GiveSkillDialog
          workspaceId={workspaceId}
          target={{ skill: null, person }}
          onClose={() => setGiving(false)}
        />
      )}
    </RecordSection>
  );
}

const LOOK_BACK = 90;
const LOOK_AHEAD = 180;

function PersonAbsences({
  workspaceId,
  person,
}: {
  workspaceId: string;
  person: PersonDetail;
}) {
  const { t } = useTranslation();
  const [today] = useState(() =>
    dayOf(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
  const absences = useAbsences(workspaceId, {
    from: addDays(today, -LOOK_BACK),
    to: addDays(today, LOOK_AHEAD),
    userId: person.id,
  });
  const plannable = usePlannable(workspaceId, false);
  const [open, setOpen] = useState<Absence | "new" | null>(null);
  const all = absences.data?.absences ?? [];
  const groups = [
    {
      key: "ahead",
      title: t("people:absences.ahead"),
      rows: all.filter((one) => one.endsOn >= today),
    },
    {
      key: "past",
      title: t("people:absences.past"),
      rows: all.filter((one) => one.endsOn < today).reverse(),
    },
  ];
  return (
    <>
      {absences.isPending ? (
        <RowsSkeleton rows={3} />
      ) : !absences.data ? (
        <LoadError onRetry={() => void absences.refetch()} />
      ) : (
        <div className="flex min-w-0 flex-col gap-8">
          {groups.map(
            (group) =>
              (group.key === "ahead" || group.rows.length > 0) && (
                <RecordSection
                  key={group.key}
                  id={`person-absences-${group.key}`}
                  title={group.title}
                  actions={
                    group.key === "ahead" &&
                    person.can.planAbsence && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setOpen("new")}
                      >
                        <Plus aria-hidden />
                        {t("people:absences.add")}
                      </Button>
                    )
                  }
                >
                  {group.rows.length === 0 ? (
                    <SectionEmpty>
                      {t("people:absences.noneAhead")}
                    </SectionEmpty>
                  ) : (
                    <SectionList>
                      {group.rows.map((absence) => (
                        <li key={absence.id}>
                          <AbsenceRow
                            hideName
                            absence={absence}
                            onOpen={setOpen}
                          />
                        </li>
                      ))}
                    </SectionList>
                  )}
                </RecordSection>
              ),
          )}
        </div>
      )}
      {open && (
        <AbsenceDialog
          workspaceId={workspaceId}
          absence={open === "new" ? null : open}
          userId={person.id}
          plannable={
            plannable === "all"
              ? "all"
              : [{ id: person.id, name: person.name, image: person.image }]
          }
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
