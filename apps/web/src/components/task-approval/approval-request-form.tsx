import { Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useActiveWorkspaceAgentIds } from "@/components/ai/agents/use-agent-ids";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { Textarea } from "@/components/ui/textarea";
import { useRequestTaskApproval } from "@/hooks/mutations/task-approval/use-task-approval-mutations";
import { useApprovalCandidates } from "@/hooks/queries/task-approval/use-task-approvals";
import { getInitials } from "@/lib/get-initials";
import {
  requiredCountChoices,
  toggleApprover,
} from "@/lib/task-approval/state";
import { toast } from "@/lib/toast";

/** The API's limits (task-approval/state.ts). */
export const MAX_APPROVERS = 20;
const MAX_REASON_LENGTH = 2000;
const ALL = "all";

/**
 * Asks named people to approve a task: who (people who can see the project
 * and change its tasks, never agents or the requester), how many of them must approve, whether in
 * order, and why.
 */
export default function ApprovalRequestForm({
  taskId,
  projectId,
  onDone,
  initial,
  selfWhenAlone = false,
}: {
  taskId: string;
  projectId: string;
  onDone?: () => void;
  /** Asking again: the approvers and the rule of the earlier request. */
  initial?: {
    approverIds: string[];
    requiredCount: number;
    ordered: boolean;
  };
  /** Offer yourself when nobody else can approve (a change request). */
  selfWhenAlone?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { user } = useAuth();
  const agentIds = useActiveWorkspaceAgentIds();
  const { data: audience = [], isLoading } = useApprovalCandidates(projectId);
  const request = useRequestTaskApproval(taskId);
  const [picked, setApproverIds] = useState<string[]>(
    initial?.approverIds ?? [],
  );
  const [required, setRequired] = useState<string>(
    initial && initial.requiredCount < initial.approverIds.length
      ? String(initial.requiredCount)
      : ALL,
  );
  const [ordered, setOrdered] = useState(initial?.ordered ?? false);
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");

  const [people, alone] = useMemo(() => {
    const able = audience.filter((person) => !agentIds.has(person.id));
    const others = able.filter((person) => person.id !== user?.id);
    return others.length === 0 && selfWhenAlone
      ? [able, able.length > 0]
      : [others, false];
  }, [audience, user?.id, agentIds, selfWhenAlone]);
  // Someone asked last time may no longer be able to approve here.
  const approverIds = useMemo(() => {
    const able = new Set(people.map((person) => person.id));
    return picked.filter((personId) => able.has(personId));
  }, [picked, people]);
  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query
      ? people.filter((person) => person.name.toLowerCase().includes(query))
      : people;
  }, [people, search]);
  const choices = requiredCountChoices(approverIds.length);
  const requiredCount =
    required === ALL || Number(required) >= approverIds.length
      ? undefined
      : Number(required);
  const full = approverIds.length >= MAX_APPROVERS;
  const canSubmit = approverIds.length > 0 && reason.trim().length > 0;

  const submit = () => {
    if (!canSubmit) return;
    request.mutate(
      {
        approverIds,
        reason: reason.trim(),
        ordered: ordered && approverIds.length > 1,
        ...(requiredCount ? { requiredCount } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t("approvals:request.success"));
          onDone?.();
        },
        onError: (error) =>
          toast.error(error.message || t("approvals:request.error")),
      },
    );
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset className="space-y-2">
        <legend className="font-medium text-sm">
          {t("approvals:request.approvers")}
        </legend>
        <p className="text-muted-foreground text-xs">
          {alone
            ? t("approvals:self.askHint")
            : t("approvals:request.approversEditorsHint", {
                max: MAX_APPROVERS,
              })}
        </p>
        {people.length > 8 && (
          <div className="relative">
            <Search className="-translate-y-1/2 pointer-events-none absolute z-10 start-2.5 top-1/2 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("approvals:request.searchPlaceholder")}
              aria-label={t("approvals:request.searchPlaceholder")}
              className="ps-8"
            />
          </div>
        )}
        {!isLoading && people.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("approvals:request.noPeople")}
          </p>
        ) : (
          <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-md border p-1">
            {shown.map((person) => {
              const checked = approverIds.includes(person.id);
              const position = approverIds.indexOf(person.id) + 1;
              const rowId = `${id}-${person.id}`;
              return (
                <li key={person.id}>
                  <label
                    htmlFor={rowId}
                    className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 hover:bg-accent/60"
                  >
                    <Checkbox
                      id={rowId}
                      checked={checked}
                      disabled={!checked && full}
                      onCheckedChange={(value) =>
                        setApproverIds(
                          toggleApprover(
                            approverIds,
                            person.id,
                            Boolean(value),
                          ),
                        )
                      }
                    />
                    <Avatar className="size-6">
                      {person.image && (
                        <AvatarImage src={person.image} alt="" />
                      )}
                      <AvatarFallback className="text-[10px]">
                        {getInitials(person.name)}
                      </AvatarFallback>
                    </Avatar>
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {person.name}
                    </span>
                    {checked && ordered && approverIds.length > 1 && (
                      <span
                        className="text-muted-foreground text-xs tabular-nums"
                        title={t("approvals:request.orderPosition", {
                          position,
                        })}
                      >
                        {position}
                      </span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      {approverIds.length > 1 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-required`}>
              {t("approvals:request.required")}
            </Label>
            <Select
              value={required}
              onValueChange={(value) => {
                if (typeof value === "string") setRequired(value);
              }}
            >
              <SelectTrigger id={`${id}-required`}>
                <SelectValue>
                  {requiredCount
                    ? t("approvals:request.anyOf", { required: requiredCount })
                    : t("approvals:request.all")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>
                  {t("approvals:request.all")}
                </SelectItem>
                {choices.map((choice) => (
                  <SelectItem key={choice} value={String(choice)}>
                    {t("approvals:request.anyOf", { required: choice })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label
            htmlFor={`${id}-ordered`}
            className="flex items-start gap-2 self-end pb-1.5 text-sm"
          >
            <Checkbox
              id={`${id}-ordered`}
              checked={ordered}
              onCheckedChange={(value) => setOrdered(Boolean(value))}
              className="mt-0.5"
            />
            <span>{t("approvals:request.ordered")}</span>
          </label>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-reason`}>{t("approvals:request.reason")}</Label>
        <Textarea
          id={`${id}-reason`}
          value={reason}
          maxLength={MAX_REASON_LENGTH}
          onChange={(event) => setReason(event.target.value)}
          placeholder={t("approvals:request.reasonPlaceholder")}
          rows={3}
        />
      </div>

      <div className="flex justify-end">
        <Button
          type="submit"
          disabled={!canSubmit}
          loading={request.isPending}
          className="max-sm:w-full"
        >
          {t("approvals:request.submit")}
        </Button>
      </div>
    </form>
  );
}
