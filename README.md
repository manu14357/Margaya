<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/logo-light.svg" />
    <img src="apps/web/public/logo-dark.svg" alt="Margaya" width="240" />
  </picture>
</p>

<div align="center">

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![GitHub Workflow Status](https://img.shields.io/github/actions/workflow/status/manu14357/Margaya/ci.yml?branch=main)](https://github.com/manu14357/Margaya/actions)

</div>

<div align="center">
  <h3>
    <a href="#quick-start">Quick start</a>
    <span> | </span>
    <a href="apps/docs/core/index.mdx">Documentation</a>
    <span> | </span>
    <a href="https://github.com/manu14357/Margaya/releases/latest">Downloads</a>
  </h3>
</div>

https://github.com/user-attachments/assets/5d15c041-68a9-4cf4-b82b-dcc7454fe3a2

<p align="center">
  <sub>▶️ A quick tour of the project side of Margaya.</sub>
</p>

## What is Margaya?

Margaya is one fast, self-hosted workspace for projects and manufacturing. Your team plans, tracks and ships work in one place, a plant can run its work orders, stock and shop floor there too, and your data stays on your own server.

It is simple by default. When you make a workspace you pick its type: **Projects**, **Manufacturing** or **Both** ([which one?](apps/docs/core/functional/choose-a-workspace-type.mdx)). Everything extra is a switch: turn on what you need, and the rest stays out of the way.

Open source under the [GNU AGPL-3.0](LICENSE), with a [commercial license](COMMERCIAL.md) for businesses that want to use it without the AGPL's conditions.

## Projects

- **[Tasks](apps/docs/core/functional/plan-and-execute-tasks.mdx)** with priorities, labels, dates, several assignees, subtasks, dependencies, [custom fields](apps/docs/core/functional/custom-fields.mdx), [time tracking](apps/docs/core/functional/time-tracking.mdx), templates and repeats
- **[Views](apps/docs/core/functional/views.mdx)**: list, board, spreadsheet, calendar and Gantt, with filters you can save
- **Planning**, switched on per project: [cycles](apps/docs/core/functional/cycles.mdx), [modules](apps/docs/core/functional/modules.mdx), [estimates](apps/docs/core/functional/estimates.mdx), [intake](apps/docs/core/functional/intake.mdx) for incoming requests, and [forecast and risk](apps/docs/core/functional/forecast-and-risk.mdx)
- **[Pages](apps/docs/core/functional/pages.mdx) and [whiteboards](apps/docs/core/functional/whiteboards.mdx)** that people edit together, live
- **[Automations](apps/docs/core/functional/automations.mdx)**, [approvals](apps/docs/core/functional/approvals.mdx), [inspections](apps/docs/core/functional/inspections.mdx) and [project updates](apps/docs/core/functional/project-updates.mdx)
- **[Inbox](apps/docs/core/functional/inbox.mdx)**, email and push notifications with quiet hours, [calendar feeds](apps/docs/core/functional/calendar-feeds.mdx), and read-only links for [boards](apps/docs/core/functional/publish-a-project-board.mdx), pages and whiteboards
- **Import** from other trackers or a [CSV file](apps/docs/core/functional/import-tasks-from-csv.mdx), and [export](apps/docs/core/functional/export-workspace.mdx) everything again

## Manufacturing

One item list, one stock and one set of work centers, shared by every module. A workspace turns on only the modules it needs, and turning one off deletes nothing. Start with the [overview](apps/docs/core/manufacturing/index.mdx) or [set up a new plant](apps/docs/core/manufacturing/set-up-a-new-plant.mdx).

| Module | What it does |
| --- | --- |
| [Items](apps/docs/core/manufacturing/items.mdx) | Parts, materials and products, [how they are made](apps/docs/core/manufacturing/item-methods.mdx), and [engineering changes](apps/docs/core/manufacturing/engineering-changes.mdx) with review |
| [Production](apps/docs/core/manufacturing/production.mdx) | Work orders, a queue per work center, the [shop floor](apps/docs/core/manufacturing/production-floor.mdx) screen and [work instructions](apps/docs/core/manufacturing/work-instructions.mdx) |
| [Scheduling](apps/docs/core/manufacturing/scheduling.mdx) | Every work order against the real hours of each work center, and when it will be done |
| [Planning](apps/docs/core/manufacturing/planning.mdx) | What to buy, make, move or cancel, week by week |
| [Inventory](apps/docs/core/manufacturing/inventory.mdx) | Stock per site and place, picking, minimums, and [counts with a scanner](apps/docs/core/manufacturing/inventory-counts-and-scanning.mdx) |
| [Lots](apps/docs/core/manufacturing/lots.mdx) | Batches and serial numbers, holds, traces and recalls |
| [Purchasing](apps/docs/core/manufacturing/purchasing.mdx) | Suppliers, [requests for quote](apps/docs/core/manufacturing/supplier-quotes.mdx), purchase orders, receiving and bills |
| [Sales](apps/docs/core/manufacturing/sales.mdx) | [Customers](apps/docs/core/manufacturing/customers.mdx), quotes they accept online, orders, shipments and invoices |
| [Service](apps/docs/core/manufacturing/service.mdx) | Products at customers, warranty, service jobs and returns |
| [Quality](apps/docs/core/manufacturing/quality.mdx) | Problem reports, corrective actions, inspections, risks and gauge calibration |
| [Maintenance](apps/docs/core/manufacturing/maintenance.mdx) | Repairs, preventive plans, tools and live machine states |
| [People](apps/docs/core/manufacturing/people.mdx) | Departments, shifts, skills, absences and [attendance](apps/docs/core/manufacturing/attendance-and-weeks.mdx) |
| [Training](apps/docs/core/manufacturing/training.mdx) | Courses with a quiz that can give a skill |
| [Costing](apps/docs/core/manufacturing/costing.mdx) | Rates, budgets, expenses and the cost of each job |

Also for the plant: [scanning and printed labels](apps/docs/core/manufacturing/labels-and-printers.mdx), [shared tablets with a PIN](apps/docs/core/manufacturing/shared-devices.mdx), [wall screens](apps/docs/core/functional/wallboards.mdx), [work without a connection](apps/docs/core/functional/work-offline.mdx), [electronic signatures](apps/docs/core/manufacturing/electronic-signatures.mdx), and drawings and 3D models [in the browser](apps/docs/core/functional/file-preview.mdx).

## AI, if you want it

AI is off until an admin turns it on. Use your own key for a cloud model, or [a model on your own network](apps/docs/core/functional/ai-setup.mdx#run-a-local-model) so that nothing leaves it.

- **[Ask AI](apps/docs/core/functional/ask-ai.mdx)** answers questions about your tasks, pages, orders and stock, and cites its sources
- **[Build mode](apps/docs/core/functional/build-mode.mdx)** proposes changes as cards. You confirm them, and you can undo each one
- **[Agents](apps/docs/core/functional/ai-agents.mdx)** do work you hand over, with at most your own rights
- **[Writing help](apps/docs/core/functional/ai-writing.mdx)**, [triage and briefs](apps/docs/core/functional/ai-triage-and-briefs.mdx), and reading of documents and drawings
- **[Control](apps/docs/core/functional/ai-governance.mdx)**: allowed providers and models, a monthly budget, a switch per module, and a choice of what may leave your server

See [every AI feature](apps/docs/core/functional/ai-overview.mdx) and [how your data is handled](apps/docs/core/functional/ai-privacy-and-data.mdx).

## For everyone

- **20 languages**, light, dark and high-contrast themes, and [keyboard shortcuts](apps/docs/core/functional/keyboard-shortcuts.mdx)
- **Phones and tablets**: the same app, with touch-sized controls
- **[Desktop app](apps/docs/core/functional/desktop-app.mdx)** for Windows, macOS and Linux: opens your own server, with native notifications, quick add, search, and saved copies to read offline. Download it from the [latest release](https://github.com/manu14357/Margaya/releases/latest)
- **[Roles and permissions](apps/docs/core/functional/who-can-do-what.mdx)**, [restricted projects](apps/docs/core/functional/restricted-projects.mdx), [guests](apps/docs/core/functional/guest-access.mdx) and an [audit log](apps/docs/core/functional/audit-log.mdx)
- **Sign-in** with a password, an email code, a social account, your own [OAuth or OIDC provider](apps/docs/core/social-providers/custom-oauth.mdx), or [SAML with SCIM](apps/docs/core/social-providers/saml-and-scim.mdx), plus two-factor and passkeys
- **For operators**: an [admin area](apps/docs/core/installation/instance-admin.mdx), a [health page](apps/docs/core/installation/health-page.mdx), [metrics](apps/docs/core/installation/monitoring.mdx), and [signed releases](apps/docs/core/installation/verify-a-release.mdx)

## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/tasks/board-view-light.webp" alt="A project board with tasks in columns" /><br />
      <sub><b>Board</b>: tasks in your own columns</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/views/gantt-layout-light.webp" alt="The Gantt view of a project with dependencies between tasks" /><br />
      <sub><b>Gantt</b>: the plan on a time line, with dependencies</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/setup/home-plant-light.webp" alt="Home of a manufacturing workspace with cards for work orders, machines, stock and quality reports" /><br />
      <sub><b>Plant today</b>: what needs you on the shop floor, in stock and in shipping</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/production/dashboard-light.webp" alt="The production dashboard with late orders, finished orders and scrap" /><br />
      <sub><b>Production</b>: late orders, output and scrap</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/scheduling/timeline-light.webp" alt="The schedule with operations per work center and two machines that are down" /><br />
      <sub><b>Scheduling</b>: every operation against the hours of each work center</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/inventory/stock-light.webp" alt="The stock list with items, quantities and minimums" /><br />
      <sub><b>Inventory</b>: what is in stock and what runs low</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/whiteboards/editor-light.webp" alt="A whiteboard with sticky notes, live task cards and a collaborator's cursor" /><br />
      <sub><b>Whiteboards</b>: sticky notes, live task cards and live cursors</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/desktop/server-window-light.webp" alt="The desktop app showing a project board in its own window" /><br />
      <sub><b>Desktop app</b>: your own server in its own window</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/ai/ask-answer-light.webp" alt="Ask AI answering a question with links to its sources" /><br />
      <sub><b>Ask AI</b>: answers that cite your tasks and pages</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/site/public/images/docs/ai/agent-desk-light.webp" alt="The list of AI agent runs" /><br />
      <sub><b>AI agents</b>: hand over work, then review and undo</sub>
    </td>
  </tr>
</table>

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose. This starts one Margaya container and PostgreSQL.

1. Get the two files, [compose.yml](compose.yml) and [.env.sample](.env.sample), in an empty folder:

   ```bash
   curl -fsSLo compose.yml https://raw.githubusercontent.com/manu14357/Margaya/main/compose.yml
   curl -fsSLo .env https://raw.githubusercontent.com/manu14357/Margaya/main/.env.sample
   ```

2. Open `.env` and fill in two values. Make each one with `openssl rand -hex 32`:

   ```env
   POSTGRES_PASSWORD=
   AUTH_SECRET=
   ```

3. Start it:

   ```bash
   docker compose up -d
   ```

4. Open [http://localhost:5173](http://localhost:5173) and sign up. The first account becomes the [instance admin](apps/docs/core/installation/instance-admin.mdx).

On a server with its own address, set `MARGAYA_CLIENT_URL` in `.env` to that address and put a [reverse proxy with HTTPS](apps/docs/core/reverse-proxy/nginx.mdx) in front of port 5173.

**To update**, make a [backup](apps/docs/core/installation/backup-and-restore.mdx), then run `docker compose pull` and `docker compose up -d`. If your own compose file has no `uploads_data` volume, [move your uploads first](apps/docs/core/installation/migration.mdx#move-uploads-onto-a-volume): they are inside the container, and a new container deletes them.

### Try it with demo data

One command fills a test server with a made-up company: projects with a past, orders, stock and records in every module. It needs Node.js 24 and pnpm, and a copy of this repository of the same version as the server:

```bash
git clone https://github.com/manu14357/Margaya.git
cd Margaya
pnpm install
pnpm db:seed --api http://localhost:5173
```

At the end it lists the accounts to sign in with. Everybody can read their password, so use it only on your own computer. More in the [demo data guide](apps/docs/core/installation/demo-data.mdx).

### Other ways to run it

- **Kubernetes:** the [Helm chart](charts/margaya/README.md)
- **API and web apart:** the images `ghcr.io/manu14357/api` and `ghcr.io/manu14357/web`
- **Optional parts:** Redis for more than one API instance, [S3 storage](apps/docs/core/installation/object-storage-and-image-uploads.mdx) for uploads, and pgvector for [search by meaning](apps/docs/core/functional/ai-setup.mdx#enable-semantic-search)

Every setting is in [environment variables](apps/docs/core/installation/environment-variables.mdx).

## API, MCP and integrations

- **REST API** for everything the app does, with [API keys](apps/docs/api-reference/authentication.mdx) you can limit to chosen areas and projects, and an [OpenAPI file](apps/docs/openapi.json)
- **MCP**: every server has an endpoint at `/api/mcp`, so AI tools can read and change your work with your rights. See the [MCP guide](apps/docs/core/integrations/mcp.mdx). A [stdio server](packages/mcp/README.md) is in this repository too
- **[A2A](apps/docs/core/integrations/a2a.mdx)** lets other AI agents work with Margaya
- **[Signed webhooks](apps/docs/core/functional/webhooks.mdx)** send workspace events to your own services
- **[Integrations](apps/docs/core/integrations)** for code hosting and team chat, and [extensions](apps/docs/core/functional/extensions.mdx) with a [starter project](apps/extension-starter)

## Development

You need Node.js 24 or newer, pnpm 10.32.1 and PostgreSQL 16.

```bash
git clone https://github.com/manu14357/Margaya.git
cd Margaya
pnpm install

# Create .env in this folder, as ENVIRONMENT_SETUP.md shows

pnpm dev
```

The web app opens on [http://localhost:5173](http://localhost:5173) and the API on port 1337. The [environment setup guide](ENVIRONMENT_SETUP.md) has a ready `.env` and fixes for common problems.

## Contributing

Bug reports, ideas, translations, docs fixes and code are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). For help, see [SUPPORT.md](SUPPORT.md). Report security problems as [SECURITY.md](SECURITY.md) says, never in a public issue.

## License

Margaya is dual-licensed.

- **Open source:** [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). Free to use, change and self-host. If you change Margaya and let people use it over a network, you must share your changes under the AGPL.
- **Commercial:** to use Margaya without the AGPL's conditions (keep changes private, build it into a closed product, host it for customers without publishing source), you need a commercial license. See the [Licensing guide](apps/docs/platform/licensing.mdx), [COMMERCIAL.md](COMMERCIAL.md), or email [manoharchoppa6@gmail.com](mailto:manoharchoppa6@gmail.com).

The "Margaya" name and logo are covered by [TRADEMARKS.md](TRADEMARKS.md). Contributions are accepted under the [CLA](CLA.md). The `@margaya/mcp` package stays under the MIT License, and versions released before 2026-11-03 keep the MIT License they were published under.
