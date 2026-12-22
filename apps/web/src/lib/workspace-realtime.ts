import type { QueryClient } from "@tanstack/react-query";
import { invalidatePlantOnHint } from "@/components/home/plant-realtime";
import { invalidateImplementationOnHint } from "@/components/implementation/implementation-realtime";
import { invalidateUserProfileQueries } from "@/hooks/mutations/invalidate-user-profile-queries";
import { invalidateProjectListQueries } from "@/hooks/mutations/project/invalidate-project-list-queries";
import { pageQueryKeys } from "@/hooks/queries/page/page-query-keys";
import { pageCollectionKeys } from "@/hooks/queries/page/use-page-collections";
import { pageTagKeys } from "@/hooks/queries/page/use-page-tags";
import { userTimezoneQueryKey } from "@/hooks/queries/user/use-user-timezone";
import { invalidateTaskQueries } from "@/lib/task-query/cache";

// User-socket hints about shared workspace data (ws/workspace-hints.ts in the
// API). They reach every tab and device, including the desktop app, whatever
// screen is open. They carry ids only; the handler refetches. The user
// channel does not skip the tab that made the change, so its echo refetches
// once more, which is harmless.

export type WorkspaceUserMessage = {
  type?: string;
  workspaceId?: string | null;
  userId?: string | null;
  /** Record hints (ws/record-hints.ts in the API): what changed, ids only. */
  recordType?: string | null;
  recordId?: string | null;
};

/** Better Auth keeps the session and organizations outside TanStack Query. */
export type AuthStoreRefresh = {
  /** Refetches the signed-in session (name, avatar, email, locale). */
  session: () => void;
  /** Refetches the workspace list and the active workspace. */
  workspaces: () => void;
};

const ws = (root: string, workspaceId?: string | null) =>
  workspaceId ? [root, workspaceId] : [root];

/** Invalidates what the hint makes stale; returns whether it handled it. */
export function handleWorkspaceUserMessage(
  queryClient: QueryClient,
  message: WorkspaceUserMessage,
  {
    currentUserId,
    refresh,
  }: { currentUserId: string; refresh: AuthStoreRefresh },
): boolean {
  invalidatePlantOnHint(queryClient, message);
  invalidateImplementationOnHint(queryClient, message);
  // Groups list only current members, so a member leaving changes them.
  if (message.type === "WORKSPACE_MEMBERS_UPDATED") {
    void queryClient.invalidateQueries({
      queryKey: ws("groups", message.workspaceId),
    });
  }
  switch (message.type) {
    // Workspace groups and extensions (settings, pickers, the
    // project Apps tab and task buttons).
    case "GROUPS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("groups", message.workspaceId),
      });
      // The notification group settings show group names.
      void queryClient.invalidateQueries({
        queryKey: ws("notify-groups", message.workspaceId),
      });
      return true;
    }
    // Which groups hear of module events (module settings).
    case "NOTIFY_GROUPS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("notify-groups", message.workspaceId),
      });
      return true;
    }
    case "EXTENSIONS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("extensions", message.workspaceId),
      });
      return true;
    }
    // A person's name, avatar, email, locale or time zone changed; it shows
    // on tasks, comments, member lists and pickers. My own change also
    // reloads my session (header, locale) and time zone on my other devices.
    case "USER_PROFILE_UPDATED": {
      void invalidateUserProfileQueries(queryClient);
      if (message.userId && message.userId === currentUserId) {
        refresh.session();
        void queryClient.invalidateQueries({ queryKey: userTimezoneQueryKey });
      }
      return true;
    }
    // Name, slug, logo or settings (time zone) of a workspace.
    case "WORKSPACE_UPDATED": {
      refresh.workspaces();
      void queryClient.invalidateQueries({ queryKey: ["workspace", "full"] });
      void queryClient.invalidateQueries({
        queryKey: ws("workspace-settings", message.workspaceId),
      });
      // Cycle dates follow the workspace time zone.
      void queryClient.invalidateQueries({ queryKey: ["cycles"] });
      // The company block every PDF and settings page reads.
      void queryClient.invalidateQueries({
        queryKey: ws("company-profile", message.workspaceId),
      });
      return true;
    }
    // A custom role was created, edited or deleted: the roles editor, the
    // matrix, member lists and everyone's own rights refetch, so buttons a
    // lost right allowed disappear (the API refuses them anyway).
    case "WORKSPACE_ROLES_UPDATED": {
      for (const root of [
        "workspace-roles",
        "workspace-capabilities",
        "who-can",
        "workspace-users",
      ]) {
        void queryClient.invalidateQueries({
          queryKey: ws(root, message.workspaceId),
        });
      }
      for (const root of ["project-rights", "project-audience"]) {
        void queryClient.invalidateQueries({ queryKey: [root] });
      }
      return true;
    }
    // Numbering sequences (settings and every "next number" preview).
    case "NUMBERING_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("numbering", message.workspaceId),
      });
      return true;
    }
    case "APPROVAL_POLICIES_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("approval-policies", message.workspaceId),
      });
      return true;
    }
    // AI switches: the settings page and whether AI buttons show.
    case "AI_SETTINGS_UPDATED": {
      for (const part of ["settings", "availability"]) {
        void queryClient.invalidateQueries({
          queryKey: ["ai", ...ws(part, message.workspaceId)],
        });
      }
      return true;
    }
    case "PAGE_TEMPLATES_UPDATED": {
      void queryClient.invalidateQueries({ queryKey: ["page-templates"] });
      return true;
    }
    // A project's wallboard list changed (sent only to who can see it).
    case "WALLBOARDS_UPDATED": {
      void queryClient.invalidateQueries({ queryKey: ["wallboards"] });
      return true;
    }
    // A project was created, renamed, reordered, archived, trashed, restored
    // or purged: sidebars, switchers, favorites, recents, archive and trash.
    case "PROJECTS_UPDATED": {
      invalidateProjectListQueries(
        queryClient,
        message.workspaceId ?? undefined,
      );
      return true;
    }
    // An app was switched on or off, or its settings changed: the rail,
    // Customize sidebar → Modules and every app gate refetch.
    case "WORKSPACE_APPS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("workspace-apps", message.workspaceId),
      });
      // Each app's setup checklist and module help follow what is on.
      void queryClient.invalidateQueries({
        queryKey: ws("module-setup", message.workspaceId),
      });
      return true;
    }
    // Sites and units of measure (platform frame): pickers and settings.
    case "SITES_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("sites", message.workspaceId),
      });
      return true;
    }
    case "UNITS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("units", message.workspaceId),
      });
      return true;
    }
    // The idle lock (every member), email domains and OAuth apps
    // (admins) of a workspace (workspace-security/events.ts in the API).
    case "WORKSPACE_SECURITY_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: [
          ...ws("workspace-security", message.workspaceId),
          "settings",
        ],
      });
      return true;
    }
    case "WORKSPACE_DOMAINS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: [...ws("workspace-security", message.workspaceId), "domains"],
      });
      return true;
    }
    case "OAUTH_APPS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: [
          ...ws("workspace-security", message.workspaceId),
          "oauth-apps",
        ],
      });
      return true;
    }
    // An NCR, NCR type, gauge, calibration or Quality setting
    // changed: every Quality screen of the workspace refetches.
    // wave2-J: a change request, its items, stage, approval or categories
    // changed: every change request screen of the workspace refetches.
    case "CHANGE_REQUESTS_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("change-requests", message.workspaceId),
      });
      return true;
    }
    case "QUALITY_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("quality", message.workspaceId),
      });
      return true;
    }
    // Costing rates, settings, the ledger, expenses or exports
    // changed: every Costing screen of the workspace refetches (ids only;
    // amounts come back through the cost routes).
    case "COSTING_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("costing", message.workspaceId),
      });
      return true;
    }
    // An exchange rate was added or removed (ids only, never a rate).
    case "EXCHANGE_RATES_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: message.workspaceId
          ? ["costing", message.workspaceId, "exchange-rates"]
          : ["costing"],
      });
      return true;
    }
    // An item, its revisions, categories, settings or a task's linked items
    // changed: every Items screen of the workspace and the task sidebar's
    // Items property refetch.
    case "ITEMS_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("items", message.workspaceId),
      });
      return true;
    }
    // Configurator questions and rules, materials, an engineering
    // BOM, compliance or a formula changed, or a quote line was configured.
    case "ENGINEERING_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: [...ws("items", message.workspaceId), "engineering"],
      });
      void queryClient.invalidateQueries({
        queryKey: [...ws("sales", message.workspaceId), "configurator"],
      });
      return true;
    }
    // A box or pallet was packed, closed, moved or shipped.
    case "HANDLING_UNITS_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: [...ws("inventory", message.workspaceId), "units"],
      });
      return true;
    }
    // Stock moved, or a stock document, count, bin or setting changed: every
    // Inventory screen of the workspace refetches, and an order's receipts.
    case "STOCK_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("inventory", message.workspaceId),
      });
      // A lot's page shows where it is and how much is left.
      void queryClient.invalidateQueries({
        queryKey: ws("lots", message.workspaceId),
      });
      // Stock value follows the stock.
      void queryClient.invalidateQueries({
        queryKey: [...ws("costing", message.workspaceId), "valuation"],
      });
      return true;
    }
    // Finance settings (costing method, bill tolerances, budget
    // control) and tax codes; no amounts in either.
    case "FINANCE_SETTINGS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: [...ws("finance", message.workspaceId), "settings"],
      });
      void queryClient.invalidateQueries({
        queryKey: [...ws("costing", message.workspaceId), "valuation"],
      });
      return true;
    }
    case "TAX_CODES_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: [...ws("finance", message.workspaceId), "tax-codes"],
      });
      return true;
    }
    // A pricing rule changed (id only). The price looked up for a
    // customer on a sales line follows the rules.
    case "PRICING_RULES_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: [...ws("finance", message.workspaceId), "pricing-rules"],
      });
      void queryClient.invalidateQueries({
        queryKey: [...ws("customers", message.workspaceId), "prices"],
      });
      return true;
    }
    // A supplier, order, request for quote or supplier quote changed (ids
    // only; prices come back through the purchasing routes).
    case "PURCHASING_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("purchasing", message.workspaceId),
      });
      // Orders count as committed cost on their projects.
      void queryClient.invalidateQueries({
        queryKey: ws("costing", message.workspaceId),
      });
      return true;
    }
    // A supplier bill changed (ids only; amounts come back through
    // the bill routes). The price variance in Costing reads approved bills.
    case "SUPPLIER_BILLS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: [...ws("purchasing", message.workspaceId), "bills"],
      });
      void queryClient.invalidateQueries({
        queryKey: [...ws("costing", message.workspaceId), "variance"],
      });
      return true;
    }
    // A lot, hold or recall changed without stock moving.
    case "LOTS_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("lots", message.workspaceId),
      });
      return true;
    }
    // A work order, operation or work instruction changed (ids only; costs
    // come back through the cost routes).
    case "PRODUCTION_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("production", message.workspaceId),
      });
      // OEE counts the pieces reported and the stops recorded.
      void queryClient.invalidateQueries({
        queryKey: ["maintenance", ...ws("oee", message.workspaceId)],
      });
      return true;
    }
    // A machine's state, setup or unclaimed running time changed (ids only).
    case "MACHINES_CHANGED": {
      // MTBF (kpis) and OEE read machine running time too.
      for (const list of ["machines", "scoreboard", "kpis", "oee"]) {
        void queryClient.invalidateQueries({
          queryKey: ["maintenance", ...ws(list, message.workspaceId)],
        });
      }
      void queryClient.invalidateQueries({
        queryKey: [...ws("production", message.workspaceId), "floor"],
      });
      return true;
    }
    // A maintenance order, work center (also down or up), plan, process,
    // failure mode or setting changed. Order keys carry no workspace, so the
    // whole Maintenance root refetches; a work center also shows on the
    // floor, the plan and work order pages.
    case "MAINTENANCE_CHANGED": {
      void queryClient.invalidateQueries({ queryKey: ["maintenance"] });
      if (message.recordType === "work_center" || !message.recordType) {
        void queryClient.invalidateQueries({
          queryKey: [...ws("production", message.workspaceId), "floor"],
        });
        void queryClient.invalidateQueries({
          queryKey: ws("scheduling", message.workspaceId),
        });
      }
      return true;
    }
    // Assets and locations (register, pickers, the task's assets).
    case "ASSETS_CHANGED": {
      void queryClient.invalidateQueries({ queryKey: ["assets"] });
      return true;
    }
    // A customer or price list changed: Sales and Service both show them.
    case "CUSTOMERS_CHANGED": {
      for (const module of ["customers", "sales", "service"]) {
        void queryClient.invalidateQueries({
          queryKey: ws(module, message.workspaceId),
        });
      }
      return true;
    }
    // Ids only, like the modules above: prices, costs and people's details
    // come back through their own routes.
    case "SALES_CHANGED":
    case "SERVICE_CHANGED":
    case "PEOPLE_CHANGED":
    case "SCHEDULE_CHANGED": {
      const module = {
        SALES_CHANGED: "sales",
        SERVICE_CHANGED: "service",
        PEOPLE_CHANGED: "people",
        SCHEDULE_CHANGED: "scheduling",
      }[message.type];
      void queryClient.invalidateQueries({
        queryKey: ws(module, message.workspaceId),
      });
      return true;
    }
    // A course, assignment or completion changed (ids only). A pass can
    // grant a skill; People hears that through its own message.
    case "TRAINING_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("training", message.workspaceId),
      });
      return true;
    }
    // A planning run, planned order, suggestion, expected demand or
    // setting changed (ids only). Item pages and sales lines read planning
    // too, under the same root.
    // A workspace automation rule changed, ran, or turned itself off
    // (rule id only): Settings → Automation refetches its lists and runs.
    case "AUTOMATION_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("workspace-rules", message.workspaceId),
      });
      return true;
    }
    case "PLANNING_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("mrp", message.workspaceId),
      });
      return true;
    }
    // Printers, label designs, PDF layouts, the allow-list or a print
    // job changed; a record was signed or the signature settings changed.
    case "PRINTING_CHANGED": {
      void queryClient.invalidateQueries({
        queryKey: ws("printing", message.workspaceId),
      });
      return true;
    }
    case "SIGNATURES_CHANGED":
    case "SIGNATURE_SETTINGS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("signatures", message.workspaceId),
      });
      return true;
    }
    // Workspace labels: pickers, and the name and colour on every task.
    case "LABELS_UPDATED": {
      void queryClient.invalidateQueries({ queryKey: ["labels"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["task"] });
      void invalidateTaskQueries(queryClient);
      return true;
    }
    // Workspace views (project views use the project socket).
    case "VIEWS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("views", message.workspaceId),
      });
      void queryClient.invalidateQueries({
        queryKey: ws("favorites", message.workspaceId),
      });
      void queryClient.invalidateQueries({
        queryKey: ws("recent-visits", message.workspaceId),
      });
      return true;
    }
    // Something in my favorites or recent visits was renamed, archived,
    // moved, trashed or deleted.
    case "REFERENCES_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: ws("favorites", message.workspaceId),
      });
      void queryClient.invalidateQueries({
        queryKey: ws("recent-visits", message.workspaceId),
      });
      return true;
    }
    // Workspace page tags were created, renamed, recolored or deleted. A
    // delete takes the tag off pages in every project, so page lists and
    // open pages refetch as well as the tag list.
    case "PAGE_TAGS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: message.workspaceId
          ? pageTagKeys.list(message.workspaceId)
          : pageTagKeys.all(),
      });
      void queryClient.invalidateQueries({ queryKey: pageQueryKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: pageQueryKeys.all() });
      return true;
    }
    // My collections changed, or a page change may have moved pages in or
    // out of them: the sidebar list and open collections refetch.
    case "PAGE_COLLECTIONS_UPDATED": {
      void queryClient.invalidateQueries({
        queryKey: pageCollectionKeys.all(),
      });
      return true;
    }
    default:
      return false;
  }
}
