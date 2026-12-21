import { Bot } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ConnectedApp } from "@/fetchers/user/get-account-security";
import useRevokeConnection from "@/hooks/mutations/user/use-revoke-connection";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";

type ConnectedAppsSectionProps = {
  connections: ConnectedApp[] | undefined;
  isLoading: boolean;
  isError: boolean;
};

/** Apps the user let in over MCP or A2A, each with a way to disconnect it. */
export function ConnectedAppsSection({
  connections,
  isLoading,
  isError,
}: ConnectedAppsSectionProps) {
  const { t } = useTranslation();
  const revokeConnection = useRevokeConnection();

  const disconnect = async (connection: ConnectedApp) => {
    try {
      await revokeConnection.mutateAsync(connection.id);
      toast.success(t("settings:securityPage.connections.disconnected"));
    } catch {
      toast.error(t("settings:securityPage.connections.error"));
    }
  };

  return (
    <SettingsSection
      title={t("settings:securityPage.connections.title")}
      description={t("settings:securityPage.connections.subtitle")}
    >
      <SettingsGroup>
        {isLoading ? (
          <div className="space-y-2 p-4" aria-busy="true">
            <Skeleton className="h-10 w-full" />
          </div>
        ) : isError || !connections ? (
          <SettingsGroupMessage tone="error">
            {t("settings:securityPage.connections.loadError")}
          </SettingsGroupMessage>
        ) : connections.length === 0 ? (
          <SettingsGroupMessage>
            {t("settings:securityPage.connections.empty")}
          </SettingsGroupMessage>
        ) : (
          connections.map((connection) => {
            const name =
              connection.clientName ??
              t("settings:securityPage.connections.unknownApp");
            const details = [
              connection.clientHost
                ? t("settings:securityPage.connections.publishedBy", {
                    host: connection.clientHost,
                  })
                : null,
              connection.resource === "a2a"
                ? t("settings:securityPage.connections.viaA2a")
                : connection.resource === "app"
                  ? t("settings:securityPage.connections.viaApp")
                  : t("settings:securityPage.connections.viaMcp"),
              connection.lastUsedAt
                ? t("settings:securityPage.connections.lastUsed", {
                    date: formatRelativeTime(connection.lastUsedAt),
                  })
                : t("settings:securityPage.connections.neverUsed"),
              t("settings:securityPage.connections.connected", {
                date: formatDateTime(connection.createdAt),
              }),
              t("settings:securityPage.connections.expires", {
                date: formatDateTime(connection.expiresAt),
              }),
            ].filter(Boolean);

            return (
              <SettingsRow
                key={connection.id}
                label={
                  <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                    <Bot
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span className="break-words">{name}</span>
                  </span>
                }
                badge={
                  <>
                    <Badge
                      variant={connection.write ? "warning" : "secondary"}
                      size="sm"
                    >
                      {connection.write
                        ? t("settings:securityPage.connections.readWrite")
                        : t("settings:securityPage.connections.readOnly")}
                    </Badge>
                    {/* A workspace's own app was registered by its admins. */}
                    {connection.clientHost ||
                    connection.resource === "app" ? null : (
                      <Badge variant="outline" size="sm">
                        {t("settings:securityPage.connections.unverified")}
                      </Badge>
                    )}
                  </>
                }
                description={details.join(" · ")}
              >
                <Button
                  variant="outline"
                  size="sm"
                  disabled={
                    revokeConnection.isPending &&
                    revokeConnection.variables === connection.id
                  }
                  aria-label={t(
                    "settings:securityPage.connections.disconnectAria",
                    { app: name },
                  )}
                  onClick={() => disconnect(connection)}
                >
                  {t("settings:securityPage.connections.disconnect")}
                </Button>
              </SettingsRow>
            );
          })
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}
