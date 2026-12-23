import { Link } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  LoadError,
  RecordSection,
  SectionEmpty,
  SectionList,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import {
  itemCode,
  type PurchaseItem,
  PurchaseItemPicker,
} from "@/components/purchasing/purchase-item-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import {
  FormField,
  orNull,
  TEXT_LINK,
} from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { CustomerPartNumber } from "@/fetchers/customers/customers";
import { usePartNumberMutations } from "@/hooks/mutations/customers/use-customer-mutations";
import {
  useCustomerPartNumbers,
  useItemPartNumbers,
} from "@/hooks/queries/customers/use-customers";
import { toast } from "@/lib/toast";
import { AddButton, RowActions } from "./customer-contacts";
import { type CustomerApp, CustomerLink } from "./customer-parts";
import { CustomerPicker } from "./customer-picker";
import { useCustomerError } from "./customer-ui";

/** A search box is worth it from here on. */
const SEARCH_FROM = 10;

function RowsLoading() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("customers:parts.loading")}
      className="space-y-2"
    >
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
    </div>
  );
}

/** What one customer calls your items. */
export function CustomerPartNumbersSection({
  workspaceId,
  customerId,
  count,
  canEdit,
}: {
  workspaceId: string;
  customerId: string;
  count: number;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useCustomerPartNumbers(workspaceId, customerId, q);
  const rows = list.data?.pages.flatMap((page) => page.partNumbers) ?? [];
  const edit = useEditing(workspaceId);

  return (
    <RecordSection
      id={`customer-part-numbers-${customerId}`}
      title={t("customers:parts.title")}
      actions={
        canEdit && (
          <AddButton onClick={() => edit.start("new")}>
            {t("customers:parts.add")}
          </AddButton>
        )
      }
    >
      {count > SEARCH_FROM && (
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("customers:parts.search")}
        />
      )}
      {list.isPending ? (
        <RowsLoading />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>
          {q ? t("customers:parts.noMatch") : t("customers:parts.empty")}
        </SectionEmpty>
      ) : (
        <>
          <SectionList>
            {rows.map((row) => (
              <PartNumberRow
                key={row.item.id}
                row={row}
                canEdit={canEdit}
                name={itemCode(row.item)}
                onEdit={() => edit.start(row)}
                onRemove={() => edit.remove(row)}
              >
                <Link
                  to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                  params={{ workspaceId, itemId: row.item.id }}
                  className={TEXT_LINK}
                >
                  <span className="tabular-nums">{itemCode(row.item)}</span>{" "}
                  {row.item.name}
                </Link>
              </PartNumberRow>
            ))}
          </SectionList>
          {list.hasNextPage && (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t("customers:list.more")}
            </Button>
          )}
        </>
      )}
      {canEdit && edit.dialogs({ customerId })}
    </RecordSection>
  );
}

/** What each customer calls one item, on the item's page. */
export function ItemPartNumbers({
  workspaceId,
  item,
  app,
  canEdit,
}: {
  workspaceId: string;
  item: PurchaseItem;
  app: CustomerApp;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const list = useItemPartNumbers(workspaceId, item.id);
  const rows = list.data?.partNumbers ?? [];
  const edit = useEditing(workspaceId);
  return (
    <div className="space-y-2">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <h3 className="text-muted-foreground text-xs">
          {t("customers:parts.title")}
        </h3>
        {canEdit && (
          <AddButton onClick={() => edit.start("new")}>
            {t("customers:parts.add")}
          </AddButton>
        )}
      </div>
      {list.isPending ? (
        <RowsLoading />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("customers:parts.emptyItem")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((row) => (
            <PartNumberRow
              key={row.customer.id}
              row={row}
              canEdit={canEdit}
              name={row.customer.name}
              onEdit={() => edit.start(row)}
              onRemove={() => edit.remove(row)}
            >
              <CustomerLink
                workspaceId={workspaceId}
                customerId={row.customer.id}
                name={row.customer.name}
                app={app}
              />
            </PartNumberRow>
          ))}
        </SectionList>
      )}
      {canEdit && edit.dialogs({ item })}
    </div>
  );
}

function PartNumberRow({
  row,
  canEdit,
  name,
  onEdit,
  onRemove,
  children,
}: {
  row: CustomerPartNumber;
  canEdit: boolean;
  name: string;
  onEdit: () => void;
  onRemove: () => void;
  /** Whose number it is, or of which item. */
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-sm">
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="min-w-0 flex-1 basis-40 break-words">{children}</span>
        <span className="min-w-0 flex-1 basis-40 break-words font-medium">
          {row.partNumber}
          {row.description && (
            <span className="block font-normal text-muted-foreground text-xs">
              {row.description}
            </span>
          )}
        </span>
      </div>
      {canEdit && (
        <RowActions name={name} onEdit={onEdit} onRemove={onRemove} />
      )}
    </li>
  );
}

/** The dialogs both lists share: add or change a number, and take it off. */
function useEditing(workspaceId: string) {
  const { t } = useTranslation();
  const explain = useCustomerError();
  const { remove } = usePartNumberMutations(workspaceId);
  const [editing, setEditing] = useState<CustomerPartNumber | "new" | null>(
    null,
  );
  const [removing, setRemoving] = useState<CustomerPartNumber | null>(null);
  return {
    start: setEditing,
    remove: setRemoving,
    dialogs: (about: { customerId?: string; item?: PurchaseItem }) => (
      <>
        <PartNumberDialog
          workspaceId={workspaceId}
          row={editing === "new" ? null : editing}
          customerId={about.customerId}
          item={about.item}
          open={editing !== null}
          onClose={() => setEditing(null)}
        />
        <ConfirmDelete
          name={removing?.partNumber ?? ""}
          description={t("customers:parts.removeHint")}
          open={removing !== null}
          onOpenChange={(open) => !open && setRemoving(null)}
          pending={remove.isPending}
          onConfirm={() =>
            removing &&
            remove.mutate(
              { customerId: removing.customer.id, itemId: removing.item.id },
              {
                onSuccess: () => setRemoving(null),
                onError: (caught) => toast.error(explain(caught)),
              },
            )
          }
        />
      </>
    ),
  };
}

function PartNumberDialog({
  workspaceId,
  row,
  customerId: knownCustomer,
  item: knownItem,
  open,
  onClose,
}: {
  workspaceId: string;
  /** The one to change; a new one when null. */
  row: CustomerPartNumber | null;
  customerId?: string;
  item?: PurchaseItem;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useCustomerError();
  const { set } = usePartNumberMutations(workspaceId);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [item, setItem] = useState<PurchaseItem | null>(null);
  const [partNumber, setPartNumber] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCustomerId(row?.customer.id ?? knownCustomer ?? null);
    setItem(knownItem ?? null);
    setPartNumber(row?.partNumber ?? "");
    setDescription(row?.description ?? "");
    setError(null);
  }, [open, row, knownCustomer, knownItem]);

  const itemId = row?.item.id ?? item?.id ?? null;
  const submit = () => {
    if (!customerId || !itemId) return;
    setError(null);
    set.mutate(
      {
        customerId,
        itemId,
        input: {
          partNumber: partNumber.trim(),
          description: orNull(description),
        },
      },
      {
        onSuccess: onClose,
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={row ? t("customers:parts.editTitle") : t("customers:parts.add")}
      description={t("customers:parts.hint")}
      submitLabel={t("customers:form.save")}
      submitDisabled={!customerId || !itemId || !partNumber.trim()}
      pending={set.isPending}
      error={error}
      onSubmit={submit}
    >
      {!row && !knownItem && (
        <FormField id={`${id}-item`} label={t("customers:parts.item")}>
          <PurchaseItemPicker
            id={`${id}-item`}
            workspaceId={workspaceId}
            value={item}
            onChange={setItem}
          />
        </FormField>
      )}
      {!row && !knownCustomer && (
        <FormField id={`${id}-customer`} label={t("customers:parts.customer")}>
          <CustomerPicker
            id={`${id}-customer`}
            className="w-full"
            workspaceId={workspaceId}
            value={customerId}
            onChange={(next) => setCustomerId(next)}
          />
        </FormField>
      )}
      <FormField id={`${id}-number`} label={t("customers:parts.number")}>
        <Input
          id={`${id}-number`}
          required
          maxLength={200}
          autoComplete="off"
          value={partNumber}
          onChange={(event) => setPartNumber(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-description`} label={t("customers:parts.name")}>
        <Input
          id={`${id}-description`}
          maxLength={500}
          autoComplete="off"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
