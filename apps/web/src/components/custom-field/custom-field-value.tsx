import { ExternalLink } from "lucide-react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import useProjectAudience from "@/hooks/queries/project/use-project-audience";
import { safeLinkHref } from "@/lib/custom-field/values";
import {
  customFieldValueLabel,
  type PersonName,
} from "@/lib/task-query/custom-field-value";
import { cn } from "@/lib/utils";

/** Names of the people who can see a project, for person values. */
export function usePersonName(
  projectId: string | null | undefined,
): PersonName {
  const { data: people } = useProjectAudience(projectId);
  return useCallback(
    (id: string) => people?.find((person) => person.id === id)?.name,
    [people],
  );
}

type SafeLinkProps = {
  value: string;
  className?: string;
  /** Text shown instead of the address. */
  children?: React.ReactNode;
};

/**
 * A link value: an anchor only for http and https addresses, opened in a new
 * tab without handing it this page; anything else stays plain text.
 */
export function SafeLink({ value, className, children }: SafeLinkProps) {
  const href = safeLinkHref(value);
  if (!href) {
    return <span className={cn("truncate", className)}>{value}</span>;
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex min-w-0 items-center gap-1 truncate text-primary underline-offset-2 hover:underline focus-visible:underline",
        className,
      )}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children ?? <span className="truncate">{value}</span>}
      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
    </a>
  );
}

type CustomFieldValueProps = {
  type: string | undefined;
  value: string;
  /** The task's project: person values read names from its people. */
  projectId?: string | null;
  className?: string;
};

/** A stored value as read-only text: links clickable, people by name. */
export default function CustomFieldValue({
  type,
  value,
  projectId,
  className,
}: CustomFieldValueProps) {
  const { t } = useTranslation();
  const personName = usePersonName(type === "person" ? projectId : null);
  if (!value) return null;
  if (type === "url") {
    return <SafeLink value={value} className={className} />;
  }
  return (
    <span className={cn("truncate", className)}>
      {customFieldValueLabel(type, value, t, personName)}
    </span>
  );
}
