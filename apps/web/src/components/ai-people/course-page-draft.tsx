import { Eye, Pencil, Sparkles } from "lucide-react";
import { lazy, Suspense, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { type PageSource, streamCoursePage } from "@/fetchers/ai/people";
import type { CourseDetail } from "@/fetchers/training/training";
import { useCreatePage } from "@/hooks/mutations/page/use-create-page";
import { useCourseMutations } from "@/hooks/mutations/training/use-training-mutations";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { useAiTextStream } from "@/hooks/use-ai-text-stream";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { SourcePicker, usePageProjects } from "./source-picker";

const AiMarkdown = lazy(() => import("@/components/ai/ai-markdown"));

/** Splits "# Title" off a draft; a draft without one keeps its text. */
export function splitTitle(markdown: string): { title: string; body: string } {
  const text = markdown.trim();
  const found = /^#\s+(.+?)\s*#*\s*(?:\n|$)/.exec(text);
  return found
    ? {
        title: (found[1] ?? "").replace(/[*_`]/g, "").slice(0, 255),
        body: text.slice(found[0].length).trim(),
      }
    : { title: "", body: text };
}

type Props = { workspaceId: string; course: CourseDetail };

/** A page for the course, drafted from a document or another page. */
export function CoursePageDraftButton(props: Props) {
  const { t } = useTranslation();
  const { available } = useAiAvailability(null, "training");
  const { canCreatePages } = useWorkspacePermission();
  const [open, setOpen] = useState(false);
  if (!available || !canCreatePages()) return null;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Sparkles aria-hidden />
        {t("ai:people.page.draft")}
      </Button>
      {open && <PageDraftDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function PageDraftDialog({
  workspaceId,
  course,
  onClose,
}: Props & { onClose: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const locale = useAiLocale();
  const stream = useAiTextStream();
  const projects = usePageProjects(workspaceId);
  const createPage = useCreatePage();
  const { update } = useCourseMutations(workspaceId, course.id);
  const [source, setSource] = useState<PageSource | null>(null);
  const [focus, setFocus] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [cutOff, setCutOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const made = useRef<{ key: string; pageId: string } | null>(null);
  const { status, text, errorKey } = stream;
  const writing = status === "streaming";
  const split = splitTitle(text);
  const pageTitle = title ?? split.title;
  const pageBody = body ?? split.body;
  const project = projectId ?? projects[0]?.id ?? null;

  const write = () => {
    if (!source) return;
    setTitle(null);
    setBody(null);
    setEditing(false);
    setCutOff(false);
    setError(null);
    void stream.start((handlers) =>
      streamCoursePage(
        {
          workspaceId,
          courseId: course.id,
          source,
          locale,
          ...(focus.trim() ? { focus: focus.trim() } : {}),
        },
        {
          ...handlers,
          onMeta: (meta) => {
            handlers.onMeta?.(meta);
            if (meta.truncated === true) setCutOff(true);
          },
          onDone: (done) => {
            handlers.onDone?.(done);
            if (done.stop === "max_tokens") setCutOff(true);
          },
        },
      ),
    );
  };

  const save = async () => {
    if (!project) return;
    setSaving(true);
    setError(null);
    try {
      const content = {
        projectId: project,
        title: pageTitle.trim() || course.title,
        content: pageBody,
      };
      // Made before, but not added to the course: not made a second time.
      const key = JSON.stringify(content);
      if (made.current?.key !== key) {
        const { id: pageId } = await createPage.mutateAsync({
          ...content,
          aiAssist: { feature: "training_assist" },
        });
        made.current = { key, pageId };
      }
      await update.mutateAsync({
        pageIds: [...course.pages.map((one) => one.id), made.current.pageId],
      });
      toast.success(t("training:pages.added"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("training:failed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("ai:people.page.title")}</DialogTitle>
          <DialogDescription>
            {t("ai:people.page.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {status === "idle" || status === "error" ? (
            <>
              <SourcePicker
                workspaceId={workspaceId}
                coursePages={false}
                onChange={(next) =>
                  setSource(next && next.type !== "course" ? next : null)
                }
              />
              <FormField
                id={`${id}-focus`}
                label={t("ai:people.page.focus")}
                hint={t("ai:people.page.focusHint")}
              >
                <Input
                  id={`${id}-focus`}
                  value={focus}
                  maxLength={500}
                  onChange={(event) => setFocus(event.target.value)}
                />
              </FormField>
              {status === "error" && (
                <p role="alert" className="text-destructive-foreground text-sm">
                  {t(errorKey ?? "ai:errors.unknown")}
                </p>
              )}
            </>
          ) : (
            <>
              <FormField
                id={`${id}-title`}
                label={t("ai:people.page.pageTitle")}
              >
                <Input
                  id={`${id}-title`}
                  value={pageTitle}
                  maxLength={255}
                  disabled={writing}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </FormField>
              <div className="space-y-1.5">
                <div className="flex items-center justify-end">
                  {writing ? (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
                      <Spinner className="size-3" />
                      {t("ai:commercial.writing")}
                    </span>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setEditing((on) => !on)}
                    >
                      {editing ? <Eye aria-hidden /> : <Pencil aria-hidden />}
                      {editing
                        ? t("ai:writing.preview.showPreview")
                        : t("ai:writing.preview.edit")}
                    </Button>
                  )}
                </div>
                {editing ? (
                  <Textarea
                    aria-label={t("ai:people.page.text")}
                    className="min-h-72 font-mono text-xs"
                    value={pageBody}
                    onChange={(event) => setBody(event.target.value)}
                  />
                ) : (
                  <div
                    aria-live="polite"
                    aria-busy={writing}
                    className="max-h-[45vh] min-h-24 overflow-y-auto rounded-md border bg-muted/30 px-3 py-2 text-sm"
                  >
                    {pageBody ? (
                      <Suspense fallback={null}>
                        <AiMarkdown text={pageBody} />
                      </Suspense>
                    ) : (
                      !writing && (
                        <p className="text-muted-foreground">
                          {t("ai:commercial.nothing")}
                        </p>
                      )
                    )}
                  </div>
                )}
              </div>
              {cutOff && (
                <p className="text-warning-foreground text-xs">
                  {t("ai:people.source.truncated")}
                </p>
              )}
              {!writing && (
                <FormField
                  id={`${id}-project`}
                  label={t("ai:people.page.project")}
                  hint={t("ai:people.page.projectHint")}
                >
                  <OptionSelect
                    id={`${id}-project`}
                    value={project}
                    onChange={setProjectId}
                    options={projects.map((one) => ({
                      value: one.id,
                      label: one.name,
                    }))}
                  />
                </FormField>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-destructive-foreground text-sm">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          {writing ? (
            <Button type="button" variant="outline" onClick={stream.stop}>
              {t("ai:commercial.stop")}
            </Button>
          ) : status === "done" ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSource(null);
                stream.reset();
              }}
            >
              {t("ai:commercial.again")}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose}>
            {t("training:cancel")}
          </Button>
          {status === "done" ? (
            <Button
              type="button"
              disabled={!pageBody.trim() || !project}
              loading={saving}
              onClick={() => void save()}
            >
              {t("ai:people.page.create")}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!source}
              loading={writing}
              onClick={write}
            >
              {t("ai:people.page.write")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
