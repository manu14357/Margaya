import { CircleCheck, RotateCcw } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  StateNote,
  SupplierField,
  SupplierFrame,
  SupplierHeader,
} from "@/components/purchasing/public-supplier-frame";
import { FormError } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { PublicScar } from "@/fetchers/quality/supplier-scar-public";
import {
  useAnswerScar,
  usePublicScar,
} from "@/hooks/queries/quality/use-public-scar";
import { formatDateMedium, formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { useScarLabels } from "./scar-ui";

/**
 * The page a supplier answers a corrective action request on, from a link:
 * what went wrong, then one text per section asked.
 */
export function PublicScarPage({ token }: { token: string }) {
  const { t } = useTranslation();
  const scar = usePublicScar(token);
  return (
    <SupplierFrame
      title={
        scar.data && `${t("quality:publicScar.eyebrow")} ${scar.data.number}`
      }
      query={{
        isPending: scar.isPending,
        error: scar.error,
        hasData: Boolean(scar.data),
        refetch: () => void scar.refetch(),
      }}
    >
      {scar.data && (
        <ScarDocument token={token} scar={scar.data} reload={scar.refetch} />
      )}
    </SupplierFrame>
  );
}

function ScarDocument({
  token,
  scar,
  reload,
}: {
  token: string;
  scar: PublicScar;
  reload: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const labels = useScarLabels();
  const [changed, setChanged] = useState(false);
  const notice = useRef<HTMLParagraphElement>(null);
  const asksAgain = changed && scar.canAnswer;

  // The send button is at the end of the page; the new text is at the top.
  useEffect(() => {
    if (asksAgain) notice.current?.focus();
  }, [asksAgain]);

  const stale = async () => {
    setChanged(false);
    await reload();
    setChanged(true);
  };

  return (
    <>
      {asksAgain && (
        <p
          ref={notice}
          role="alert"
          tabIndex={-1}
          className="rounded-lg border border-border bg-muted px-4 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("quality:publicScar.changed")}
        </p>
      )}
      <SupplierHeader
        company={scar.company}
        eyebrow={t("quality:publicScar.eyebrow")}
        title={scar.number}
        to={[
          t("quality:publicScar.to", { supplier: scar.supplierName }),
          t("quality:publicScar.about", { number: scar.issueNumber }),
        ].join(" · ")}
      >
        {scar.dueDate && (
          <p className="font-medium text-sm">
            {t("quality:publicScar.due", {
              date: formatDateMedium(
                new Date(`${scar.dueDate}T00:00:00`),
                i18n.language,
              ),
            })}
          </p>
        )}
        {scar.request && (
          <p className="whitespace-pre-wrap break-words pt-2 text-sm">
            {scar.request}
          </p>
        )}
      </SupplierHeader>

      {scar.canAnswer && scar.decisionNote && (
        <StateNote
          icon={<RotateCcw />}
          title={t("quality:publicScar.sentBackTitle")}
        >
          <p className="whitespace-pre-wrap">{scar.decisionNote}</p>
        </StateNote>
      )}
      {!scar.canAnswer && scar.respondedAt && (
        <StateNote
          tone="success"
          icon={<CircleCheck />}
          title={t("quality:publicScar.answeredTitle")}
        >
          <p>
            {t("quality:publicScar.answeredBy", {
              name: scar.responderName ?? "",
              date: formatDateTime(scar.respondedAt, i18n.language),
            })}
          </p>
        </StateNote>
      )}

      {!scar.canAnswer && !scar.respondedAt && (
        <StateNote
          icon={<CircleCheck />}
          title={t("quality:publicScar.closedTitle")}
        />
      )}

      {scar.canAnswer ? (
        <AnswerForm token={token} scar={scar} onStale={() => void stale()} />
      ) : (
        scar.respondedAt && (
          <dl className="space-y-4">
            {scar.sections.map((section) => (
              <div key={section} className="space-y-1">
                <dt className="font-medium text-sm">
                  {labels.section[section]}
                </dt>
                <dd className="whitespace-pre-wrap break-words text-sm">
                  {scar.responses[section] || "–"}
                </dd>
              </div>
            ))}
          </dl>
        )
      )}
    </>
  );
}

function AnswerForm({
  token,
  scar,
  onStale,
}: {
  token: string;
  scar: PublicScar;
  onStale: () => void;
}) {
  const { t } = useTranslation();
  const labels = useScarLabels();
  const id = useId();
  const answer = useAnswerScar(token);
  const [name, setName] = useState(scar.responderName ?? "");
  const [texts, setTexts] = useState<Record<string, string>>(() => ({
    ...scar.responses,
  }));
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = scar.sections.filter((section) => !texts[section]?.trim());
  const hints = {
    containment: t("quality:publicScar.hints.containment"),
    root_cause: t("quality:publicScar.hints.rootCause"),
    corrective_action: t("quality:publicScar.hints.correctiveAction"),
    preventive_action: t("quality:publicScar.hints.preventiveAction"),
    verification: t("quality:publicScar.hints.verification"),
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (answer.isPending) return;
    setTried(true);
    setError(null);
    const first = missing[0] ?? (name.trim() ? null : "name");
    if (first) {
      document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    answer.mutate(
      {
        name: name.trim(),
        revision: scar.revision,
        responses: Object.fromEntries(
          scar.sections.map((section) => [section, texts[section]?.trim()]),
        ),
      },
      {
        onError: (caught) => {
          const status = caught instanceof HttpError ? caught.status : 0;
          if (status === 409 || status === 404) onStale();
          else {
            setError(
              status === 429
                ? t("purchasing:public.tooMany")
                : t("quality:publicScar.failed"),
            );
          }
        },
      },
    );
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-5 rounded-lg border border-border bg-card px-4 py-4"
    >
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="font-semibold text-base">
          {t("quality:publicScar.formTitle")}
        </h2>
        <p className="text-muted-foreground text-sm">
          {t("quality:publicScar.formDescription")}
        </p>
      </div>
      {scar.sections.map((section) => (
        <SupplierField
          key={section}
          id={`${id}-${section}`}
          label={labels.section[section]}
          error={
            tried &&
            missing.includes(section) &&
            t("quality:publicScar.sectionRequired")
          }
        >
          <p
            id={`${id}-${section}-hint`}
            className="text-muted-foreground text-xs"
          >
            {hints[section]}
          </p>
          <Textarea
            id={`${id}-${section}`}
            aria-describedby={`${id}-${section}-hint`}
            rows={4}
            maxLength={8000}
            value={texts[section] ?? ""}
            onChange={(event) =>
              setTexts((current) => ({
                ...current,
                [section]: event.target.value,
              }))
            }
          />
        </SupplierField>
      ))}
      <SupplierField
        id={`${id}-name`}
        label={t("purchasing:public.name")}
        className="sm:max-w-sm"
        error={tried && !name.trim() && t("purchasing:public.nameRequired")}
      >
        <Input
          id={`${id}-name`}
          value={name}
          maxLength={200}
          autoComplete="name"
          onChange={(event) => setName(event.target.value)}
        />
      </SupplierField>
      <FormError>{error}</FormError>
      <div>
        <Button type="submit" loading={answer.isPending}>
          {t("quality:publicScar.send")}
        </Button>
      </div>
    </form>
  );
}
