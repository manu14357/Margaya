import { useTranslation } from "react-i18next";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { collabColorValue } from "@/lib/pages/collab-colors";
import MemberAvatar from "../member-avatar";
import type { PresenceEntry } from "./collab-protocol";

export type PresenceMember = {
  name: string;
  image?: string | null;
};

type PresenceStackProps = {
  presence: PresenceEntry[];
  /** The signed-in user, left out of the stack. */
  currentUserId: string | undefined;
  getMember: (userId: string) => PresenceMember | null;
};

export const MAX_PRESENCE_AVATARS = 5;

/** One person in an avatar stack, with the ring colour of their cursor. */
export type PresencePerson = {
  userId: string;
  name: string;
  image?: string | null;
  /** A CSS colour (a palette token or a safe hex/rgb value). */
  ringColor: string;
};

type PresenceAvatarsProps = {
  people: PresencePerson[];
  /** The list's accessible name, naming everyone. */
  label: string;
};

/** Up to five avatars, then "+N" (pages and boards share it). */
export function PresenceAvatars({ people, label }: PresenceAvatarsProps) {
  const { t } = useTranslation();
  if (people.length === 0) return null;

  const shown = people.slice(0, MAX_PRESENCE_AVATARS);
  const extra = people.length - shown.length;

  return (
    <TooltipProvider>
      <ul aria-label={label} className="-space-x-1 flex items-center pe-1">
        {shown.map((person) => (
          <li key={person.userId} className="inline-flex">
            <Tooltip>
              <TooltipTrigger
                render={<span className="inline-flex rounded-full" />}
              >
                <MemberAvatar
                  name={person.name}
                  image={person.image}
                  className="size-6 ring-2"
                  style={
                    {
                      "--tw-ring-color": person.ringColor,
                    } as React.CSSProperties
                  }
                />
              </TooltipTrigger>
              <TooltipContent>{person.name}</TooltipContent>
            </Tooltip>
          </li>
        ))}
        {extra > 0 && (
          <li className="z-10 inline-flex size-6 items-center justify-center rounded-full bg-muted font-medium text-[10px] text-muted-foreground ring-2 ring-background">
            {t("pages:header.presenceMore", { count: extra })}
          </li>
        )}
      </ul>
    </TooltipProvider>
  );
}

/** Who else has the page open: up to five avatars, then "+N". */
export default function PresenceStack({
  presence,
  currentUserId,
  getMember,
}: PresenceStackProps) {
  const { t } = useTranslation();
  const people = presence.flatMap((entry) => {
    if (entry.userId === currentUserId) return [];
    const member = getMember(entry.userId);
    return member
      ? [
          {
            userId: entry.userId,
            name: member.name,
            image: member.image,
            ringColor: collabColorValue(entry.color),
          },
        ]
      : [];
  });
  return (
    <PresenceAvatars
      people={people}
      label={t("pages:header.presence", {
        names: people.map((person) => person.name).join(", "),
      })}
    />
  );
}
