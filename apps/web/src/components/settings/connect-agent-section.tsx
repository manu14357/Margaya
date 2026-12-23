import { Bot, Copy } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SettingsSection } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getApiUrl } from "@/fetchers/get-api-url";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { toast } from "@/lib/toast";

// "Connect your agent" on the API keys page: this server's own MCP address
// and a prompt to paste into an AI agent, so nobody has to work out the
// address of a self-hosted or separately hosted API. Nothing secret shows:
// the agent signs in through the browser, or with a key made on this page.

/** The MCP address of this server, absolute even for a same-origin API. */
export function mcpAddress(origin = window.location.origin) {
  return new URL(getApiUrl("/mcp"), origin).href;
}

export function ConnectAgentSection() {
  const { t } = useTranslation();
  const addressId = useId();
  const promptId = useId();
  const address = mcpAddress();
  const prompt = t("settings:connectAgent.prompt", { url: address });

  const copy = async (text: string) => {
    if (await copyToClipboard(text)) {
      toast.success(t("settings:connectAgent.copied"));
    } else {
      toast.error(t("settings:connectAgent.copyFailed"));
    }
  };

  return (
    <SettingsSection
      title={t("settings:connectAgent.title")}
      description={t("settings:connectAgent.description")}
    >
      <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={addressId} className="font-medium text-sm">
            {t("settings:connectAgent.address")}
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={addressId}
              readOnly
              value={address}
              className="font-mono text-sm"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 self-start sm:self-auto"
              onClick={() => void copy(address)}
            >
              <Copy />
              {t("settings:connectAgent.copyAddress")}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            {t("settings:connectAgent.addressHint")}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={promptId}
            className="flex items-center gap-1.5 font-medium text-sm"
          >
            <Bot aria-hidden className="size-4 text-muted-foreground" />
            {t("settings:connectAgent.promptLabel")}
          </label>
          <Textarea
            id={promptId}
            readOnly
            value={prompt}
            rows={5}
            className="text-sm"
          />
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copy(prompt)}
            >
              <Copy />
              {t("settings:connectAgent.copyPrompt")}
            </Button>
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}

export default ConnectAgentSection;
