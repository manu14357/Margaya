import { Link, useNavigate } from "@tanstack/react-router";
import {
  CircleOff,
  CirclePlay,
  History,
  Pencil,
  Tags,
  Trash2,
} from "lucide-react";
import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useId,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  AddButton,
  RowActions,
} from "@/components/customers/customer-contacts";
import { CustomerLink } from "@/components/customers/customer-parts";
import { useCustomerError } from "@/components/customers/customer-ui";
import {
  ConfirmDelete,
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import {
  itemCode,
  type PurchaseItem,
  PurchaseItemPicker,
} from "@/components/purchasing/purchase-item-picker";
import { FormField, TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { RecordImportDialog } from "@/components/record-import/record-import-dialog";
import { RecordPageShell, RecordPrimaryAction } from "@/components/record-page";
import type { RecordPageAction } from "@/components/record-page/record-page-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  PriceBreak,
  PriceList,
  PriceListItem,
} from "@/fetchers/customers/price-lists";
import { usePriceListMutations } from "@/hooks/mutations/customers/use-price-list-mutations";
import {
  useItemPrices,
  usePriceList,
  usePriceListItems,
} from "@/hooks/queries/customers/use-price-lists";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { displayValue } from "@/lib/app-record/history";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { PriceBreaksDialog } from "./price-breaks-dialog";
import {
  PRICE_LIST_RECORD,
  PriceBreaks,
  PriceListDialog,
  PriceListMarks,
  useValidity,
} from "./price-list-ui";

/** A search box is worth it from here on. */
const SEARCH_FROM = 10;
/** The API names at most this many of the list's customers. */
const CUSTOMERS_SHOWN = 50;

export function PriceListPage({
  workspaceId,
  priceListId,
  search,
}: {
  workspaceId: string;
  priceListId: string;
  search: ModuleSearch;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="sales">
      <PriceListContent
        key={priceListId}
        workspaceId={workspaceId}
        priceListId={priceListId}
        view={search.view === "history" ? "history" : "prices"}
      />
    </AppGate>
  );
}

type View = "prices" | "history";

/** Inside the gate, so nothing is fetched while the module is off. */
function PriceListContent({
  workspaceId,
  priceListId,
  view,
}: {
  workspaceId: string;
  priceListId: string;
  view: View;
}) {
  const { t } = useTranslation();
  const { canReadSalesPrices, isCheckingPermissions } =
    useWorkspacePermission();
  const list = usePriceList(workspaceId, priceListId);
  const back = (
    <TopBarBack
      label={t("sales:prices.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/sales"
          params={{ workspaceId }}
          search={{ tab: "prices" }}
        />
      }
    />
  );
  if (list.data) {
    return (
      <PriceListView
        workspaceId={workspaceId}
        list={list.data}
        view={view}
        back={back}
      />
    );
  }
  const status = list.error instanceof HttpError ? list.error.status : null;
  const refused = !isCheckingPermissions && !canReadSalesPrices();
  return (
    <>
      <PageTitle title={t("sales:tabs.prices")} />
      <WorkspaceLayout title={t("sales:tabs.prices")} back={back}>
        {refused || status === 403 ? (
          <EmptyState
            icon={<Tags aria-hidden />}
            title={t("sales:prices.noAccessTitle")}
            description={t("sales:prices.hiddenHint")}
          />
        ) : list.isPending ? (
          <RecordSkeleton />
        ) : status === 404 ? (
          <EmptyState
            icon={<Tags aria-hidden />}
            title={t("sales:prices.missingTitle")}
            description={t("sales:prices.missingDescription")}
          />
        ) : (
          <LoadError onRetry={() => void list.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

function PriceListView({
  workspaceId,
  list,
  view,
  back,
}: {
  workspaceId: string;
  list: PriceList;
  view: View;
  back: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const explain = useCustomerError();
  const validity = useValidity();
  const { canUpdateCustomers, canReadCustomers, canUpdateSalesPrices } =
    useWorkspacePermission();
  // A list a customer has as its own is that customer's data too.
  const canEdit =
    canUpdateSalesPrices() &&
    (list.customerCount === 0 || canUpdateCustomers());
  const { update, remove } = usePriceListMutations(workspaceId);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const setActive = (active: boolean) =>
    update.mutate(
      { priceListId: list.id, input: { active } },
      { onError: (caught) => toast.error(explain(caught)) },
    );
  // The standard list always works, so it can't be turned off.
  const moreActions: RecordPageAction[] = canEdit
    ? [
        ...(list.isDefault
          ? []
          : [
              {
                id: "active",
                label: list.active
                  ? t("sales:prices.turnOff")
                  : t("sales:prices.turnOn"),
                icon: list.active ? CircleOff : CirclePlay,
                onSelect: () => setActive(!list.active),
              },
            ]),
        {
          id: "delete",
          label: t("sales:prices.delete"),
          icon: Trash2,
          destructive: true,
          onSelect: () => setDeleting(true),
        },
      ]
    : [];
  const more = list.customerCount - list.customers.length;

  return (
    <>
      <RecordPageShell
        title={list.name}
        place={t("sales:tabs.prices")}
        back={back}
        status={<PriceListMarks list={list} />}
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={PRICE_LIST_RECORD}
              recordId={list.id}
              name={list.name}
              path={`sales/price-lists/${list.id}`}
            />
            {canEdit && (
              <RecordPrimaryAction
                icon={Pencil}
                label={t("customers:actions.edit")}
                onClick={() => setEditing(true)}
                loading={update.isPending}
              />
            )}
          </>
        }
        moreActions={moreActions}
        tabs={[
          { value: "prices", label: t("sales:tabs.prices"), icon: Tags },
          {
            value: "history",
            label: t("customers:page.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/sales/price-lists/$priceListId",
            params: { workspaceId, priceListId: list.id },
            search: next === "history" ? { view: "history" } : {},
            replace: true,
          })
        }
        properties={
          <PropertyPanel title={t("records:page.properties")}>
            <PropertyRow label={t("customers:fields.currency")}>
              {list.currency}
            </PropertyRow>
            <PropertyRow label={t("sales:prices.validity")}>
              {validity(list) ?? t("sales:prices.always")}
            </PropertyRow>
            {!list.isDefault && (
              <PropertyRow label={t("sales:prices.form.type")}>
                {list.customerType ?? (
                  <span className="text-muted-foreground">
                    {t("customers:page.none")}
                  </span>
                )}
              </PropertyRow>
            )}
            <PropertyRow label={t("sales:tabs.customers")}>
              {list.isDefault ? (
                <span className="text-muted-foreground">
                  {t("sales:prices.everyoneElse")}
                </span>
              ) : list.customers.length === 0 ? (
                <span className="text-muted-foreground">
                  {list.customerType
                    ? t("sales:prices.typeCustomers", {
                        type: list.customerType,
                      })
                    : t("customers:page.none")}
                </span>
              ) : (
                <ul className="min-w-0 space-y-0.5">
                  {list.customers.map((customer) => (
                    <li key={customer.id} className="break-words">
                      {canReadCustomers() ? (
                        <CustomerLink
                          workspaceId={workspaceId}
                          customerId={customer.id}
                          name={customer.name}
                          app="sales"
                        />
                      ) : (
                        customer.name
                      )}
                    </li>
                  ))}
                  {more > 0 && list.customers.length >= CUSTOMERS_SHOWN && (
                    <li className="text-muted-foreground">
                      {t("sales:prices.moreCustomers", { count: more })}
                    </li>
                  )}
                </ul>
              )}
            </PropertyRow>
          </PropertyPanel>
        }
      >
        {view === "prices" ? (
          <ListPrices workspaceId={workspaceId} list={list} canEdit={canEdit} />
        ) : (
          <PriceListHistory workspaceId={workspaceId} priceListId={list.id} />
        )}
      </RecordPageShell>
      {canEdit && (
        <>
          <PriceListDialog
            workspaceId={workspaceId}
            list={list}
            open={editing}
            onOpenChange={setEditing}
          />
          <ConfirmDelete
            name={list.name}
            description={
              list.customerCount > 0
                ? t("sales:prices.deleteUsedHint", {
                    count: list.customerCount,
                  })
                : t("sales:prices.deleteHint")
            }
            open={deleting}
            onOpenChange={setDeleting}
            pending={remove.isPending}
            onConfirm={() =>
              remove.mutate(list.id, {
                onSuccess: () =>
                  void navigate({
                    to: "/dashboard/workspace/$workspaceId/sales",
                    params: { workspaceId },
                    search: { tab: "prices" },
                  }),
                onError: (caught) => toast.error(explain(caught)),
              })
            }
          />
        </>
      )}
    </>
  );
}

function PriceListHistory({
  workspaceId,
  priceListId,
}: {
  workspaceId: string;
  priceListId: string;
}) {
  const { t } = useTranslation();
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType={PRICE_LIST_RECORD}
      recordId={priceListId}
      describeAction={(action, changes) => {
        const item = displayValue(changes.item);
        return action === "price_set"
          ? t("sales:prices.history.set", { item })
          : action === "price_removed"
            ? t("sales:prices.history.removed", { item })
            : null;
      }}
      describeField={(field) =>
        field === "name"
          ? t("sales:prices.form.name")
          : field === "customerType"
            ? t("sales:prices.form.type")
            : field === "validFrom"
              ? t("sales:prices.form.validFrom")
              : field === "validTo"
                ? t("sales:prices.form.validTo")
                : field === "active"
                  ? t("sales:prices.inUse")
                  : null
      }
      describeValue={(field, value) =>
        field === "active"
          ? value === "true"
            ? t("sales:prices.yes")
            : t("sales:prices.no")
          : null
      }
    />
  );
}

/** The list's items with their prices, by item number. */
function ListPrices({
  workspaceId,
  list,
  canEdit,
}: {
  workspaceId: string;
  list: PriceList;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const explain = useCustomerError();
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const prices = usePriceListItems(workspaceId, list.id, q);
  const { setPrices, importPrices } = usePriceListMutations(workspaceId);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<PriceListItem | null>(null);
  const [removing, setRemoving] = useState<PriceListItem | null>(null);
  const rows = prices.data?.pages.flatMap((page) => page.items) ?? [];
  const save = (itemId: string, breaks: PriceBreak[]) =>
    setPrices.mutateAsync({ priceListId: list.id, itemId, breaks });

  return (
    <RecordSection
      id={`price-list-items-${list.id}`}
      title={t("sales:prices.items", { count: list.itemCount })}
      actions={
        canEdit && (
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setImporting(true)}
            >
              {t("sales:prices.import.action")}
            </Button>
            <AddButton onClick={() => setAdding(true)}>
              {t("sales:prices.addItem")}
            </AddButton>
          </div>
        )
      }
    >
      {(list.itemCount > SEARCH_FROM || search) && (
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("sales:prices.search")}
        />
      )}
      {prices.isPending ? (
        <RowsSkeleton rows={3} />
      ) : prices.isError ? (
        <LoadError onRetry={() => void prices.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>
          {q ? t("sales:prices.noMatch") : t("sales:prices.emptyList")}
        </SectionEmpty>
      ) : (
        <>
          <SectionList>
            {rows.map((row) => (
              <li
                key={row.item.id}
                className="flex items-center gap-2 px-3 py-2 text-sm"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className="min-w-0 flex-1 basis-40 break-words">
                    <Link
                      to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                      params={{ workspaceId, itemId: row.item.id }}
                      className={TEXT_LINK}
                    >
                      <span className="tabular-nums">{itemCode(row.item)}</span>{" "}
                      {row.item.name}
                    </Link>
                    {!row.item.active && (
                      <Badge variant="secondary" className="ms-2">
                        {t("sales:prices.itemOff")}
                      </Badge>
                    )}
                  </span>
                  <span className="min-w-0 flex-1 basis-40 font-medium">
                    <PriceBreaks breaks={row.breaks} currency={list.currency} />
                  </span>
                </div>
                {canEdit && (
                  <RowActions
                    name={row.item.name}
                    onEdit={() => setEditing(row)}
                    onRemove={() => setRemoving(row)}
                  />
                )}
              </li>
            ))}
          </SectionList>
          {prices.hasNextPage && (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              loading={prices.isFetchingNextPage}
              onClick={() => void prices.fetchNextPage()}
            >
              {t("customers:list.more")}
            </Button>
          )}
        </>
      )}
      {canEdit && (
        <>
          <RecordImportDialog
            open={importing}
            onOpenChange={setImporting}
            title={t("sales:prices.import.title")}
            description={t("sales:prices.import.description", {
              currency: list.currency,
            })}
            columns="item, revision, min_quantity, price"
            send={(input) =>
              importPrices.mutateAsync({ priceListId: list.id, ...input })
            }
            pending={importPrices.isPending}
          />
          <AddItemPrices
            workspaceId={workspaceId}
            list={list}
            open={adding}
            onOpenChange={setAdding}
            onSave={save}
          />
          <PriceBreaksDialog
            title={t("sales:prices.breaks.title", {
              item: editing ? itemCode(editing.item) : "",
            })}
            description={t("sales:prices.breaks.description", {
              unit: editing?.item.unitCode ?? "",
            })}
            currency={list.currency}
            unitCode={editing?.item.unitCode ?? ""}
            breaks={editing?.breaks ?? []}
            open={editing !== null}
            onOpenChange={(open) => !open && setEditing(null)}
            onSave={async (breaks) => {
              if (editing) await save(editing.item.id, breaks);
            }}
          />
          <ConfirmDelete
            name={removing ? itemCode(removing.item) : ""}
            title={t("sales:prices.removeTitle", {
              item: removing ? itemCode(removing.item) : "",
            })}
            action={t("sales:prices.remove")}
            description={t("sales:prices.removeHint")}
            open={removing !== null}
            onOpenChange={(open) => !open && setRemoving(null)}
            pending={setPrices.isPending}
            onConfirm={() =>
              removing &&
              void save(removing.item.id, []).then(
                () => setRemoving(null),
                (caught) => toast.error(explain(caught)),
              )
            }
          />
        </>
      )}
    </RecordSection>
  );
}

/** Another item on the list; one that is on it opens with its prices. */
function AddItemPrices({
  workspaceId,
  list,
  open,
  onOpenChange,
  onSave,
}: {
  workspaceId: string;
  list: PriceList;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (itemId: string, breaks: PriceBreak[]) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [item, setItem] = useState<PurchaseItem | null>(null);
  const known = useItemPrices(workspaceId, item?.id ?? "", open);
  const breaks =
    known.data?.priceLists.find((other) => other.id === list.id)?.breaks ?? [];
  useEffect(() => {
    if (open) setItem(null);
  }, [open]);
  return (
    <PriceBreaksDialog
      itemKey={item?.id}
      title={t("sales:prices.addItem")}
      description={
        item
          ? t("sales:prices.breaks.description", { unit: item.unit.code })
          : undefined
      }
      currency={list.currency}
      unitCode={item?.unit.code ?? ""}
      breaks={breaks}
      itemField={
        <FormField id={id} label={t("customers:parts.item")}>
          <PurchaseItemPicker
            id={id}
            workspaceId={workspaceId}
            value={item}
            onChange={setItem}
          />
        </FormField>
      }
      ready={item !== null && known.isSuccess}
      open={open}
      onOpenChange={onOpenChange}
      onSave={async (next) => {
        if (item) await onSave(item.id, next);
      }}
    />
  );
}
