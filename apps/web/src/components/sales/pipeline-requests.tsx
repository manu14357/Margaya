import { Link, useNavigate } from "@tanstack/react-router";
import { Inbox } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { SwitchRow } from "@/components/customers/customer-contacts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import {
  useAskedSave,
  useCustomerError,
  useDescribeCustomerProblem,
} from "@/components/customers/customer-ui";
import { MetaLine } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import {
  FormField,
  orNull,
  TEXT_LINK,
} from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { FromRequest, PipelineRequest } from "@/fetchers/sales/pipeline";
import { useAcceptPipelineRequest } from "@/hooks/mutations/sales/use-pipeline-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";

/** Shown at once; a long queue opens further down. */
const FIRST = 3;

/**
 * What came in through the pipeline's form or mailbox and waits: one click
 * makes the customer, the opportunity and a draft quote from it.
 */
export function PipelineRequests({
  workspaceId,
  requests,
}: {
  workspaceId: string;
  requests: readonly PipelineRequest[];
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [taking, setTaking] = useState<PipelineRequest | null>(null);
  const [open, setOpen] = useState(false);
  if (requests.length === 0) return null;
  const shown = all ? requests : requests.slice(0, FIRST);
  return (
    <section
      aria-label={t("sales:pipeline.requests.title")}
      className="shrink-0 border-border/80 border-b px-3 py-2.5 sm:px-4"
    >
      <h2 className="flex items-center gap-2 font-medium text-sm">
        <Inbox aria-hidden className="size-4 text-muted-foreground" />
        {t("sales:pipeline.requests.title")}
        <span className="font-normal text-muted-foreground tabular-nums">
          {requests.length}
        </span>
      </h2>
      <ul className="mt-1 divide-y divide-border/50">
        {shown.map((request) => (
          <li
            key={request.taskId}
            className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2"
          >
            <div className="min-w-0 flex-1 basis-56">
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: request.projectId,
                  taskId: request.taskId,
                }}
                className={`break-words font-medium text-sm ${TEXT_LINK}`}
              >
                {request.title}
              </Link>
              <MetaLine
                className="flex"
                parts={[
                  request.customer?.name ??
                    request.from.name ??
                    request.from.email,
                  request.customer
                    ? t("sales:pipeline.requests.known")
                    : t("sales:pipeline.requests.new"),
                  formatRelativeTime(request.createdAt),
                ]}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              aria-label={t("sales:pipeline.requests.takeNamed", {
                name: request.title,
              })}
              onClick={() => {
                setTaking(request);
                setOpen(true);
              }}
            >
              {t("sales:pipeline.requests.take")}
            </Button>
          </li>
        ))}
      </ul>
      {requests.length > FIRST && !all && (
        <Button variant="ghost" size="xs" onClick={() => setAll(true)}>
          {t("sales:pipeline.requests.more", {
            count: requests.length - FIRST,
          })}
        </Button>
      )}
      {taking && (
        <TakeRequestDialog
          key={taking.taskId}
          workspaceId={workspaceId}
          request={taking}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </section>
  );
}

function TakeRequestDialog({
  workspaceId,
  request,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  request: PipelineRequest;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const navigate = useNavigate();
  const { canCreateCustomers } = useWorkspacePermission();
  const accept = useAcceptPipelineRequest(workspaceId);
  const describe = useDescribeCustomerProblem();
  const explain = useCustomerError();
  const [mode, setMode] = useState<"known" | "new">("new");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [quote, setQuote] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const asked = useAskedSave<FromRequest>((caught) =>
    setError(explain(caught)),
  );
  const mayCreate = canCreateCustomers();

  useEffect(() => {
    if (!open) return;
    setMode(request.customer || !mayCreate ? "known" : "new");
    setCustomerId(request.customer?.id ?? null);
    setName("");
    setContactName(request.from.name ?? "");
    setQuote(true);
    setError(null);
  }, [open, request, mayCreate]);

  const ready = mode === "known" ? customerId !== null : name.trim() !== "";
  const submit = () => {
    setError(null);
    void asked.save(async (acknowledgedWarnings) => {
      const made = await accept.mutateAsync({
        taskId: request.taskId,
        ...(mode === "known"
          ? { customerId }
          : { newCustomer: { name: name.trim() } }),
        contactName: orNull(contactName),
        createQuote: quote,
        acknowledgedWarnings,
      });
      toast.success(t("sales:pipeline.requests.taken"));
      onOpenChange(false);
      if (made.quoteId) {
        void navigate({
          to: "/dashboard/workspace/$workspaceId/sales/quotes/$quoteId",
          params: { workspaceId, quoteId: made.quoteId },
        });
      }
      return made;
    });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("sales:pipeline.requests.dialogTitle")}
        description={request.title}
        submitLabel={t("sales:pipeline.requests.take")}
        submitDisabled={!ready}
        pending={accept.isPending}
        error={error}
        onSubmit={submit}
      >
        {mayCreate && (
          <ToggleGroup
            size="sm"
            variant="outline"
            aria-label={t("sales:pipeline.customer")}
            value={[mode]}
            onValueChange={([next]) => {
              if (next) setMode(next === "known" ? "known" : "new");
            }}
          >
            <Toggle value="new" className="px-2.5 text-xs">
              {t("sales:pipeline.requests.newCustomer")}
            </Toggle>
            <Toggle value="known" className="px-2.5 text-xs">
              {t("sales:pipeline.requests.knownCustomer")}
            </Toggle>
          </ToggleGroup>
        )}
        {mode === "known" ? (
          <FormField id={id("customer")} label={t("sales:pipeline.customer")}>
            <CustomerPicker
              id={id("customer")}
              className="w-full"
              workspaceId={workspaceId}
              value={customerId}
              onChange={(next) => setCustomerId(next)}
            />
          </FormField>
        ) : (
          <FormField
            id={id("name")}
            label={t("sales:pipeline.requests.customerName")}
          >
            <Input
              id={id("name")}
              required
              autoFocus
              maxLength={400}
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FormField>
        )}
        <FormField
          id={id("contact")}
          label={t("customers:fields.contact")}
          hint={
            request.from.email
              ? t("sales:pipeline.requests.contactHint", {
                  email: request.from.email,
                })
              : undefined
          }
        >
          <Input
            id={id("contact")}
            maxLength={200}
            autoComplete="off"
            value={contactName}
            onChange={(event) => setContactName(event.target.value)}
          />
        </FormField>
        <SwitchRow id={id("quote")} checked={quote} onChange={setQuote}>
          {t("sales:pipeline.requests.startQuote")}
        </SwitchRow>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}
