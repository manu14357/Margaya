import type { AppKey } from "@margaya/apps";
import type { AppLocale } from "../project-template/text";

// What each module offers its intro card: the setup checklist (first steps,
// each done once the workspace has the thing) and, optionally, sample data.
// Each module's provider registers itself from providers/<module>.ts.
//
// A sample loader creates records through the module's own services (so
// numbering, history, events and checks all apply) and reports every record
// it made through `track`, which writes the module_sample_record row that
// lets "Remove sample data" find it again. Removal walks the tracked rows
// newest first and asks the provider to delete each one; a record that is
// now in use by people's own work is kept and counted, never forced.

export type SampleContext = {
  workspaceId: string;
  userId: string;
  /** The language sample names are written in (the loader's). */
  locale: AppLocale;
  /** Records the created record for removal; call it right after creating. */
  track: (recordType: string, recordId: string) => Promise<void>;
};

export type SampleRecord = { recordType: string; recordId: string };

export type RemoveOutcome = "removed" | "kept";

/**
 * Pages with their own intro card that are not an app of their own: each
 * lives under an app (its switch) and is read with that app's permission.
 */
export const HELP_PAGES = { configurator: "items" } as const satisfies Record<
  string,
  AppKey
>;
export type HelpPage = keyof typeof HELP_PAGES;
/** What an intro card is for: an app, or a page under one. */
export type HelpKey = AppKey | HelpPage;

export function isHelpPage(key: HelpKey): key is HelpPage {
  return Object.hasOwn(HELP_PAGES, key);
}

/** The app whose switch and read permission a help key follows. */
export function helpApp(key: HelpKey): AppKey {
  return isHelpPage(key) ? HELP_PAGES[key] : key;
}

export type ModuleHelpProvider = {
  appKey: HelpKey;
  /** Checklist steps in order; keys are stable (the web labels them). */
  steps: readonly {
    key: string;
    done: (workspaceId: string) => Promise<boolean>;
  }[];
  sample?: {
    /**
     * The module's own rights its sample writes need, checked before a load
     * on top of workspace:manage_settings, project:create and task:create.
     */
    loadPermissions?: Record<string, string[]>;
    /** Likewise before a removal, on top of project:delete. */
    removePermissions?: Record<string, string[]>;
    load: (context: SampleContext) => Promise<void>;
    /** Deletes one tracked record; "kept" when it is now in use. */
    remove: (
      record: SampleRecord,
      context: { workspaceId: string; userId: string },
    ) => Promise<RemoveOutcome>;
  };
};

const providers = new Map<HelpKey, ModuleHelpProvider>();

export function registerModuleHelp(provider: ModuleHelpProvider) {
  providers.set(provider.appKey, provider);
}

export function moduleHelpProvider(appKey: HelpKey) {
  return providers.get(appKey);
}
