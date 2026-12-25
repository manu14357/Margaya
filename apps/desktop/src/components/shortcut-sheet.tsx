import { useT } from "../lib/i18n";
import { formatAccelerator, type Platform } from "../lib/shortcuts";

type Row = { label: string; keys: string; click?: boolean };

const WINDOW: Row[] = [
  { label: "sheet.commandMenu", keys: "CommandOrControl+KeyK" },
  { label: "sheet.zoomIn", keys: "CommandOrControl+Plus" },
  { label: "sheet.zoomOut", keys: "CommandOrControl+Minus" },
  { label: "sheet.zoomReset", keys: "CommandOrControl+Digit0" },
  { label: "sheet.reload", keys: "CommandOrControl+KeyR" },
  { label: "sheet.newWindow", keys: "CommandOrControl", click: true },
];
const LAUNCHER: Row[] = [
  { label: "sheet.openServer", keys: "CommandOrControl+Digit1" },
];

/** The keys that work inside a window: a list to look things up in. */
export function ShortcutSheet({ platform }: { platform: Platform }) {
  const t = useT();
  const section = (heading: string, rows: Row[]) => (
    <section>
      <h3 className="section-title">{t(heading)}</h3>
      <dl className="settings-group sheet">
        {rows.map((row) => {
          const keys = formatAccelerator(row.keys, platform);
          return (
            <div key={row.label} className="sheet-row">
              <dt>{t(row.label)}</dt>
              <dd>
                <kbd className="shortcut-keys">
                  {row.click
                    ? `${formatAccelerator(`${row.keys}+`, platform)} + ${t("sheet.click")}`
                    : row.label === "sheet.openServer"
                      ? `${keys} – 9`
                      : keys}
                </kbd>
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
  return (
    <>
      {section("sheet.windowHeading", WINDOW)}
      {section("sheet.launcherHeading", LAUNCHER)}
    </>
  );
}
