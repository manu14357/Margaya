import { Link } from "@tanstack/react-router";
import { CalendarClock, CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PersonAvatar } from "@/components/module/module-people";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import type { AbsenceKind } from "@/fetchers/people/people";
import type { SkillState } from "@/fetchers/people/skills";
import { cn } from "@/lib/cn";
import type { ModuleSearch } from "@/lib/module-search";
import type { PeopleTab } from "./people-sections";

// What the people and skill screens share.

export const PERSON_RECORD = "person";
export const SKILL_RECORD = "skill";
export const HELD_SKILL_RECORD = "member_skill";

export const peopleLink = (
  workspaceId: string,
  tab: PeopleTab,
  search: ModuleSearch = {},
) => (
  <Link
    to="/dashboard/workspace/$workspaceId/people"
    params={{ workspaceId }}
    search={{ ...search, tab }}
  />
);

// A link given as `render` must not bring its own (empty) children or class:
// they would replace the button's.
export const personLink = (
  workspaceId: string,
  userId: string,
  children?: ReactNode,
) =>
  children === undefined ? (
    <Link
      to="/dashboard/workspace/$workspaceId/people/person/$userId"
      params={{ workspaceId, userId }}
    />
  ) : (
    <Link
      to="/dashboard/workspace/$workspaceId/people/person/$userId"
      params={{ workspaceId, userId }}
      className={TEXT_LINK}
    >
      {children}
    </Link>
  );

export const skillLink = (
  workspaceId: string,
  skillId: string,
  children?: ReactNode,
) =>
  children === undefined ? (
    <Link
      to="/dashboard/workspace/$workspaceId/people/skills/$skillId"
      params={{ workspaceId, skillId }}
    />
  ) : (
    <Link
      to="/dashboard/workspace/$workspaceId/people/skills/$skillId"
      params={{ workspaceId, skillId }}
      className={TEXT_LINK}
    >
      {children}
    </Link>
  );

/** A face and a name, as one line of a list. */
export function PersonLine({
  person,
  children,
}: {
  person: { name: string; image: string | null };
  /** Muted, after the name. */
  children?: ReactNode;
}) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-2">
      <PersonAvatar person={person} className="size-6 shrink-0" />
      <span className="min-w-0 truncate">{person.name}</span>
      {children && (
        <span className="min-w-0 truncate font-normal text-muted-foreground text-xs">
          {children}
        </span>
      )}
    </span>
  );
}

export const LEVELS = [1, 2, 3] as const;

export function useLevelLabels(): Record<number, string> {
  const { t } = useTranslation();
  return {
    1: t("people:skills.levels.1"),
    2: t("people:skills.levels.2"),
    3: t("people:skills.levels.3"),
  };
}

export function useAbsenceKindLabels(): Record<AbsenceKind, string> {
  const { t } = useTranslation();
  return {
    vacation: t("people:absences.kinds.vacation"),
    sick: t("people:absences.kinds.sick"),
    training: t("people:absences.kinds.training"),
    other: t("people:absences.kinds.other"),
  };
}

/** Until when a skill counts; in words and colour once it runs out. */
export function SkillExpiry({
  expiresOn,
  state,
}: {
  expiresOn: string | null;
  state: SkillState;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (!expiresOn) {
    return (
      <span className="text-muted-foreground text-xs">
        {t("people:skills.forGood")}
      </span>
    );
  }
  const date = day(expiresOn);
  if (state === "valid") {
    return (
      <span className="text-muted-foreground text-xs">
        {t("people:skills.until", { date })}
      </span>
    );
  }
  return (
    <Badge variant={state === "expired" ? "error" : "warning"}>
      {state === "expired" ? (
        <CircleAlert aria-hidden />
      ) : (
        <CalendarClock aria-hidden />
      )}
      {state === "expired"
        ? t("people:skills.expiredOn", { date })
        : t("people:skills.expiresOn", { date })}
    </Badge>
  );
}

export function LevelBadge({
  level,
  className,
}: {
  level: number;
  className?: string;
}) {
  const labels = useLevelLabels();
  return (
    <Badge
      variant={level === 1 ? "outline" : "secondary"}
      className={cn("gap-1.5", className)}
    >
      <LevelDots level={level} />
      {labels[level]}
    </Badge>
  );
}

/** One to three dots: the level without its words, for narrow cells. */
export function LevelDots({ level }: { level: number }) {
  return (
    <span aria-hidden className="inline-flex gap-0.5">
      {LEVELS.map((step) => (
        <span
          key={step}
          className={cn(
            "size-1.5 rounded-full",
            step <= level ? "bg-current" : "bg-current/25",
          )}
        />
      ))}
    </span>
  );
}
