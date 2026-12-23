import { FileText, ReceiptText } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { invoiceLink, useInvoiceApp } from "@/components/sales/invoice-ui";
import { SalesMoney } from "@/components/sales/money";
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
import type {
  BillingPreview,
  BillingPreviewQuery,
  BillingRun,
  BillingRunInput,
} from "@/fetchers/costing/costing";
import { useRunBilling } from "@/hooks/mutations/costing/use-costing-mutations";
import {
  useBillingPreview,
  useCostingProjects,
} from "@/hooks/queries/costing/use-costing";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { todayIso } from "@/lib/costing/money";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import {
  CostingEmpty,
  CostingLoadError,
  CostingRowsSkeleton,
} from "./costing-states";

type Split = BillingRunInput["split"];

const firstOfMonth = (today: string) => `${today.slice(0, 8)}01`;

const failureText = (failure: unknown, fallback: string) =>
  failure instanceof HttpError && failure.message ? failure.message : fallback;

/**
 * Billing runs: the billable time and expenses of chosen projects in a date
 * range, previewed as invoice lines, then drafted as invoices for one
 * customer. A person checks and sends the drafts in Sales.
 */
export function BillingTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const ids = {
    customer: useId(),
    from: useId(),
    to: useId(),
    split: useId(),
    projects: useId(),
  };
  const apps = useWorkspaceApps(workspaceId);
  const projects = useCostingProjects(workspaceId);
  const today = todayIso();
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [from, setFrom] = useState(firstOfMonth(today));
  const [to, setTo] = useState(today);
  const [split, setSplit] = useState<Split>("customer");
  const [query, setQuery] = useState<BillingPreviewQuery | null>(null);
  const [made, setMade] = useState<BillingRun | null>(null);
  // One key per previewed run: a retry of the same run counts once.
  const [runKey, setRunKey] = useState("");
  const preview = useBillingPreview(workspaceId, query);
  const run = useRunBilling(workspaceId);

  if (apps.isLoading === false && !apps.isEnabled("sales")) {
    return (
      <CostingEmpty
        icon={<ReceiptText aria-hidden />}
        title={t("costing:billing.salesOffTitle")}
        description={t("costing:billing.salesOffDescription")}
      />
    );
  }

  const ready = Boolean(customerId) && chosen.length > 0 && from <= to;
  const toggle = (projectId: string) =>
    setChosen((current) =>
      current.includes(projectId)
        ? current.filter((id) => id !== projectId)
        : [...current, projectId],
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!customerId || !ready) return;
    setMade(null);
    setRunKey(`billing-${crypto.randomUUID()}`);
    setQuery({ customerId, projectIds: chosen.join(","), from, to });
  };

  const draft = () => {
    if (!query) return;
    run.mutate(
      {
        input: {
          customerId: query.customerId,
          projectIds: query.projectIds.split(","),
          from: query.from,
          to: query.to,
          split,
        },
        idempotencyKey: runKey,
      },
      {
        onSuccess: (result) => {
          setMade(result);
          setQuery(null);
          toast.success(
            t("costing:billing.done", { count: result.invoices.length }),
          );
        },
        onError: (failure) =>
          toast.error(failureText(failure, t("costing:billing.error"))),
      },
    );
  };

  let projectList: React.ReactNode;
  if (projects.isPending) {
    projectList = <CostingRowsSkeleton rows={3} />;
  } else if (projects.isError) {
    projectList = <CostingLoadError onRetry={() => projects.refetch()} />;
  } else if (projects.data.projects.length === 0) {
    projectList = (
      <p className="text-muted-foreground text-sm">
        {t("costing:billing.noProjects")}
      </p>
    );
  } else {
    projectList = (
      <ul
        id={ids.projects}
        aria-label={t("costing:billing.projects")}
        className="grid max-h-56 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2"
      >
        {projects.data.projects.map((project) => {
          const box = `${ids.projects}-${project.projectId}`;
          return (
            <li key={project.projectId} className="flex items-center gap-2">
              <Checkbox
                id={box}
                checked={chosen.includes(project.projectId)}
                onCheckedChange={() => toggle(project.projectId)}
              />
              <Label htmlFor={box} className="min-w-0 truncate font-normal">
                {project.name}
              </Label>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div>
      <form
        onSubmit={submit}
        className="space-y-3 border-border/60 border-b px-3 py-4 sm:px-4"
      >
        <p className="text-muted-foreground text-sm lg:max-w-3xl">
          {t("costing:billing.intro")}
        </p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:max-w-4xl">
          <div className="col-span-2 space-y-1.5">
            <Label htmlFor={ids.customer}>
              {t("costing:billing.customer")}
            </Label>
            <CustomerPicker
              id={ids.customer}
              workspaceId={workspaceId}
              value={customerId}
              onChange={(id) => setCustomerId(id)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.from}>{t("costing:exports.from")}</Label>
            <Input
              id={ids.from}
              type="date"
              required
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.to}>{t("costing:exports.to")}</Label>
            <Input
              id={ids.to}
              type="date"
              required
              value={to}
              min={from}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5 lg:max-w-4xl">
          <p className="font-medium text-sm" id={`${ids.projects}-label`}>
            {t("costing:billing.projects")}
          </p>
          {projectList}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full space-y-1.5 sm:w-64">
            <Label htmlFor={ids.split}>{t("costing:billing.split")}</Label>
            <Select
              value={split}
              onValueChange={(value) =>
                setSplit(value === "project" ? "project" : "customer")
              }
            >
              <SelectTrigger id={ids.split} className="w-full">
                <SelectValue>
                  {split === "project"
                    ? t("costing:billing.splitProject")
                    : t("costing:billing.splitCustomer")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="customer">
                  {t("costing:billing.splitCustomer")}
                </SelectItem>
                <SelectItem value="project">
                  {t("costing:billing.splitProject")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={!ready || preview.isFetching}>
            <FileText aria-hidden />
            {t("costing:billing.preview")}
          </Button>
        </div>
      </form>

      {made && <MadeInvoices workspaceId={workspaceId} run={made} />}
      {query && preview.isPending && <CostingRowsSkeleton rows={4} />}
      {query && preview.isError && (
        <div className="px-3 py-4 sm:px-4">
          <p role="alert" className="text-destructive-foreground text-sm">
            {failureText(preview.error, t("costing:billing.error"))}
          </p>
        </div>
      )}
      {query && preview.data && (
        <PreviewView
          preview={preview.data}
          split={split}
          pending={run.isPending}
          onDraft={draft}
        />
      )}
    </div>
  );
}

function PreviewView({
  preview,
  split,
  pending,
  onDraft,
}: {
  preview: BillingPreview;
  split: Split;
  pending: boolean;
  onDraft: () => void;
}) {
  const { t } = useTranslation();
  const money = (value: string) => (
    <SalesMoney value={value} currency={preview.currency} />
  );
  if (preview.rows === 0) {
    return (
      <CostingEmpty
        icon={<ReceiptText aria-hidden />}
        title={t("costing:billing.nothingTitle")}
        description={t("costing:billing.nothingDescription")}
      />
    );
  }
  const invoices =
    split === "project"
      ? preview.projects.filter((project) => project.rows > 0).length
      : 1;
  return (
    <section aria-label={t("costing:billing.previewTitle")}>
      {preview.projects.map((project) => (
        <div key={project.id} className="border-border/50 border-b">
          <div className="flex items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
            <h3 className="min-w-0 truncate font-medium text-sm">
              {project.name}
            </h3>
            <span className="shrink-0 font-medium text-sm">
              {money(project.total)}
            </span>
          </div>
          <ul>
            {project.lines.map((line, index) => (
              <li
                // Lines have no id; their order is fixed by the API.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                key={index}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5 text-sm sm:px-4"
              >
                <span className="min-w-0 flex-1 basis-full text-muted-foreground sm:basis-56">
                  {line.description}
                </span>
                <span className="ml-auto flex items-baseline gap-3">
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {line.quantity} × {money(line.unitPrice)}
                  </span>
                  <span className="w-28 text-right tabular-nums">
                    {money(line.amount)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-4 sm:px-4">
        <p className="text-sm">
          {t("costing:billing.total")}{" "}
          <span className="font-semibold">{money(preview.total)}</span>{" "}
          <span className="text-muted-foreground">
            {t("costing:billing.rows", { count: preview.rows })}
          </span>
        </p>
        <Button onClick={onDraft} disabled={pending}>
          <ReceiptText aria-hidden />
          {t("costing:billing.draft", { count: invoices })}
        </Button>
      </div>
    </section>
  );
}

function MadeInvoices({
  workspaceId,
  run,
}: {
  workspaceId: string;
  run: BillingRun;
}) {
  const { t } = useTranslation();
  const app = useInvoiceApp(workspaceId);
  return (
    <div
      role="status"
      className="mx-3 my-4 space-y-2 rounded-md border bg-muted/40 p-3 text-sm sm:mx-4"
    >
      <p>{t("costing:billing.madeHint")}</p>
      <ul className="flex flex-wrap gap-2">
        {run.invoices.map((invoice) => (
          <li key={invoice.id}>
            {invoiceLink(
              app,
              workspaceId,
              invoice.id,
              <span className="font-medium underline-offset-4 hover:underline">
                {invoice.number}
              </span>,
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
