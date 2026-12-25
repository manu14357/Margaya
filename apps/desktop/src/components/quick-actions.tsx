import { useT } from "../lib/i18n";
import { api, type ShortcutAction, type ShortcutView } from "../lib/ipc";
import { formatAccelerator, type Platform } from "../lib/shortcuts";

const ICONS: Record<string, string> = {
  search: "M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM10.7 10.7 14 14",
  quickAdd: "M8 3v10M3 8h10",
  today: "M3 4h10v9.5H3zM3 7h10M5.5 2.5V5M10.5 2.5V5M6 10.2l1.4 1.3 2.6-2.8",
  timer: "M8 14A5 5 0 1 0 8 4a5 5 0 0 0 0 10zM8 6.5V9l1.6 1M6.5 1.8h3",
  files:
    "M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.7h4.5a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z",
};

const ACTIONS: { action: ShortcutAction; label: string; hint?: string }[] = [
  { action: "search", label: "jumpList.search" },
  { action: "quickAdd", label: "jumpList.quickAdd" },
  { action: "today", label: "today.title" },
  { action: "timer", label: "timer.title" },
  { action: "files", label: "files.title", hint: "files.launcherHint" },
];

/** The app's own windows, one click away, with their shortcuts. */
export function QuickActions({
  shortcuts,
  platform,
  onError,
}: {
  shortcuts: ShortcutView[];
  platform: Platform;
  onError: (error: unknown) => void;
}) {
  const t = useT();
  return (
    <nav className="quick-actions" aria-label={t("launcher.quickActions")}>
      {ACTIONS.map(({ action, label, hint }) => {
        const shortcut = shortcuts.find((item) => item.action === action);
        const keys =
          shortcut?.accelerator && shortcut.active
            ? formatAccelerator(shortcut.accelerator, platform)
            : null;
        return (
          <button
            key={action}
            type="button"
            className="quick-action"
            title={[hint ? t(hint) : null, keys].filter(Boolean).join(" · ")}
            onClick={() => void api.runAction(action).catch(onError)}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d={ICONS[action]} />
            </svg>
            <span className="quick-action-label">{t(label)}</span>
          </button>
        );
      })}
    </nav>
  );
}
