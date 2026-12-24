import { CheckCircle2, Link2Off, Lock, MapPin } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { GoHomeButton } from "@/components/ui/error-display";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { PublicIntakeForm } from "@/fetchers/intake-sources/intake-sources";
import { useSubmitPublicIntakeForm } from "@/hooks/mutations/intake-sources/use-intake-source-mutations";
import { usePublicIntakeForm } from "@/hooks/queries/intake-sources/use-intake-sources";
import {
  datetimeFromLocalInput,
  datetimeToLocalInput,
  parseMultiValue,
  safeLinkHref,
  toggleMultiValue,
} from "@/lib/custom-field/values";
import { HttpError } from "@/lib/http-error";
import {
  missingRequestFields,
  prefilledCustomValues,
} from "@/lib/request-form";
import { FormFilesField } from "./form-files-field";
import { Shell } from "./public-form-shell";
import { StatusLinkCard } from "./status-link-card";

/** The public request form (#8): no sign-in, no workspace data. */
export default function RequestFormPage({
  token,
  preset,
}: {
  token: string;
  /** A prefilled link's id, from a QR label. */
  preset?: string;
}) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = usePublicIntakeForm(token, preset);

  if (isLoading) {
    return (
      <Shell>
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      </Shell>
    );
  }

  if (isError || !data) {
    return (
      <Shell>
        <PageTitle title={t("intake:publicForm.notFoundTitle")} />
        <div className="flex flex-col items-center gap-4 pt-16 text-center">
          <div className="flex size-14 items-center justify-center rounded-[28%] bg-destructive/12">
            <Link2Off
              className="size-6 text-destructive-foreground"
              aria-hidden="true"
            />
          </div>
          <h1 className="font-heading font-semibold text-2xl">
            {t("intake:publicForm.notFoundTitle")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t("intake:publicForm.notFoundBody")}
          </p>
          <GoHomeButton />
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <RequestForm token={token} presetId={preset} form={data} />
    </Shell>
  );
}

type Values = {
  title: string;
  description: string;
  email: string;
  name: string;
  custom: Record<string, string>;
  website: string;
  wantsUpdates: boolean;
  updatesEmail: string;
};

type Sent = {
  message: string;
  statusPath: string | null;
  filesMissing: boolean;
};

function blankValues(form: PublicIntakeForm): Values {
  return {
    title: "",
    description: "",
    email: "",
    name: "",
    custom: prefilledCustomValues(form.preset),
    website: "",
    wantsUpdates: false,
    updatesEmail: "",
  };
}

function RequestForm({
  token,
  presetId,
  form,
}: {
  token: string;
  presetId?: string;
  form: PublicIntakeForm;
}) {
  const { t, i18n } = useTranslation();
  const submit = useSubmitPublicIntakeForm(token);
  const shownAt = useRef(Date.now());
  const ids = {
    title: useId(),
    description: useId(),
    email: useId(),
    name: useId(),
    website: useId(),
    error: useId(),
    updates: useId(),
    updatesEmail: useId(),
  };
  const [values, setValues] = useState<Values>(() => blankValues(form));
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  // Fields are marked from the first try on, and unmarked as they are filled.
  const [tried, setTried] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const heading = form.title ?? t("intake:publicForm.defaultTitle");
  const locked = new Set(form.preset?.lockedFieldIds ?? []);

  const setCustom = (id: string, value: string) =>
    setValues((current) => ({
      ...current,
      custom: { ...current.custom, [id]: value },
    }));

  const missing = missingRequestFields(form, {
    ...values,
    fileCount: files.length,
  });
  const invalid = (field: string) =>
    (tried && missing.includes(field)) || undefined;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (missing.length > 0) {
      setTried(true);
      // After the marks are drawn: the first one may be far above the button.
      requestAnimationFrame(() =>
        formRef.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.focus(),
      );
      setError(
        missing.includes("photos")
          ? t("intake:publicForm.photoMissing")
          : missing.includes("updatesEmail")
            ? t("intake:publicForm.updatesEmailMissing")
            : t("intake:publicForm.missing"),
      );
      return;
    }
    setError(null);
    try {
      const result = await submit.mutateAsync({
        submission: {
          title: values.title,
          description: values.description || undefined,
          email: values.email || undefined,
          name: values.name || undefined,
          customFields: values.custom,
          website: values.website || undefined,
          elapsedMs: Date.now() - shownAt.current,
          preset: form.preset ? presetId : undefined,
          wantsUpdates: values.wantsUpdates || undefined,
          updatesEmail:
            values.wantsUpdates && form.fields.email === "off"
              ? values.updatesEmail
              : undefined,
          locale: i18n.language,
        },
        files,
      });
      setSent({
        message: result.confirmationMessage ?? t("intake:publicForm.sentBody"),
        statusPath: result.statusPath,
        filesMissing: result.filesSaved < files.length,
      });
    } catch (caught) {
      if (caught instanceof HttpError && caught.status === 429) {
        setError(t("intake:publicForm.tooMany"));
      } else if (
        caught instanceof HttpError &&
        (caught.status === 400 || caught.status === 413)
      ) {
        setError(caught.message || t("intake:publicForm.failed"));
      } else {
        setError(t("intake:publicForm.failed"));
      }
    }
  };

  if (sent !== null) {
    return (
      <div className="flex flex-col items-center gap-4 pt-16 text-center">
        <PageTitle title={heading} />
        <CheckCircle2
          className="size-10 text-[var(--status-done)]"
          aria-hidden="true"
        />
        <h1 className="font-heading font-semibold text-2xl">
          {t("intake:publicForm.sentTitle")}
        </h1>
        <p
          className="whitespace-pre-line text-muted-foreground text-sm"
          role="status"
        >
          {sent.message}
        </p>
        {sent.filesMissing && (
          <p className="text-sm" role="alert">
            {t("intake:publicForm.filesPartial")}
          </p>
        )}
        {sent.statusPath && <StatusLinkCard path={sent.statusPath} />}
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setValues(blankValues(form));
            setFiles([]);
            shownAt.current = Date.now();
            setSent(null);
            setTried(false);
          }}
        >
          {t("intake:publicForm.another")}
        </Button>
      </div>
    );
  }

  const required = (mode: string) => mode === "required";

  return (
    <form ref={formRef} className="space-y-5" onSubmit={onSubmit} noValidate>
      <PageTitle title={heading} />
      <div className="space-y-1.5">
        <h1 className="font-heading font-semibold text-2xl">{heading}</h1>
        {form.preset && (
          <p className="flex items-center gap-1.5 font-medium text-sm">
            <MapPin className="size-4 shrink-0" aria-hidden="true" />
            {t("intake:publicForm.presetFor", { name: form.preset.name })}
          </p>
        )}
        {form.intro && (
          <p className="whitespace-pre-line text-muted-foreground text-sm">
            {form.intro}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={ids.title}>
          {t("intake:publicForm.titleLabel")}
          <span aria-hidden="true"> *</span>
        </Label>
        <Input
          id={ids.title}
          required
          aria-invalid={invalid("title")}
          maxLength={255}
          value={values.title}
          onChange={(event) =>
            setValues((v) => ({ ...v, title: event.target.value }))
          }
        />
      </div>

      {form.fields.description !== "off" && (
        <div className="space-y-1.5">
          <Label htmlFor={ids.description}>
            {t("intake:publicForm.descriptionLabel")}
            {required(form.fields.description) && (
              <span aria-hidden="true"> *</span>
            )}
          </Label>
          <Textarea
            id={ids.description}
            aria-invalid={invalid("description")}
            rows={6}
            maxLength={10_000}
            required={required(form.fields.description)}
            value={values.description}
            onChange={(event) =>
              setValues((v) => ({ ...v, description: event.target.value }))
            }
          />
        </div>
      )}

      {form.customFields.map((field) => (
        <CustomFieldInput
          key={field.id}
          field={field}
          value={values.custom[field.id] ?? ""}
          locked={locked.has(field.id)}
          invalid={invalid(field.id)}
          onChange={(value) => setCustom(field.id, value)}
        />
      ))}

      {form.photos.mode !== "off" && (
        <FormFilesField
          files={files}
          onChange={setFiles}
          required={form.photos.mode === "required"}
          maxFiles={form.photos.maxFiles}
          maxBytes={form.photos.maxFileBytes}
        />
      )}

      {form.fields.name !== "off" && (
        <div className="space-y-1.5">
          <Label htmlFor={ids.name}>
            {t("intake:publicForm.nameLabel")}
            {required(form.fields.name) && <span aria-hidden="true"> *</span>}
          </Label>
          <Input
            id={ids.name}
            aria-invalid={invalid("name")}
            autoComplete="name"
            maxLength={200}
            required={required(form.fields.name)}
            value={values.name}
            onChange={(event) =>
              setValues((v) => ({ ...v, name: event.target.value }))
            }
          />
        </div>
      )}

      {form.fields.email !== "off" && (
        <div className="space-y-1.5">
          <Label htmlFor={ids.email}>
            {t("intake:publicForm.emailLabel")}
            {required(form.fields.email) && <span aria-hidden="true"> *</span>}
          </Label>
          <Input
            id={ids.email}
            aria-invalid={invalid("email")}
            type="email"
            autoComplete="email"
            maxLength={320}
            required={required(form.fields.email)}
            value={values.email}
            onChange={(event) =>
              setValues((v) => ({ ...v, email: event.target.value }))
            }
          />
          <p className="text-muted-foreground text-xs">
            {t("intake:publicForm.emailHint")}
          </p>
        </div>
      )}

      {form.reporterUpdates && (
        <div className="space-y-2">
          <div className="flex items-start gap-2">
            <Checkbox
              id={ids.updates}
              className="mt-0.5"
              checked={values.wantsUpdates}
              aria-describedby={`${ids.updates}-hint`}
              onCheckedChange={(checked) =>
                setValues((v) => ({ ...v, wantsUpdates: checked === true }))
              }
            />
            <div className="space-y-0.5">
              <Label htmlFor={ids.updates}>
                {t("intake:publicForm.updatesLabel")}
              </Label>
              <p
                id={`${ids.updates}-hint`}
                className="text-muted-foreground text-xs"
              >
                {t("intake:publicForm.updatesHint")}
              </p>
            </div>
          </div>
          {values.wantsUpdates && form.fields.email === "off" && (
            <div className="space-y-1.5 pl-6">
              <Label htmlFor={ids.updatesEmail}>
                {t("intake:publicForm.updatesEmailLabel")}
                <span aria-hidden="true"> *</span>
              </Label>
              <Input
                id={ids.updatesEmail}
                aria-invalid={invalid("updatesEmail")}
                type="email"
                autoComplete="email"
                maxLength={320}
                required
                value={values.updatesEmail}
                onChange={(event) =>
                  setValues((v) => ({ ...v, updatesEmail: event.target.value }))
                }
              />
            </div>
          )}
        </div>
      )}

      {/* A spam trap: hidden from people and assistive tech, bots fill it. */}
      <div
        aria-hidden="true"
        className="absolute -left-[9999px] h-px w-px overflow-hidden"
      >
        <label htmlFor={ids.website}>Website</label>
        <input
          id={ids.website}
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={values.website}
          onChange={(event) =>
            setValues((v) => ({ ...v, website: event.target.value }))
          }
        />
      </div>

      {error && (
        <p id={ids.error} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}

      <div className="flex items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs">
          {t("intake:publicForm.requiredNote")}
        </p>
        <Button type="submit" loading={submit.isPending}>
          {t("intake:publicForm.submit")}
        </Button>
      </div>
    </form>
  );
}

function CustomFieldInput({
  field,
  value,
  locked,
  invalid,
  onChange,
}: {
  field: PublicIntakeForm["customFields"][number];
  value: string;
  /** Required and still empty after a try to send. */
  invalid?: boolean;
  /** Set by a prefilled link: shown, not editable. */
  locked: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const label = (
    <Label htmlFor={id}>
      {field.name}
      {field.required && <span aria-hidden="true"> *</span>}
    </Label>
  );

  if (locked) {
    return (
      <div className="space-y-1.5">
        {label}
        <div className="flex items-center gap-2">
          <Input
            id={id}
            readOnly
            aria-readonly="true"
            aria-describedby={`${id}-locked`}
            value={value}
            className="bg-muted"
          />
          <Lock
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
        <p id={`${id}-locked`} className="text-muted-foreground text-xs">
          {t("intake:publicForm.lockedHint")}
        </p>
      </div>
    );
  }

  if (field.type === "boolean") {
    return (
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          checked={value === "true"}
          onCheckedChange={(checked) => onChange(checked ? "true" : "")}
        />
        {label}
      </div>
    );
  }

  const type: string = field.type;

  if (type === "multi_select") {
    const options = field.options ?? [];
    const chosen = parseMultiValue(value);
    return (
      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 font-medium text-sm">
          {field.name}
          {field.required && <span aria-hidden="true"> *</span>}
        </legend>
        {options.map((option) => {
          const optionId = `${id}-${options.indexOf(option)}`;
          return (
            <div key={option} className="flex items-center gap-2">
              <Checkbox
                id={optionId}
                checked={chosen.includes(option)}
                onCheckedChange={() =>
                  onChange(toggleMultiValue(value, option, options))
                }
              />
              <Label htmlFor={optionId} className="font-normal">
                {option}
              </Label>
            </div>
          );
        })}
      </fieldset>
    );
  }

  if (type === "datetime") {
    return (
      <div className="space-y-1.5">
        {label}
        <Input
          id={id}
          aria-invalid={invalid}
          type="datetime-local"
          required={field.required}
          value={datetimeToLocalInput(value)}
          onChange={(event) =>
            onChange(datetimeFromLocalInput(event.target.value))
          }
        />
      </div>
    );
  }

  if (type === "url") {
    const badLink = Boolean(value.trim()) && !safeLinkHref(value);
    return (
      <div className="space-y-1.5">
        {label}
        <Input
          id={id}
          type="url"
          inputMode="url"
          maxLength={2048}
          required={field.required}
          placeholder="https://"
          aria-invalid={badLink || invalid}
          aria-describedby={badLink ? `${id}-hint` : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        {badLink && (
          <p id={`${id}-hint`} className="text-destructive text-xs">
            {t("intake:publicForm.invalidLink")}
          </p>
        )}
      </div>
    );
  }

  if (field.type === "dropdown") {
    return (
      <div className="space-y-1.5">
        {label}
        <Select
          value={value || null}
          onValueChange={(next) => onChange(String(next ?? ""))}
        >
          <SelectTrigger id={id} aria-invalid={invalid} className="w-full">
            <SelectValue>{value || t("intake:publicForm.choose")}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {label}
      <Input
        id={id}
        aria-invalid={invalid}
        type={
          field.type === "number"
            ? "number"
            : field.type === "date"
              ? "date"
              : "text"
        }
        maxLength={field.type === "text" ? 1_000 : undefined}
        required={field.required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
