import { SearchX, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  LoadError,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { MatrixQuery, SkillMatrix } from "@/fetchers/people/skills";
import { useSkillMatrix, useSkills } from "@/hooks/queries/people/use-skills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { GiveSkillDialog, type GiveTarget } from "./held-skill-dialogs";
import {
  LEVELS,
  LevelDots,
  PersonLine,
  personLink,
  skillLink,
  useLevelLabels,
} from "./people-ui";

type Cell = SkillMatrix["people"][number]["skills"][number];

const TONE: Record<Cell["state"], string> = {
  valid: "bg-success/10 text-success-foreground",
  expiring: "bg-warning/15 text-warning-foreground",
  expired: "bg-destructive/10 text-destructive-foreground",
};

/** People down, skills across: who can stand in for whom. */
export function SkillMatrixView({
  workspaceId,
  query,
}: {
  workspaceId: string;
  query: MatrixQuery;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const levels = useLevelLabels();
  const { canUpdateSkills } = useWorkspacePermission();
  const keeps = canUpdateSkills();
  const matrix = useSkillMatrix(workspaceId, query);
  const list = useSkills(workspaceId, keeps);
  const [giving, setGiving] = useState<GiveTarget | null>(null);

  if (matrix.isPending) return <RowsSkeleton />;
  if (!matrix.data) {
    return <LoadError onRetry={() => void matrix.refetch()} />;
  }
  const { skills, people, truncated } = matrix.data;
  if (skills.length === 0 || people.length === 0) {
    return (
      <EmptyState
        icon={<SearchX aria-hidden />}
        title={t("people:skills.matrix.emptyTitle")}
        description={t("people:skills.matrix.emptyDescription")}
      />
    );
  }
  const words = (cell: Cell | undefined) =>
    cell
      ? [
          levels[cell.level],
          cell.expiresOn &&
            (cell.state === "expired"
              ? t("people:skills.expiredOn", { date: day(cell.expiresOn) })
              : t("people:skills.until", { date: day(cell.expiresOn) })),
        ]
          .filter(Boolean)
          .join(", ")
      : t("people:skills.matrix.none");

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-border/50 border-b px-3 py-2 text-muted-foreground text-xs sm:px-4">
        {LEVELS.map((level) => (
          <span key={level} className="inline-flex items-center gap-1.5">
            <LevelDots level={level} />
            {levels[level]}
          </span>
        ))}
        {(["expiring", "expired"] as const).map((state) => (
          <span key={state} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className={cn("size-3 rounded-sm", TONE[state])}
            />
            {state === "expiring"
              ? t("people:skills.matrix.expiring")
              : t("people:skills.matrix.expired")}
          </span>
        ))}
      </div>
      {truncated && (
        <p className="flex items-center gap-2 px-3 py-2 text-sm text-warning-foreground sm:px-4">
          <TriangleAlert aria-hidden className="size-4 shrink-0" />
          {t("people:skills.matrix.truncated", { count: people.length })}
        </p>
      )}
      <section
        aria-label={t("people:skills.matrix.label")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: scrolls sideways by keyboard
        tabIndex={0}
        className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Table className="w-auto min-w-full">
          <TableHeader>
            <TableRow>
              <TableHead className="sticky start-0 z-10 h-auto min-w-36 bg-background py-2 align-bottom text-xs leading-4 sm:min-w-52">
                {t("people:skills.matrix.person")}
              </TableHead>
              {skills.map((skill) => (
                <TableHead
                  key={skill.id}
                  className="h-auto w-28 min-w-20 max-w-28 whitespace-normal py-2 text-center align-bottom text-xs leading-4"
                >
                  {skillLink(workspaceId, skill.id, skill.name)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.map((person) => (
              <TableRow key={person.id}>
                <th
                  scope="row"
                  className="sticky start-0 z-10 max-w-40 bg-background px-2.5 py-1 text-start font-medium text-[13px] sm:max-w-64"
                >
                  {personLink(
                    workspaceId,
                    person.id,
                    <PersonLine person={person}>
                      <span className="max-sm:hidden">{person.title}</span>
                    </PersonLine>,
                  )}
                </th>
                {skills.map((skill) => {
                  const cell = person.skills.find(
                    ({ skillId }) => skillId === skill.id,
                  );
                  const text = words(cell);
                  const mark = cell ? <LevelDots level={cell.level} /> : null;
                  const look = cn(
                    "mx-auto flex h-7 w-full min-w-14 items-center justify-center rounded-sm text-xs pointer-coarse:h-9",
                    cell ? TONE[cell.state] : "text-muted-foreground",
                  );
                  return (
                    <TableCell key={skill.id} className="p-1 text-center">
                      {keeps ? (
                        <button
                          type="button"
                          title={text}
                          aria-label={t("people:skills.matrix.cell", {
                            name: person.name,
                            skill: skill.name,
                            state: text,
                          })}
                          className={cn(
                            look,
                            "group cursor-pointer outline-none hover:ring-1 hover:ring-border focus-visible:ring-2 focus-visible:ring-ring",
                          )}
                          onClick={() =>
                            setGiving({
                              skill: {
                                id: skill.id,
                                name: skill.name,
                                validDays:
                                  list.data?.skills.find(
                                    ({ id }) => id === skill.id,
                                  )?.validDays ?? null,
                              },
                              person: { id: person.id, name: person.name },
                            })
                          }
                        >
                          {mark ?? (
                            <span
                              aria-hidden
                              className="opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                            >
                              +
                            </span>
                          )}
                        </button>
                      ) : (
                        <span className={look} title={text}>
                          <span className="sr-only">{text}</span>
                          {mark}
                        </span>
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      {giving && (
        <GiveSkillDialog
          workspaceId={workspaceId}
          target={giving}
          onClose={() => setGiving(null)}
        />
      )}
    </>
  );
}
