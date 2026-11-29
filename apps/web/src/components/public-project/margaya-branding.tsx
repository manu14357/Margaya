import { useTranslation } from "react-i18next";
import { PUBLIC_SITE_URL } from "@/constants/urls";

export function MargayaBranding() {
  const { t } = useTranslation();

  return (
    // On a touch screen the link's own box is 44px tall, so it is a full
    // touch target; the negative margin keeps the footer's height and look.
    <a
      href={PUBLIC_SITE_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-my-3.5 pointer-coarse:min-h-11"
      data-testid="margaya-branding"
    >
      <span>
        {t("publicProject:branding.poweredBy")}{" "}
        <span className="font-medium">{t("common:appName")}</span>
      </span>
    </a>
  );
}
