import { Link } from "@tanstack/react-router";
import { Lightbulb, Plus, SearchX } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DraftIdeaAnswer,
  GroupIdeasButton,
} from "@/components/ai-people/idea-help";
import { PageActions } from "@/components/common/page-actions";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetPanel,
} from "@/components/ui/sheet";
import { SheetHeaderBar } from "@/components/ui/sheet-header-bar";
import { Textarea } from "@/components/ui/textarea";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { Suggestion } from "@/fetchers/people/suggestions";
import { useSuggestionMutations } from "@/hooks/mutations/people/use-suggestion-mutations";
import { useSuggestions } from "@/hooks/queries/people/use-suggestions";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { PersonLine } from "./people-ui";
import { IdeaToTaskDialog, NewIdeaDialog } from "./suggestion-dialogs";

const SCOPES = ["mine", "all"] as const;
type Scope = (typeof SCOPES)[number];
const STATUSES = ["open", "closed", "any"] as const;
type StatusFilter = (typeof STATUSES)[number];

/**
 * The suggestion box. Everybody sees their own ideas and the answers;
 * reviewers see every idea, never who sent an anonymous one.
 */
export function SuggestionsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { canCreateSuggestions, canManageSuggestions } =
    useWorkspacePermission();
  const reviews = canManageSuggestions();
  const sends = canCreateSuggestions();
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const scope: Scope = reviews
    ? (SCOPES.find((one) => one === search.view) ?? "all")
    : "mine";
  const status: StatusFilter =
    STATUSES.find((one) => one === search.status) ?? "open";
  const ideas = useSuggestions(workspaceId, {
    scope,
    ...(status === "any" ? {} : { status }),
  });
  // An idea that was closed left this list: the next filter must not open it.
  const filter = (next: ModuleSearch) => {
    setOpenId(null);
    onSearchChange(next);
  };
  const rows = ideas.data?.suggestions ?? [];
  const counts = ideas.data?.counts;
  const opened = rows.find((row) => row.id === openId) ?? null;
  const scopeLabels: Record<Scope, string> = {
    mine: t("people:suggestions.scopes.mine"),
    all: t("people:suggestions.scopes.all"),
  };
  const statusLabels: Record<StatusFilter, string> = {
    open: counts
      ? t("people:suggestions.statusCount.open", { count: counts.open })
      : t("people:suggestions.status.open"),
    closed: counts
      ? t("people:suggestions.statusCount.closed", { count: counts.closed })
      : t("people:suggestions.status.closed"),
    any: t("people:suggestions.status.any"),
  };

  return (
    <>
      <PageActions>
        {sends && (
          <HeaderAction
            icon={Plus}
            label={t("people:suggestions.new")}
            onClick={() => setAdding(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        {reviews && (
          <ToggleGroup
            size="sm"
            variant="outline"
            aria-label={t("people:suggestions.scopes.label")}
            value={[scope]}
            onValueChange={([next]) => {
              if (next) filter({ view: next === "all" ? "" : next });
            }}
            data-tip="people.suggestions.scope"
          >
            {SCOPES.map((one) => (
              <Toggle key={one} value={one} className="px-2 text-xs">
                {scopeLabels[one]}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={t("people:suggestions.status.label")}
          value={[status]}
          onValueChange={([next]) => {
            if (next) filter({ status: next === "open" ? "" : next });
          }}
        >
          {STATUSES.map((one) => (
            <Toggle key={one} value={one} className="px-2 text-xs">
              {statusLabels[one]}
            </Toggle>
          ))}
        </ToggleGroup>
        {reviews && scope === "all" && status === "open" && (
          <GroupIdeasButton
            workspaceId={workspaceId}
            ideas={rows}
            onOpen={setOpenId}
          />
        )}
      </ListToolbar>

      {ideas.isPending ? (
        <RowsSkeleton />
      ) : !ideas.data ? (
        <LoadError onRetry={() => void ideas.refetch()} />
      ) : rows.length === 0 && (status !== "open" || counts?.closed) ? (
        <EmptyState
          icon={<SearchX aria-hidden />}
          title={t("people:suggestions.noMatchTitle")}
          description={t("people:suggestions.noMatchDescription")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Lightbulb aria-hidden />}
          title={
            scope === "all"
              ? t("people:suggestions.emptyAllTitle")
              : t("people:suggestions.emptyMineTitle")
          }
          description={
            scope === "all"
              ? t("people:suggestions.emptyAllDescription")
              : t("people:suggestions.emptyMineDescription")
          }
          action={
            sends ? (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus aria-hidden />
                {t("people:suggestions.new")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ListRows label={t("people:tabs.suggestions")}>
          {rows.map((idea) => (
            <li key={idea.id}>
              <ListRowLink
                link={
                  <button type="button" onClick={() => setOpenId(idea.id)} />
                }
                title={idea.title}
                muted={idea.status === "closed"}
                meta={<IdeaMeta idea={idea} />}
              />
            </li>
          ))}
        </ListRows>
      )}

      {adding && (
        <NewIdeaDialog
          workspaceId={workspaceId}
          onClose={() => setAdding(false)}
        />
      )}
      <Sheet
        open={opened !== null}
        onOpenChange={(open) => !open && setOpenId(null)}
      >
        <SheetContent side="right" className="sm:max-w-lg">
          {opened && (
            <IdeaSheet
              key={opened.id}
              workspaceId={workspaceId}
              idea={opened}
              reviews={reviews}
              onDone={() => setOpenId(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function IdeaBadges({ idea }: { idea: Suggestion }) {
  const { t } = useTranslation();
  return (
    <>
      {idea.status === "closed" ? (
        <Badge variant="outline">{t("people:suggestions.status.closed")}</Badge>
      ) : (
        <Badge variant="info">{t("people:suggestions.status.open")}</Badge>
      )}
      {idea.task && (
        <Badge variant="success">{t("people:suggestions.becameTask")}</Badge>
      )}
      {!idea.task && idea.answer && (
        <Badge variant="secondary">{t("people:suggestions.answered")}</Badge>
      )}
      {idea.anonymous && (
        <Badge variant="outline">{t("people:suggestions.anonymous")}</Badge>
      )}
    </>
  );
}

function IdeaMeta({ idea }: { idea: Suggestion }) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <IdeaBadges idea={idea} />
      <MetaLine
        parts={[
          idea.mine
            ? t("people:suggestions.byYou")
            : (idea.author?.name ?? t("people:suggestions.anonymousAuthor")),
          formatDateTime(idea.createdAt, i18n.language),
        ]}
      />
    </>
  );
}

/** One idea: what it says, its answer, and what a reviewer can do with it. */
function IdeaSheet({
  workspaceId,
  idea,
  reviews,
  onDone,
}: {
  workspaceId: string;
  idea: Suggestion;
  reviews: boolean;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { answer, close, reopen, withdraw } =
    useSuggestionMutations(workspaceId);
  const [text, setText] = useState(idea.answer ?? "");
  const [converting, setConverting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("people:suggestions.failed")));
  const send = (andClose: boolean) =>
    answer.mutate(
      { suggestionId: idea.id, answer: text.trim(), close: andClose },
      {
        onSuccess: () => toast.success(t("people:suggestions.answerSent")),
        onError: failed,
      },
    );
  const canWithdraw =
    idea.mine && idea.status === "open" && !idea.answer && !idea.task;
  const author = idea.mine
    ? idea.anonymous
      ? t("people:suggestions.byYouAnonymous")
      : t("people:suggestions.byYou")
    : idea.author?.name;

  return (
    <>
      <SheetHeaderBar
        title={idea.title}
        description={formatDateTime(idea.createdAt, i18n.language)}
      />
      <SheetPanel className="space-y-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <IdeaBadges idea={idea} />
        </div>
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">
            {t("people:suggestions.from")}
          </p>
          {author ? (
            !idea.mine && idea.author ? (
              <PersonLine person={idea.author} />
            ) : (
              <p className="text-sm">{author}</p>
            )
          ) : (
            <p className="text-sm">{t("people:suggestions.anonymousAuthor")}</p>
          )}
        </div>
        {idea.body && (
          <p className="whitespace-pre-wrap break-words text-sm">{idea.body}</p>
        )}
        {idea.task && (
          <p className="text-sm">
            {t("people:suggestions.taskLabel")}{" "}
            <Link
              to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
              params={{
                workspaceId,
                projectId: idea.task.projectId,
                taskId: idea.task.id,
              }}
              className={TEXT_LINK}
            >
              {idea.task.key} {idea.task.title}
            </Link>
          </p>
        )}
        {reviews && idea.status === "open" ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-answer`}>
              {t("people:suggestions.answerLabel")}
            </Label>
            <Textarea
              id={`${id}-answer`}
              rows={4}
              maxLength={5000}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              {t("people:suggestions.answerHint")}
            </p>
            <DraftIdeaAnswer
              workspaceId={workspaceId}
              suggestionId={idea.id}
              points={text}
              onUse={setText}
            />
          </div>
        ) : (
          idea.answer && (
            <div className="space-y-1 rounded-md border border-border bg-card px-3 py-2.5">
              <p className="text-muted-foreground text-xs">
                {idea.answeredBy
                  ? t("people:suggestions.answeredBy", {
                      name: idea.answeredBy.name,
                    })
                  : t("people:suggestions.answerLabel")}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">
                {idea.answer}
              </p>
            </div>
          )
        )}
      </SheetPanel>
      <SheetFooter className="flex-wrap">
        {canWithdraw && (
          <Button variant="outline" onClick={() => setWithdrawing(true)}>
            {t("people:suggestions.withdraw")}
          </Button>
        )}
        {reviews && idea.status === "closed" && (
          <Button
            variant="outline"
            loading={reopen.isPending}
            onClick={() =>
              reopen.mutate(idea.id, {
                onSuccess: () =>
                  toast.success(t("people:suggestions.reopened")),
                onError: failed,
              })
            }
          >
            {t("people:suggestions.reopen")}
          </Button>
        )}
        {reviews && idea.status === "open" && (
          <>
            <Button
              variant="outline"
              loading={close.isPending}
              onClick={() =>
                close.mutate(idea.id, {
                  onSuccess: () =>
                    toast.success(t("people:suggestions.closed")),
                  onError: failed,
                })
              }
            >
              {t("people:suggestions.close")}
            </Button>
            {!idea.task && (
              <Button variant="outline" onClick={() => setConverting(true)}>
                {t("people:suggestions.toTask.action")}
              </Button>
            )}
            <Button
              variant="outline"
              disabled={!text.trim()}
              loading={answer.isPending}
              onClick={() => send(true)}
            >
              {t("people:suggestions.answerAndClose")}
            </Button>
            <Button
              disabled={!text.trim()}
              loading={answer.isPending}
              onClick={() => send(false)}
            >
              {t("people:suggestions.sendAnswer")}
            </Button>
          </>
        )}
      </SheetFooter>
      <ConfirmDelete
        name={idea.title}
        title={t("people:suggestions.withdrawTitle")}
        action={t("people:suggestions.withdraw")}
        description={t("people:suggestions.withdrawDescription")}
        open={withdrawing}
        onOpenChange={setWithdrawing}
        pending={withdraw.isPending}
        onConfirm={() =>
          withdraw.mutate(idea.id, {
            onSuccess: () => {
              toast.success(t("people:suggestions.withdrawn"));
              onDone();
            },
            onError: (caught) => {
              setWithdrawing(false);
              failed(caught);
            },
          })
        }
      />
      {converting && (
        <IdeaToTaskDialog
          workspaceId={workspaceId}
          suggestion={idea}
          onClose={() => setConverting(false)}
        />
      )}
    </>
  );
}
