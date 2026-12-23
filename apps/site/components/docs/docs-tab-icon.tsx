import {
  BookOpen,
  Code,
  Factory,
  type LucideIcon,
  Rocket,
  Server,
  Shield,
  SquareKanban,
} from "lucide-react";

// One icon per docs tab (docs.json `navigation.tabs`), so the sections are
// told apart at a glance in the phone menu and the sidebar switcher.
const TAB_ICONS: Record<string, LucideIcon> = {
  "Get started": Rocket,
  "Projects & work": SquareKanban,
  Manufacturing: Factory,
  Administration: Shield,
  "Self-hosting": Server,
  "API Reference": Code,
};

export function DocsTabIcon({
  tab,
  className = "size-4 shrink-0",
}: {
  tab: string;
  className?: string;
}) {
  const Icon = TAB_ICONS[tab] ?? BookOpen;
  return <Icon aria-hidden="true" className={className} />;
}
