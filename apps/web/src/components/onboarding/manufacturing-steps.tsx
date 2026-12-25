import { ArrowRight, CircleAlert, Factory } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveCompanyProfile } from "@/fetchers/company-profile/company-profile";
import { createItem } from "@/fetchers/item/item";
import { createWorkCenter } from "@/fetchers/maintenance/maintenance";
import { createSite } from "@/fetchers/site/site";
import { useLoadSamplePlant } from "@/hooks/queries/module-help/use-sample-plant";
import { useLocale } from "@/hooks/use-locale";
import { cn } from "@/lib/cn";
import { SetupHeading } from "./setup-layout";
import { CreatedSummary, StepFooter } from "./setup-parts";

// The manufacturing first run, after the workspace is made: company name and
// currency, the first site and work center, then the first item or a sample
// plant. Each step saves through the normal routes, shows what it made when
// the person comes back, and can be skipped.

export type PlantSetup = {
  company?: string;
  site?: { id: string; name: string };
  workCenter?: { id: string; name: string };
  item?: { id: string; name: string };
  sample?: boolean;
};

type StepProps = {
  workspaceId: string;
  setup: PlantSetup;
  headingRef: React.Ref<HTMLHeadingElement>;
  stepPrefix?: string;
  announce: (message: string) => void;
  onSaved: (patch: PlantSetup) => void;
  onBack: () => void;
  onContinue: () => void;
};

const CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "INR",
  "CAD",
  "AUD",
  "JPY",
  "CNY",
  "CHF",
  "SEK",
  "MXN",
  "BRL",
] as const;

// The usual currency of a few regions; anything else starts as USD.
const REGION_CURRENCY: Record<string, string> = {
  GB: "GBP",
  IN: "INR",
  CA: "CAD",
  AU: "AUD",
  JP: "JPY",
  CN: "CNY",
  CH: "CHF",
  SE: "SEK",
  MX: "MXN",
  BR: "BRL",
  DE: "EUR",
  FR: "EUR",
  ES: "EUR",
  IT: "EUR",
  NL: "EUR",
  PT: "EUR",
  AT: "EUR",
  BE: "EUR",
  FI: "EUR",
  IE: "EUR",
  PL: "PLN",
  TR: "TRY",
};

/** A starting currency from the person's language and region. */
export function defaultCurrency(locale: string): string {
  const region = locale.split("-")[1]?.toUpperCase() ?? "";
  if (REGION_CURRENCY[region]) return REGION_CURRENCY[region];
  const language = locale.split("-")[0]?.toLowerCase();
  if (["de", "fr", "es", "it", "nl", "pt", "fi"].includes(language ?? "")) {
    return "EUR";
  }
  return "USD";
}

/** A site code from its name: letters and digits, upper case, at most 8. */
export function siteCodeFor(name: string): string {
  const code = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 8);
  return code || "SITE1";
}

function ErrorAlert({ message }: { message: string }) {
  const { t } = useTranslation();
  return (
    <Alert variant="error">
      <CircleAlert aria-hidden />
      <AlertDescription className="text-foreground">{message}</AlertDescription>
      <AlertAction>
        <Button type="submit" size="sm" variant="outline">
          {t("auth:onboarding.tryAgain")}
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function CompanyStep({
  workspaceId,
  workspaceName,
  setup,
  headingRef,
  stepPrefix,
  announce,
  onSaved,
  onBack,
  onContinue,
}: StepProps & { workspaceName: string }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const [name, setName] = useState(setup.company ?? workspaceName);
  const [currency, setCurrency] = useState(() => defaultCurrency(locale));
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const trimmed = name.trim();
  const code = currency.trim().toUpperCase();
  const nameError =
    attempted && !trimmed
      ? t("onboarding:manufacturing.company.nameRequired")
      : null;
  const currencyError =
    attempted && !/^[A-Z]{3}$/.test(code)
      ? t("onboarding:manufacturing.company.currencyInvalid")
      : null;

  if (setup.company) {
    return (
      <div className="space-y-6">
        <SetupHeading
          title={t("onboarding:manufacturing.company.title")}
          description={t("onboarding:manufacturing.company.subtitle")}
          headingRef={headingRef}
          stepPrefix={stepPrefix}
        />
        <CreatedSummary
          name={setup.company}
          label={t("onboarding:manufacturing.company.saved")}
        />
        <StepFooter onBack={onBack}>
          <Button type="button" onClick={onContinue}>
            {t("auth:onboarding.continue")}
            <ArrowRight className="size-4" />
          </Button>
        </StepFooter>
      </div>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    if (!trimmed || !/^[A-Z]{3}$/.test(code)) return;
    setFailed(false);
    setSaving(true);
    try {
      await saveCompanyProfile(workspaceId, {
        legalName: trimmed,
        currency: code,
      });
      announce(t("onboarding:manufacturing.company.saved"));
      onSaved({ company: trimmed });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <SetupHeading
        title={t("onboarding:manufacturing.company.title")}
        description={t("onboarding:manufacturing.company.subtitle")}
        headingRef={headingRef}
        stepPrefix={stepPrefix}
      />
      <div className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-name`}>
            {t("onboarding:manufacturing.company.name")}
          </Label>
          <Input
            id={`${id}-name`}
            value={name}
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("onboarding:manufacturing.company.namePlaceholder")}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? `${id}-name-error` : undefined}
            autoComplete="organization"
            disabled={saving}
            className="text-base sm:text-sm"
          />
          {nameError && (
            <p
              id={`${id}-name-error`}
              className="text-destructive-foreground text-xs"
            >
              {nameError}
            </p>
          )}
        </div>
        <div className="flex flex-col items-start gap-1.5">
          <Label htmlFor={`${id}-currency`}>
            {t("onboarding:manufacturing.company.currency")}
          </Label>
          <Input
            id={`${id}-currency`}
            value={currency}
            maxLength={3}
            list={`${id}-currencies`}
            onChange={(event) => setCurrency(event.target.value.toUpperCase())}
            aria-invalid={currencyError ? true : undefined}
            aria-describedby={`${id}-currency-hint`}
            autoComplete="off"
            disabled={saving}
            className="w-32 font-mono text-base uppercase sm:text-sm"
          />
          <datalist id={`${id}-currencies`}>
            {CURRENCIES.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          <p
            id={`${id}-currency-hint`}
            className={cn(
              "text-xs",
              currencyError
                ? "text-destructive-foreground"
                : "text-muted-foreground",
            )}
          >
            {currencyError ??
              t("onboarding:manufacturing.company.currencyHint")}
          </p>
        </div>
      </div>
      {failed && (
        <ErrorAlert message={t("onboarding:manufacturing.company.error")} />
      )}
      <StepFooter onBack={onBack}>
        <Button type="button" variant="ghost" onClick={onContinue}>
          {t("auth:onboarding.skip")}
        </Button>
        <Button type="submit" loading={saving}>
          {t("onboarding:manufacturing.saveContinue")}
          <ArrowRight className="size-4" />
        </Button>
      </StepFooter>
    </form>
  );
}

export function PlantStep({
  workspaceId,
  setup,
  headingRef,
  stepPrefix,
  announce,
  onSaved,
  onBack,
  onContinue,
}: StepProps) {
  const { t } = useTranslation();
  const id = useId();
  const [siteName, setSiteName] = useState(
    setup.site?.name ?? t("onboarding:manufacturing.plant.siteDefault"),
  );
  const [workCenter, setWorkCenter] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const siteError =
    attempted && !setup.site && !siteName.trim()
      ? t("onboarding:manufacturing.plant.siteRequired")
      : null;
  const centerError =
    attempted && !workCenter.trim()
      ? t("onboarding:manufacturing.plant.workCenterRequired")
      : null;

  if (setup.site && setup.workCenter) {
    return (
      <div className="space-y-6">
        <SetupHeading
          title={t("onboarding:manufacturing.plant.title")}
          description={t("onboarding:manufacturing.plant.subtitle")}
          headingRef={headingRef}
          stepPrefix={stepPrefix}
        />
        <div className="space-y-2">
          <CreatedSummary
            name={setup.site.name}
            label={t("onboarding:manufacturing.plant.siteCreated")}
          />
          <CreatedSummary
            name={setup.workCenter.name}
            label={t("onboarding:manufacturing.plant.workCenterCreated")}
          />
        </div>
        <StepFooter onBack={onBack}>
          <Button type="button" onClick={onContinue}>
            {t("auth:onboarding.continue")}
            <ArrowRight className="size-4" />
          </Button>
        </StepFooter>
      </div>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    const site = siteName.trim();
    const center = workCenter.trim();
    if ((!setup.site && !site) || !center) return;
    setFailed(false);
    setSaving(true);
    try {
      // A site made on an earlier try is kept, so a retry never doubles it.
      let made = setup.site;
      if (!made) {
        const created = await createSite(workspaceId, {
          code: siteCodeFor(site),
          name: site,
        });
        made = { id: created.id, name: created.name };
        onSaved({ site: made });
      }
      const centerRow = await createWorkCenter(workspaceId, {
        name: center,
        siteId: made.id,
      });
      announce(t("onboarding:manufacturing.plant.workCenterCreated"));
      onSaved({
        site: made,
        workCenter: { id: centerRow.id, name: centerRow.name },
      });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <SetupHeading
        title={t("onboarding:manufacturing.plant.title")}
        description={t("onboarding:manufacturing.plant.subtitle")}
        headingRef={headingRef}
        stepPrefix={stepPrefix}
      />
      <div className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-site`}>
            {t("onboarding:manufacturing.plant.siteName")}
          </Label>
          <Input
            id={`${id}-site`}
            value={setup.site?.name ?? siteName}
            maxLength={120}
            onChange={(event) => setSiteName(event.target.value)}
            aria-invalid={siteError ? true : undefined}
            aria-describedby={`${id}-site-hint`}
            disabled={saving || Boolean(setup.site)}
            className="text-base sm:text-sm"
          />
          <p
            id={`${id}-site-hint`}
            className={cn(
              "text-xs",
              siteError
                ? "text-destructive-foreground"
                : "text-muted-foreground",
            )}
          >
            {siteError ?? t("onboarding:manufacturing.plant.siteHint")}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-center`}>
            {t("onboarding:manufacturing.plant.workCenter")}
          </Label>
          <Input
            id={`${id}-center`}
            value={workCenter}
            maxLength={120}
            onChange={(event) => setWorkCenter(event.target.value)}
            placeholder={t(
              "onboarding:manufacturing.plant.workCenterPlaceholder",
            )}
            aria-invalid={centerError ? true : undefined}
            aria-describedby={`${id}-center-hint`}
            disabled={saving}
            className="text-base sm:text-sm"
          />
          <p
            id={`${id}-center-hint`}
            className={cn(
              "text-xs",
              centerError
                ? "text-destructive-foreground"
                : "text-muted-foreground",
            )}
          >
            {centerError ?? t("onboarding:manufacturing.plant.workCenterHint")}
          </p>
        </div>
      </div>
      {failed && (
        <ErrorAlert message={t("onboarding:manufacturing.plant.error")} />
      )}
      <StepFooter onBack={onBack}>
        <Button type="button" variant="ghost" onClick={onContinue}>
          {t("auth:onboarding.skip")}
        </Button>
        <Button type="submit" loading={saving}>
          {t("onboarding:manufacturing.saveContinue")}
          <ArrowRight className="size-4" />
        </Button>
      </StepFooter>
    </form>
  );
}

export function StartStep({
  workspaceId,
  setup,
  headingRef,
  stepPrefix,
  announce,
  onSaved,
  onBack,
  onContinue,
}: StepProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const [name, setName] = useState("");
  const [supply, setSupply] = useState<"make" | "buy">("make");
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const loadSample = useLoadSamplePlant(workspaceId);
  const nameError =
    attempted && !name.trim()
      ? t("onboarding:manufacturing.start.itemRequired")
      : null;
  const busy = saving || loadSample.isPending;

  if (setup.item || setup.sample) {
    return (
      <div className="space-y-6">
        <SetupHeading
          title={t("onboarding:manufacturing.start.title")}
          description={t("onboarding:manufacturing.start.subtitle")}
          headingRef={headingRef}
          stepPrefix={stepPrefix}
        />
        <div className="space-y-2">
          {setup.item && (
            <CreatedSummary
              name={setup.item.name}
              label={t("onboarding:manufacturing.start.itemCreated")}
            />
          )}
          {setup.sample && (
            <CreatedSummary
              name={t("onboarding:manufacturing.sample.title")}
              label={t("onboarding:manufacturing.sample.loaded")}
            />
          )}
        </div>
        <StepFooter onBack={onBack}>
          <Button type="button" onClick={onContinue}>
            {t("auth:onboarding.continue")}
            <ArrowRight className="size-4" />
          </Button>
        </StepFooter>
      </div>
    );
  }

  const addItem = async (event: React.FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    const trimmed = name.trim();
    if (!trimmed) return;
    setFailed(false);
    setSaving(true);
    try {
      const item = await createItem(workspaceId, {
        kind: "part",
        name: trimmed,
        supply,
      });
      announce(t("onboarding:manufacturing.start.itemCreated"));
      onSaved({ item: { id: item.id, name: item.name } });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const sample = () => {
    setFailed(false);
    announce(t("onboarding:manufacturing.sample.loading"));
    loadSample.mutate(locale, {
      onSuccess: () => {
        announce(t("onboarding:manufacturing.sample.loaded"));
        onSaved({ sample: true });
      },
    });
  };

  return (
    <div className="space-y-6" inert={busy ? true : undefined}>
      <SetupHeading
        title={t("onboarding:manufacturing.start.title")}
        description={t("onboarding:manufacturing.start.subtitle")}
        headingRef={headingRef}
        stepPrefix={stepPrefix}
      />
      <form
        onSubmit={addItem}
        noValidate
        className="space-y-4 rounded-xl border border-border bg-card p-4"
      >
        <h2 className="font-medium text-foreground text-sm">
          {t("onboarding:manufacturing.start.firstItem")}
        </h2>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-item`}>
            {t("onboarding:manufacturing.start.itemName")}
          </Label>
          <Input
            id={`${id}-item`}
            value={name}
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("onboarding:manufacturing.start.itemPlaceholder")}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? `${id}-item-error` : undefined}
            className="text-base sm:text-sm"
          />
          {nameError && (
            <p
              id={`${id}-item-error`}
              className="text-destructive-foreground text-xs"
            >
              {nameError}
            </p>
          )}
        </div>
        <fieldset className="m-0 min-w-0 space-y-1.5 border-0 p-0">
          <legend className="mb-1.5 font-medium text-foreground text-sm">
            {t("onboarding:manufacturing.start.supply")}
          </legend>
          <div className="flex flex-wrap gap-2">
            {(["make", "buy"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={supply === value}
                onClick={() => setSupply(value)}
                className={cn(
                  "min-h-11 rounded-lg border border-border bg-background px-3 text-sm outline-none transition-colors duration-150 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9",
                  supply === value && "border-primary ring-1 ring-primary",
                )}
              >
                {value === "make"
                  ? t("onboarding:manufacturing.start.supplyMake")
                  : t("onboarding:manufacturing.start.supplyBuy")}
              </button>
            ))}
          </div>
        </fieldset>
        {failed && (
          <ErrorAlert message={t("onboarding:manufacturing.start.itemError")} />
        )}
        <div className="flex justify-end pt-3">
          <Button type="submit" variant="outline" loading={saving}>
            {t("onboarding:manufacturing.start.addItem")}
          </Button>
        </div>
      </form>

      <section
        aria-labelledby={`${id}-sample`}
        className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
          >
            <Factory className="size-4.5" />
          </span>
          <div className="min-w-0 space-y-1">
            <h2
              id={`${id}-sample`}
              className="font-medium text-foreground text-sm"
            >
              {t("onboarding:manufacturing.sample.title")}
            </h2>
            <p className="text-muted-foreground text-sm">
              {t("onboarding:manufacturing.sample.body")}
            </p>
          </div>
        </div>
        {loadSample.isError && (
          <Alert variant="error">
            <CircleAlert aria-hidden />
            <AlertDescription className="text-foreground">
              {t("onboarding:manufacturing.sample.error")}
            </AlertDescription>
          </Alert>
        )}
        <div className="flex justify-end">
          <Button type="button" onClick={sample} loading={loadSample.isPending}>
            {loadSample.isPending
              ? t("onboarding:manufacturing.sample.loading")
              : t("onboarding:manufacturing.sample.load")}
          </Button>
        </div>
      </section>

      <StepFooter onBack={onBack}>
        <Button type="button" variant="ghost" onClick={onContinue}>
          {t("auth:onboarding.skip")}
        </Button>
      </StepFooter>
    </div>
  );
}
