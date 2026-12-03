import { GITHUB_URL, type LegalDocument } from "./types";

// English only, like the other long-form site pages. A promise to the people
// who run Margaya: keep every item true to the code, and only ever add to the
// list. Removing an item breaks the promise the page makes.
const docs = (path: string) => `/docs/core/${path}`;

export const freeForever: LegalDocument = {
  path: "/free-forever",
  metaTitle: "Free forever",
  metaDescription:
    "Every Margaya feature, including single sign-on, SCIM, two-factor authentication, the audit log, export, AI and MCP, is free when you host it yourself, and stays free.",
  eyebrow: "Our promise",
  title: "Free forever",
  intro:
    "Margaya is one product. Everything it can do is in the free, open-source edition you host yourself. This page lists what that includes, and promises it stays that way.",
  updated: "2026-12-03",
  summaryTitle: "The short version",
  summary: [
    "Self-hosted Margaya has no paid edition, no licence keys and no limits on users, workspaces or projects.",
    "Single sign-on, SCIM, two-factor authentication, roles, the audit log, export, AI, the API and MCP are all included.",
    "Nothing on this page will ever move behind a paid plan. Items are only added, never removed.",
    "You pay only for what you choose to use around it, such as your servers or an AI provider.",
  ],
  notice:
    "This page is a promise about price: it isn't legal advice, and the licence still sets your rights. A feature may be redesigned or replaced over time; when that happens, what replaces it is free too.",
  sections: [
    {
      id: "included",
      title: "What every install includes",
      blocks: [
        {
          type: "p",
          text: "Every Margaya server, whoever runs it, includes all of the following at no cost.",
        },
        {
          type: "list",
          items: [
            `**Single sign-on:** sign-in with Google, GitHub, Discord or [any OpenID Connect provider](${docs("social-providers/custom-oauth")}), and [SAML](${docs("social-providers/saml-and-scim")}). Also email and password, email codes and sign-in links.`,
            `**SCIM provisioning:** your identity provider [adds, updates and removes people](${docs("social-providers/saml-and-scim")}) for you.`,
            `**Two-factor authentication:** [authenticator app codes and recovery codes](${docs("functional/account-security")}), and an instance setting that requires them.`,
            `**Roles and access:** built-in and custom workspace roles, private projects and [guest access](${docs("functional/guest-access")}).`,
            `**Audit log:** a [record of who changed what](${docs("functional/audit-log")}) across your instance.`,
            `**Your data out, and in:** [export tasks](${docs("functional/export-tasks")}) or [a whole workspace](${docs("functional/export-workspace")}), and [import from CSV](${docs("functional/import-tasks-from-csv")}) and other tools.`,
            `**AI:** [Ask AI, writing help, triage, briefs and AI agents](${docs("functional/ai-overview")}), with the provider of your choice or a model on your own hardware. AI is off until an admin turns it on.`,
            `**API and integrations:** the full [REST API](/docs/api-reference/introduction) with API keys, [webhooks](${docs("functional/webhooks")}), [automations](${docs("functional/automations")}) and integrations with code hosting and chat tools.`,
            `**MCP:** connect AI assistants to your workspace through the [MCP server](${docs("integrations/mcp")}).`,
            `**Planning:** boards, list and calendar [views](${docs("functional/views")}), [cycles](${docs("functional/cycles")}), [modules](${docs("functional/modules")}), [estimates](${docs("functional/estimates")}), [time tracking](${docs("functional/time-tracking")}), [intake](${docs("functional/intake")}) and [analytics](${docs("functional/analytics")}).`,
            `**Pages and whiteboards:** [documents](${docs("functional/pages")}) and [whiteboards](${docs("functional/whiteboards")}) that people edit together live.`,
            `**Desktop apps:** [Margaya Desktop](${docs("functional/desktop-app")}) for Windows, macOS and Linux.`,
            "**No limits:** as many users, workspaces, projects and tasks as your server can hold.",
          ],
        },
      ],
    },
    {
      id: "promise",
      title: "The promise",
      blocks: [
        {
          type: "list",
          items: [
            "**Nothing on this page will move behind a paid plan,** a licence key, a paid add-on or a limit on users in self-hosted Margaya.",
            "**The list only grows.** New features can be added to it. Items are never taken off.",
            "**There is one edition.** We won't split Margaya into a free edition and a paid one with more features.",
            "**Changes stay free.** If a feature on this list is redesigned or replaced, its replacement is free too.",
          ],
        },
        {
          type: "p",
          text: `The licence backs this up. Margaya is open source under the [AGPL-3.0](${GITHUB_URL}/blob/main/LICENSE), and a licence that has been granted can't be taken back from code you already have: every released version stays yours to run, change and share under its terms.`,
        },
      ],
    },
    {
      id: "not-covered",
      title: "What isn't covered",
      blocks: [
        {
          type: "p",
          text: "The promise is about Margaya's own features. Some things around it can cost money, and they're your choice:",
        },
        {
          type: "list",
          items: [
            "**Your own infrastructure:** the servers, storage and email service you run Margaya with.",
            "**Services you connect:** an AI provider's usage charges, or any other paid service you link to Margaya.",
            `**A commercial licence:** for organisations that want to use Margaya without the AGPL's conditions, for example inside a closed-source product. It covers the same software with every feature; only the terms differ. See the [licensing guide](/docs/platform/licensing).`,
            "**Paid support:** optional help with agreed response times. Support is a service, not a feature, and nothing in Margaya needs it.",
          ],
        },
        {
          type: "p",
          text: "There is no hosted Margaya service today. If one is offered later, it may charge for running Margaya for you, but self-hosted Margaya keeps every feature on this page, free.",
        },
      ],
    },
    {
      id: "changes",
      title: "Changes to this page",
      blocks: [
        {
          type: "p",
          text: `This page is kept in the [Margaya repository](${GITHUB_URL}/blob/main/apps/site/lib/legal/free-forever.ts), so every change to it is public. Changes only add to the list or make it clearer. The date at the top shows the last change.`,
        },
      ],
    },
  ],
};
