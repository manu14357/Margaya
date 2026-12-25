import { Ellipsis, type LucideIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import Layout from "@/components/common/layout";
import { ViewTabs } from "@/components/common/view-tabs";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { cn } from "@/lib/cn";
import { CollapsibleProperties } from "./collapsible-properties";

// The one page layout of app records (items first, documents later): the
// shell's top bar (back, one primary action, "More actions"), a header with
// picture, number, revision switcher, status badges and title, content tabs,
// and a properties aside: beside the content when there is room, folded
// above it on narrow screens. The app sidebar is the only left panel, so a record's
// structure is a tab of its page, never a second sidebar.
//
// The shell holds no data: the record page passes its parts in.

export type RecordPageAction = {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect?: () => void;
  /** A link instead of a handler (`<Link to=… />`). */
  render?: ReactElement;
  destructive?: boolean;
  disabled?: boolean;
};

export type RecordPageTab = {
  value: string;
  label: string;
  icon?: LucideIcon;
  /** A count or chip after the label. */
  badge?: ReactNode;
};

export type RecordPageShellProps = {
  /** The record's name: the page title and the header's heading. */
  title: string;
  /** What the heading shows when the name can be changed there. */
  heading?: ReactNode;
  /** The readable number (ITM-0042), shown above the title. */
  number?: string | null;
  /** The browser tab's title; "number · title" when left out. */
  documentTitle?: string;
  /** The top bar's place name (the module), for example "Items". */
  place: string;
  /** A `TopBarBack` to the record's list. */
  back?: ReactNode;
  /** The revision switcher (a select or menu), beside the number. */
  revision?: ReactNode;
  /** Status badges after the number. */
  status?: ReactNode;
  /** The record's picture: an `<img>` or an icon tile, 56 px square. */
  thumbnail?: ReactNode;
  /** Muted lines under the title (created by, dates). */
  meta?: ReactNode;
  /** The one primary action, a `RecordPrimaryAction` (icon-only on phones). */
  primaryAction?: ReactNode;
  /** Secondary actions in the ghost "More actions" menu. */
  moreActions?: readonly RecordPageAction[];
  /** A banner under the header (warnings, "on 2 open change requests"). */
  banner?: ReactNode;
  tabs: readonly RecordPageTab[];
  /** The open tab's value. */
  tab: string;
  onTabChange: (value: string) => void;
  /** The open tab's content. */
  children: ReactNode;
  /** The properties aside (a `PropertyPanel`); folded above on phones. */
  properties?: ReactNode;
  /** The facts are what people come for: unfolded on phones too. */
  propertiesOpen?: boolean;
};

/** The top bar's primary action: icon and label, icon only on phones. */
export function RecordPrimaryAction({
  icon: Icon,
  label,
  onClick,
  render,
  loading,
  disabled,
  variant = "default",
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  render?: ReactElement;
  loading?: boolean;
  disabled?: boolean;
  variant?: "default" | "outline";
}) {
  return (
    <Button
      size="xs"
      variant={variant}
      className="gap-1"
      aria-label={label}
      title={label}
      onClick={onClick}
      render={render}
      loading={loading}
      disabled={disabled}
    >
      <Icon aria-hidden className="size-3" />
      <TopBarLabel className="hidden sm:inline">{label}</TopBarLabel>
    </Button>
  );
}

function MoreActionsMenu({
  actions,
}: {
  actions: readonly RecordPageAction[];
}) {
  const { t } = useTranslation();
  if (actions.length === 0) return null;
  const label = t("common:actions.moreActions");
  const plain = actions.filter((action) => !action.destructive);
  const destructive = actions.filter((action) => action.destructive);
  const item = (action: RecordPageAction) => (
    <MenuItem
      key={action.id}
      variant={action.destructive ? "destructive" : "default"}
      disabled={action.disabled}
      onClick={action.onSelect}
      render={action.render}
    >
      <action.icon aria-hidden />
      {action.label}
    </MenuItem>
  );
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            title={label}
          />
        }
      >
        <Ellipsis aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-44">
        {plain.map(item)}
        {plain.length > 0 && destructive.length > 0 && <MenuSeparator />}
        {destructive.map(item)}
      </MenuPopup>
    </Menu>
  );
}

export function RecordPageShell({
  title,
  heading,
  number,
  documentTitle,
  place,
  back,
  revision,
  status,
  thumbnail,
  meta,
  primaryAction,
  moreActions = [],
  banner,
  tabs,
  tab,
  onTabChange,
  children,
  properties,
  propertiesOpen,
}: RecordPageShellProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const actions =
    primaryAction || moreActions.length > 0 ? (
      <div className="flex items-center gap-1.5">
        {primaryAction}
        <MoreActionsMenu actions={moreActions} />
      </div>
    ) : undefined;

  return (
    <>
      <PageTitle
        title={documentTitle ?? (number ? `${number} · ${title}` : title)}
      />
      <Layout>
        <Layout.TopBar title={place} back={back} actions={actions} />
        <div
          className="@container/record min-h-0 flex-1 overflow-y-auto overscroll-contain"
          data-slot="record-page"
        >
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 md:px-6 md:py-6">
            <header className="flex min-w-0 items-start gap-3">
              {thumbnail && (
                <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40 [&_img]:size-full [&_img]:object-contain">
                  {thumbnail}
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1.5">
                {(number || revision || status) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {number && (
                      <span className="wrap-anywhere min-w-0 font-mono text-muted-foreground text-xs">
                        {number}
                      </span>
                    )}
                    {revision}
                    {status}
                  </div>
                )}
                <h1
                  id={headingId}
                  className="break-words font-semibold text-foreground text-xl leading-7 tracking-tight"
                >
                  {heading ?? title}
                </h1>
                {meta && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 wrap-anywhere text-muted-foreground text-xs">
                    {meta}
                  </div>
                )}
              </div>
            </header>
            {banner}
            <div
              className={cn(
                "grid min-w-0 gap-6",
                properties &&
                  "@4xl/record:grid-cols-[minmax(0,1fr)_20rem] @4xl/record:items-start @4xl/record:gap-8",
              )}
            >
              {properties && (
                <aside
                  aria-label={t("records:page.properties")}
                  className="@4xl/record:sticky @4xl/record:top-0 @4xl/record:order-2 min-w-0"
                >
                  <CollapsibleProperties
                    within="record"
                    startOpen={propertiesOpen}
                  >
                    {properties}
                  </CollapsibleProperties>
                </aside>
              )}
              <div className="@4xl/record:order-1 flex min-w-0 flex-col gap-4">
                <ViewTabs
                  label={t("records:page.sections")}
                  value={tab}
                  className="sticky top-0 z-10 -mx-1"
                  tabs={tabs.map((item) => ({
                    value: item.value,
                    label: item.label,
                    icon: item.icon,
                    badge: item.badge,
                    onSelect: () => onTabChange(item.value),
                  }))}
                />
                <div
                  role="tabpanel"
                  aria-label={tabs.find((item) => item.value === tab)?.label}
                  className="min-w-0"
                >
                  {children}
                </div>
              </div>
            </div>
          </div>
        </div>
      </Layout>
    </>
  );
}

export default RecordPageShell;
