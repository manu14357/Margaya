import { DEFAULT_ROLE_NAMES } from "@margaya/permissions";
import { Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useActiveWorkspaceAgentIds } from "@/components/ai/agents/use-agent-ids";
import { DepartmentApprovers } from "@/components/people/person-picker";
import { useRoleLabel } from "@/components/team/invite-role-select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { GroupChecklist } from "@/components/workspace-group/group-checklist";
import type {
  ApprovalPolicy,
  ApprovalRecordType,
} from "@/fetchers/approval-policy/approval-policy";
import {
  useCreateApprovalPolicy,
  useUpdateApprovalPolicy,
} from "@/hooks/mutations/approval-policy/use-approval-policy-mutations";
import useWorkspaceRoles from "@/hooks/queries/workspace/use-workspace-roles";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { getInitials } from "@/lib/get-initials";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { RECORD_TYPE_LABELS } from "./record-types";

/** The API's limits (approval-policy/schema.ts). */
const MAX_PEOPLE = 20;
const MAX_ROLES = 10;
const MAX_DEPARTMENTS = 10;
const MAX_GROUPS = 10;
const EVERYONE = "all";
// With roles the number of holders is only known when a record asks, so
// any count up to this is allowed; the request caps it to who is asked.
const MAX_COUNT_WITH_ROLES = 10;

type Person = { id: string; name: string; image: string | null };

/** Creates or edits one approval policy. */
export function ApprovalPolicyDialog({
  workspaceId,
  policy,
  recordType: initialType,
  recordTypes,
  onClose,
}: {
  workspaceId: string;
  policy: ApprovalPolicy | null;
  recordType: string;
  recordTypes: ApprovalRecordType[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const roleLabel = useRoleLabel();
  const ids = {
    name: useId(),
    type: useId(),
    amount: useId(),
    amountHint: useId(),
    currency: useId(),
    count: useId(),
    ordered: useId(),
    active: useId(),
    people: useId(),
  };
  const create = useCreateApprovalPolicy(workspaceId);
  const update = useUpdateApprovalPolicy(workspaceId);
  const { data: members, isLoading: membersLoading } =
    useGetActiveWorkspaceUsers(workspaceId);
  const { data: customRoles = [] } = useWorkspaceRoles(workspaceId);
  const agentIds = useActiveWorkspaceAgentIds(workspaceId);

  const [name, setName] = useState(policy?.name ?? "");
  const [recordType, setRecordType] = useState(
    policy?.recordType ?? initialType,
  );
  const [minAmount, setMinAmount] = useState(policy?.minAmount ?? "");
  const [currency, setCurrency] = useState(policy?.currency ?? "");
  const [userIds, setUserIds] = useState<string[]>(
    policy?.approverUsers.map((user) => user.id) ?? [],
  );
  const [roles, setRoles] = useState<string[]>(policy?.approverRoles ?? []);
  const [departments, setDepartments] = useState<string[]>(
    policy?.approverDepartments.map((department) => department.id) ?? [],
  );
  const [groupIds, setGroupIds] = useState<string[]>(
    policy?.approverGroups.map((group) => group.id) ?? [],
  );
  const [count, setCount] = useState(
    policy?.requiredCount ? String(policy.requiredCount) : EVERYONE,
  );
  const [ordered, setOrdered] = useState(policy?.ordered ?? false);
  const [active, setActive] = useState(policy?.active ?? true);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

  const type = recordTypes.find((item) => item.type === recordType);
  const people = useMemo<Person[]>(
    () =>
      (members?.members ?? [])
        .filter((member) => !agentIds.has(member.userId))
        .map((member) => ({
          id: member.userId,
          name: member.user?.name || member.user?.email || "",
          image: member.user?.image ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [members, agentIds],
  );
  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query
      ? people.filter((person) => person.name.toLowerCase().includes(query))
      : people;
  }, [people, search]);
  const roleChoices = useMemo(
    () => [
      // Most rights first, like the roles page.
      "owner",
      ...[...DEFAULT_ROLE_NAMES].reverse(),
      ...customRoles
        .map((role) => role.role)
        .filter(
          (role) =>
            role !== "owner" &&
            role !== "guest" &&
            !(DEFAULT_ROLE_NAMES as readonly string[]).includes(role),
        ),
    ],
    [customRoles],
  );

  const groups = roles.length + departments.length + groupIds.length;
  const maxCount =
    groups > 0 ? MAX_COUNT_WITH_ROLES : Math.max(userIds.length - 1, 0);
  const countChoices = Array.from(
    { length: maxCount },
    (_, index) => index + 1,
  );
  const requiredCount =
    count === EVERYONE || Number(count) > maxCount ? null : Number(count);
  const hasApprover = userIds.length + groups > 0;

  const togglePerson = (id: string, on: boolean) =>
    setUserIds((current) =>
      on
        ? current.includes(id) || current.length >= MAX_PEOPLE
          ? current
          : [...current, id]
        : current.filter((item) => item !== id),
    );
  const toggleRole = (role: string, on: boolean) =>
    setRoles((current) =>
      on
        ? current.includes(role) || current.length >= MAX_ROLES
          ? current
          : [...current, role]
        : current.filter((item) => item !== role),
    );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!hasApprover) {
      setError(t("people:people.approvers.needsOne"));
      return;
    }
    setError(null);
    const amount = type?.hasAmount ? typedDecimal(minAmount) || null : null;
    const json = {
      name: name.trim(),
      minAmount: amount,
      currency:
        amount && currency.trim() ? currency.trim().toUpperCase() : null,
      approverUserIds: userIds,
      approverRoles: roles,
      approverDepartmentIds: departments,
      approverGroupIds: groupIds,
      requiredCount,
      ordered: ordered && userIds.length > 1,
      active,
    };
    try {
      if (policy) {
        await update.mutateAsync({ policyId: policy.id, json });
        toast.success(t("approvalPolicies:form.saved"));
      } else {
        await create.mutateAsync({ ...json, recordType });
        toast.success(t("approvalPolicies:form.created"));
      }
      onClose();
    } catch {
      // The server's reasons are English text; the form already prevents
      // the common ones, so one translated message covers the rest.
      setError(t("approvalPolicies:form.saveError"));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {policy
                ? t("approvalPolicies:form.editTitle")
                : t("approvalPolicies:form.createTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("approvalPolicies:description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>
                {t("approvalPolicies:form.name")}
              </Label>
              <Input
                id={ids.name}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("approvalPolicies:form.namePlaceholder")}
                maxLength={100}
                required
                autoFocus
              />
            </div>

            {recordTypes.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor={ids.type}>
                  {t("approvalPolicies:form.recordType")}
                </Label>
                <Select
                  value={recordType}
                  onValueChange={(value) => {
                    if (typeof value === "string") setRecordType(value);
                  }}
                  disabled={policy !== null}
                >
                  <SelectTrigger id={ids.type} className="w-full">
                    <SelectValue>
                      {RECORD_TYPE_LABELS[recordType]
                        ? t(RECORD_TYPE_LABELS[recordType])
                        : recordType}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {recordTypes.map((item) => (
                      <SelectItem key={item.type} value={item.type}>
                        {RECORD_TYPE_LABELS[item.type]
                          ? t(RECORD_TYPE_LABELS[item.type])
                          : item.type}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {type?.hasAmount && (
              <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
                <div className="space-y-1.5">
                  <Label htmlFor={ids.amount}>
                    {t("approvalPolicies:form.minAmount")}
                  </Label>
                  <Input
                    id={ids.amount}
                    value={minAmount}
                    onChange={(event) => setMinAmount(event.target.value)}
                    inputMode="decimal"
                    pattern="\d{1,14}([.,]\d{1,4})?"
                    aria-describedby={ids.amountHint}
                  />
                  <p
                    id={ids.amountHint}
                    className="text-muted-foreground text-xs"
                  >
                    {t("approvalPolicies:form.minAmountHint")}
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={ids.currency}>
                    {t("approvalPolicies:form.currency")}
                  </Label>
                  <Input
                    id={ids.currency}
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value)}
                    maxLength={3}
                    pattern="[A-Za-z]{3}"
                    disabled={!minAmount.trim()}
                  />
                </div>
              </div>
            )}

            <fieldset className="space-y-2">
              <legend className="font-medium text-sm">
                {t("approvalPolicies:form.people")}
              </legend>
              <p className="text-muted-foreground text-xs">
                {t("approvalPolicies:form.peopleHint")}
              </p>
              {people.length > 8 && (
                <div className="relative">
                  <Search className="-translate-y-1/2 pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t("approvalPolicies:form.searchPeople")}
                    aria-label={t("approvalPolicies:form.searchPeople")}
                    className="ps-8"
                  />
                </div>
              )}
              <ul className="max-h-48 space-y-0.5 overflow-y-auto rounded-md border p-1">
                {membersLoading && (
                  <li className="space-y-2 p-1.5">
                    <Skeleton className="h-6 w-full" />
                    <Skeleton className="h-6 w-full" />
                  </li>
                )}
                {shown.length === 0 && !membersLoading && (
                  <li className="px-2 py-1.5 text-muted-foreground text-sm">
                    {t("approvalPolicies:form.noPeople")}
                  </li>
                )}
                {shown.map((person) => {
                  const checked = userIds.includes(person.id);
                  const position = userIds.indexOf(person.id) + 1;
                  const rowId = `${ids.people}-${person.id}`;
                  return (
                    <li key={person.id}>
                      <label
                        htmlFor={rowId}
                        className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 hover:bg-accent/60"
                      >
                        <Checkbox
                          id={rowId}
                          checked={checked}
                          disabled={!checked && userIds.length >= MAX_PEOPLE}
                          onCheckedChange={(value) =>
                            togglePerson(person.id, Boolean(value))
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
                        {checked && userIds.length > 1 && (
                          <span className="text-muted-foreground text-xs tabular-nums">
                            {position}
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="font-medium text-sm">
                {t("approvalPolicies:form.roles")}
              </legend>
              <p className="text-muted-foreground text-xs">
                {t("approvalPolicies:form.rolesHint")}
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {roleChoices.map((role) => {
                  const roleId = `${ids.people}-role-${role}`;
                  const checked = roles.includes(role);
                  return (
                    <label
                      key={role}
                      htmlFor={roleId}
                      className="flex min-h-8 cursor-pointer items-center gap-2 text-sm"
                    >
                      <Checkbox
                        id={roleId}
                        checked={checked}
                        disabled={!checked && roles.length >= MAX_ROLES}
                        onCheckedChange={(value) =>
                          toggleRole(role, Boolean(value))
                        }
                      />
                      {roleLabel(role)}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <DepartmentApprovers
              workspaceId={workspaceId}
              value={departments}
              chosen={policy?.approverDepartments ?? []}
              max={MAX_DEPARTMENTS}
              onChange={setDepartments}
            />

            <GroupChecklist
              workspaceId={workspaceId}
              value={groupIds}
              chosen={policy?.approverGroups ?? []}
              max={MAX_GROUPS}
              legend={t("approvalPolicies:form.groups")}
              hint={t("approvalPolicies:form.groupsHint")}
              onChange={setGroupIds}
            />

            {(userIds.length > 1 || groups > 0) && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={ids.count}>
                    {t("approvalPolicies:form.requiredCount")}
                  </Label>
                  <Select
                    value={
                      requiredCount === null ? EVERYONE : String(requiredCount)
                    }
                    onValueChange={(value) => {
                      if (typeof value === "string") setCount(value);
                    }}
                  >
                    <SelectTrigger id={ids.count} className="w-full">
                      <SelectValue>
                        {requiredCount === null
                          ? t("approvalPolicies:form.everyone")
                          : String(requiredCount)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={EVERYONE}>
                        {t("approvalPolicies:form.everyone")}
                      </SelectItem>
                      {countChoices.map((choice) => (
                        <SelectItem key={choice} value={String(choice)}>
                          {String(choice)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {userIds.length > 1 && (
                  <label
                    htmlFor={ids.ordered}
                    className="flex items-start gap-2 self-end pb-1.5 text-sm"
                  >
                    <Checkbox
                      id={ids.ordered}
                      checked={ordered}
                      onCheckedChange={(value) => setOrdered(Boolean(value))}
                      className="mt-0.5"
                    />
                    <span>
                      {t("approvalPolicies:form.ordered")}
                      <span className="block text-muted-foreground text-xs">
                        {t("approvalPolicies:form.orderedHint")}
                      </span>
                    </span>
                  </label>
                )}
              </div>
            )}

            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor={ids.active}>
                  {t("approvalPolicies:form.active")}
                </Label>
                <p className="text-muted-foreground text-xs">
                  {t("approvalPolicies:form.activeHint")}
                </p>
              </div>
              <Switch
                id={ids.active}
                checked={active}
                onCheckedChange={setActive}
              />
            </div>

            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("approvalPolicies:form.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending || update.isPending}
            >
              {policy
                ? t("approvalPolicies:form.save")
                : t("approvalPolicies:form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
