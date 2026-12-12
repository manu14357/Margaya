import type { PermissionArea } from "@margaya/permissions";
import { Check, Download, Minus } from "lucide-react";
import { Fragment, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { SettingsSection } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { downloadCsv } from "@/lib/analytics/export";
import type { CatalogArea, MatrixRole } from "./permission-catalog";
import { matrixCsv } from "./permission-catalog";

/**
 * Roles side by side: one row per action, one column per role, read-only,
 * with the same areas, app filter and search as the editor above it.
 */
export function PermissionMatrix({
  areas,
  roles,
  areaLabel,
  fileName,
  showAll,
  onShowAllChange,
}: {
  areas: CatalogArea[];
  roles: MatrixRole[];
  areaLabel: (area: PermissionArea) => string;
  fileName: string;
  /** Undefined hides the switch (every resource is listed anyway). */
  showAll?: boolean;
  onShowAllChange?: (showAll: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const yes = t("roles:matrix.yes");
  const no = t("roles:matrix.no");
  const rowCount = useMemo(
    () =>
      areas.reduce(
        (sum, area) =>
          sum +
          area.resources.reduce(
            (n, resource) => n + resource.actions.length,
            0,
          ),
        0,
      ),
    [areas],
  );

  const download = () =>
    downloadCsv(
      fileName,
      matrixCsv({
        areas,
        roles,
        headers: {
          area: t("roles:matrix.area"),
          resource: t("roles:matrix.resource"),
          permission: t("roles:matrix.permission"),
        },
        areaLabel,
        yes,
        no,
      }),
    );

  return (
    <SettingsSection
      title={t("roles:matrix.title")}
      description={t("roles:matrix.description")}
      actions={
        <>
          {showAll !== undefined && (
            <div className="flex items-center gap-2 pe-1">
              <Switch
                id={`${id}-show-all`}
                checked={showAll}
                onCheckedChange={(value) => onShowAllChange?.(value)}
              />
              <Label
                htmlFor={`${id}-show-all`}
                className="font-normal text-muted-foreground text-xs"
              >
                {t("roles:areas.showAll")}
              </Label>
            </div>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={download}
            disabled={rowCount === 0 || roles.length === 0}
          >
            <Download />
            {t("roles:matrix.download")}
          </Button>
        </>
      }
    >
      {rowCount === 0 ? (
        <p className="rounded-lg border bg-card px-4 py-6 text-center text-muted-foreground text-sm">
          {t("roles:areas.noMatches")}
        </p>
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-lg border bg-card">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <caption className="sr-only">{t("roles:matrix.title")}</caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  className="sticky top-0 left-0 z-20 min-w-48 border-b bg-card px-3 py-2 text-left font-medium text-muted-foreground text-xs"
                >
                  {t("roles:matrix.permission")}
                </th>
                {roles.map((role) => (
                  <th
                    key={role.name}
                    scope="col"
                    className="sticky top-0 z-10 border-b bg-card px-3 py-2 text-center font-medium text-xs capitalize"
                  >
                    {role.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {areas.map((area) => (
                <Fragment key={area.area}>
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={roles.length + 1}
                      className="sticky left-0 border-b bg-muted/60 px-3 py-1.5 text-left font-semibold text-xs"
                    >
                      {areaLabel(area.area)}
                    </th>
                  </tr>
                  {area.resources.map((resource) =>
                    resource.actions.map((action, index) => (
                      <tr
                        key={`${resource.resource}:${action.action}`}
                        className="hover:bg-muted/40"
                      >
                        <th
                          scope="row"
                          className="sticky left-0 z-[1] border-b bg-card px-3 py-1.5 text-left font-normal"
                        >
                          {index === 0 && (
                            <span className="block text-muted-foreground text-xs">
                              {resource.label}
                            </span>
                          )}
                          <span>{action.label}</span>
                        </th>
                        {roles.map((role) => {
                          const granted =
                            role.permissions[resource.resource]?.includes(
                              action.action,
                            ) ?? false;
                          return (
                            <td
                              key={role.name}
                              className="border-b px-3 py-1.5 text-center"
                            >
                              {granted ? (
                                <Check
                                  aria-label={yes}
                                  className="mx-auto size-4 text-primary"
                                />
                              ) : (
                                <Minus
                                  aria-label={no}
                                  className="mx-auto size-4 text-muted-foreground/50"
                                />
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    )),
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsSection>
  );
}
