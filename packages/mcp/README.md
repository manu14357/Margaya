# Margaya MCP server

[`@margaya/mcp`](https://www.npmjs.com/package/@margaya/mcp) is the official MCP (Model Context Protocol) server for [Margaya](https://github.com/manu14357/Margaya), the open source workspace for projects and manufacturing. It is maintained in the [manu14357/Margaya](https://github.com/manu14357/Margaya) monorepo and published to npm by the Margaya team.

It runs over stdio, signs in with Margaya's device flow, and then calls the Margaya API with a bearer token. The package lives in `packages/mcp` in this monorepo and exposes the `margaya-mcp` CLI.

> **Tip:** Every Margaya instance also ships a built-in HTTP MCP endpoint at `/api/mcp`. If your MCP client supports Streamable HTTP transport (e.g. Claude Code), you can connect directly without this package. See the [MCP guide](https://github.com/manu14357/Margaya/blob/main/apps/docs/core/integrations/mcp.mdx) for details.

## Prerequisites

- Node.js 24+
- A running Margaya API (for example `http://localhost:1337`) and web app (for device approval UI).

Margaya allows `margaya-cli` and `margaya-mcp` by default, so you usually do not need extra server configuration.

If you want to run this server with a different client ID, allow it on the Margaya server:

```bash
DEVICE_AUTH_CLIENT_IDS=margaya-cli,margaya-mcp,your-client-id
```

## Environment

The server reads its settings from environment variables and from nowhere else: not from command-line arguments, and not from a config file. Your MCP client sets them in the `env` block of the server entry.

| Variable | Description |
|----------|-------------|
| `MARGAYA_API_URL` | Address of your Margaya API (default `http://localhost:1337`). Must start with `https://` or `http://`. Do not include `/api`, a user name or a password. |
| `MARGAYA_API_KEY` | **Optional.** A Margaya API key (create one under Settings → Account → Developer). When set, the server signs in with it and skips the browser sign-in. Use this for headless and Docker setups. |
| `MARGAYA_MCP_CLIENT_ID` | Device-flow client id (default `margaya-mcp`). Must match `DEVICE_AUTH_CLIENT_IDS` on the server. |
| `MARGAYA_MCP_ALLOW_INSECURE_HTTP` | Set to `true` to silence the warning about plain `http://` to another machine. Only for a private network you trust. |
| `XDG_CONFIG_HOME` | Where the browser sign-in is saved (default `~/.config`). Not used with `MARGAYA_API_KEY`. |

When a setting is missing or wrong, the server says so on `stderr` (your MCP client's server log) and names the variable:

- No `MARGAYA_API_URL`: it says it is using `http://localhost:1337`.
- No `MARGAYA_API_KEY`: it says the first tool call will ask you to sign in in the browser.
- An address that is not `http` or `https`, or one with a user name or password in it: it refuses to start.
- Plain `http://` to another machine: it starts and warns that the key travels unencrypted.

## Security notes

- **The key stays in the environment.** It is never printed, logged or written to disk. `stdout` carries only the MCP protocol; everything meant for a person goes to `stderr`, and no message repeats a key or a token.
- **The key goes to one address.** Every request goes to `MARGAYA_API_URL`. Redirects are not followed, so the key cannot be carried to another server. If the server redirects (for example from `http` to `https`), the tool call fails and names where the server pointed: set `MARGAYA_API_URL` to that address.
- **Use https.** With plain `http://` anyone on the network path can read the key. `http://localhost` is fine. For a private network you trust, set `MARGAYA_MCP_ALLOW_INSECURE_HTTP=true` to silence the warning.
- **No open ports.** The server talks to its MCP client over stdin and stdout only. It does not listen on the network.
- **The tool list is fixed per version.** Tool names, descriptions and input schemas are part of the package, never built from what a server sends. They change only with a new package version, so you can pin a version and know what your client was shown.
- **Bounded requests.** A request times out after 10 seconds, and an answer larger than 8 MB is refused with a hint to narrow the request.
- **Least privilege.** The server can do what the key or signed-in person can do and nothing more. For an assistant that should only read, create a read-only API key; you can also limit a key to chosen projects.
- **The browser sign-in is saved** at `~/.config/margaya-mcp/credentials.json` (mode `0600`), tied to the server address it was made for, and is sent only to that address. Delete the file to sign out. With `MARGAYA_API_KEY` nothing is saved.
- **Releases are signed by the build.** The package is published from this repository's GitHub workflow with npm provenance. Check it with `npm audit signatures`, or look for the provenance badge on the npm page.

## Install

> If npm answers `404 Not Found`, this package has no release there yet. Use the built-in endpoint at `/api/mcp`, or [build it from source](#develop-from-source) and run `node packages/mcp/dist/index.js`.

**Recommended (no global install):** run the interactive installer with npx:

```bash
npx @margaya/mcp
```

npm downloads the package, then an **interactive menu** (arrow keys + Enter) asks **where** to register the server (Cursor user-wide, Cursor project, Claude Desktop, or a custom JSON path). It then merges a `mcpServers` entry that points at this package's `dist/index.js` with your current Node binary.

In a normal terminal, `npx @margaya/mcp` and `margaya-mcp` with no subcommand both start the installer. When the process is **not** attached to a TTY (for example when Cursor launches the MCP server with a pipe), the same entry runs the stdio MCP server instead.

To run the server manually from a shell (for example to debug stdio), use:

```bash
npx @margaya/mcp serve
```

If you prefer a global install:

```bash
npm install -g @margaya/mcp
margaya-mcp
```

(`margaya-mcp install` is the same installer with an explicit subcommand.)

Non-interactive example (Cursor user config, skip overwrite prompts):

```bash
margaya-mcp install --target cursor-user -y
```

Point at a self-hosted API when generating the config:

```bash
margaya-mcp install --target cursor-user -y --api-url https://margaya.example.com
```

See all options:

```bash
margaya-mcp install --help
```

If you are currently inside the local `packages/mcp` package directory, npm may resolve the local workspace package instead of the published one and fail to expose the bin. In that case, either run `npx` from outside `packages/mcp`, or use a local build:

```bash
node dist/index.js
```

The published package includes `dist/`. `prepublishOnly` runs the build before publish.

## Develop from source

From the repo root:

```bash
pnpm install
pnpm --filter @margaya/mcp run build
pnpm --filter @margaya/mcp run start
pnpm --filter @margaya/mcp run test
```

Or run it from the package directory:

```bash
pnpm -C packages/mcp run build
```

The CLI entry points to `./dist/index.js`. Use `npx @margaya/mcp` or `margaya-mcp` after a global install so your IDE config points at the resolved path.

## Authentication

On the first tool call that needs Margaya, the server:

1. Requests a device code from `POST /api/auth/device/code`
2. Prints the verification URL and user code to `stderr`
3. Tries to open the browser
4. Polls `POST /api/auth/device/token` until approved
5. Stores the access token at `~/.config/margaya-mcp/credentials.json` with mode `0600`

### Non-interactive (API key)

For headless or sandboxed environments where opening a browser is impractical, set `MARGAYA_API_KEY` to a key created under Settings → Account → Developer. The server sends it as a Bearer token on every request and skips the device flow entirely, so no token is cached to disk. Keys start with `mgy_`; keys created before that prefix existed keep working.

## Tools

- Session: `whoami`, `list_workspaces`, `list_workspace_members`, `list_notifications`
- Search: `search`
- Find a tool: `search_tools` (describe the job in a few words; it returns the best-fitting tool names and whether each only reads, and reads no workspace data)
- Projects: `list_projects`, `get_project`, `create_project`, `update_project`, `list_project_columns`, `list_project_templates`, `create_project_from_template`
- Tasks: `list_tasks`, `get_task`, `create_task`, `update_task`, `delete_task`, `move_task`, `update_task_status`, `update_task_assignee`, `set_task_assignees`, `update_task_assignees`, `update_task_due_date`, `list_task_activity`
- Time entries: `list_task_time_entries`, `get_time_entry`, `create_time_entry`, `update_time_entry`
- Comments: `list_task_comments`, `create_task_comment`, `update_task_comment`, `delete_task_comment`
- Labels: `list_workspace_labels`, `create_label`, `attach_label_to_task`, `detach_label_from_task`, `delete_label`
- Task relations: `create_task_relation`, `get_task_relations`, `delete_task_relation`
- Cycles: `list_cycles`, `get_cycle`, `create_cycle`, `update_cycle`, `delete_cycle`, `set_cycle_archived`, `update_cycle_tasks`, `set_task_cycle`, `transfer_cycle_tasks`
- Modules: `list_modules`, `get_module`, `create_module`, `update_module`, `delete_module`, `set_module_archived`, `list_module_tasks`, `update_module_tasks`, `set_task_modules`, `add_module_link`, `delete_module_link`
- Pages: `list_pages`, `get_page`, `create_page`, `update_page`, `replace_page_content`, `set_page_archived`, `delete_page`
- Intake: `list_intake_items`, `get_intake_item`, `submit_intake_item`, `update_intake_item`, `triage_intake_item`, `delete_intake_item`
- Project updates: `list_project_updates`, `get_project_update`, `draft_project_update`, `create_project_update`
- Whiteboards: `list_whiteboards`, `get_whiteboard`, `add_whiteboard_sticky`
- Inspections: `list_inspection_checklists`, `list_inspections`, `list_task_inspections`, `get_inspection`, `record_inspection`
- Assets and locations (read only): `list_assets`, `get_asset`, `list_asset_tasks`
- Engineering change requests (read only): `get_change_request`, `get_change_request_diff`, `get_change_request_impact` (needs the Items app on)
- Items (read only): `search_items`, `get_item`, `get_item_bom`, `list_item_used_in` (needs the Items app on; never returns costs)
- Engineering import: `import_engineering_data` (items and BOM lines by another system's keys; sending the same data again changes nothing; needs the Items app on)
- Stock levels (read only): `list_stock`, `get_item_stock`, `list_stock_movements`, `list_stock_locations` (needs the Inventory app on; never returns costs)
- Stock documents (read only): `list_stock_documents`, `get_stock_document` (receipts, shipments, transfers and adjustments; needs the Inventory app on; never returns costs)
- Purchase orders: `list_purchase_orders`, `get_purchase_order`, `list_purchase_receipts`, `create_purchase_order_draft` (needs the Purchasing app on; never returns prices, and no tool releases or sends an order)
- Work orders (read only): `search_work_orders`, `get_work_order`, `list_work_center_queue` (needs the Production app on; names the customer record and whether the due date is hard or soft; never returns costs)
- Batches and serial numbers (read only): `search_lots`, `get_lot`, `trace_lot` (what a lot was made from and who got it; needs the Lots app on)
- Customers (read only): `search_customers`, `get_customer` (needs the Sales or Service app on; never returns prices or tax details)
- Sales orders (read only): `search_sales_orders`, `get_sales_order` (needs the Sales app on; never returns prices)
- Quotes (read only): `search_quotes`, `get_quote` (needs the Sales app on; never returns prices or costs)
- Service jobs (read only): `search_service_jobs`, `get_service_job` (needs the Service app on; never returns prices, costs or contact details)
- Products at customers (read only): `search_service_units` (with what is in warranty today; needs the Service app on)
- People and skills (read only): `list_people_skills` (who can do which work, with levels and last days; names only; needs the People app on)
- Machines (read only): `list_machines` (each machine's state now, since when and when it was last heard), `get_machine_state` (a work center's machine: minutes running, idle, down and offline per day, stops and faults); never keys; needs machine_signal:read and the Maintenance app on
- Records of the manufacturing apps (read only): `find_records` and `read_record` (one record type per call: items, stock, lots, orders, quotes, suppliers, customers, service, maintenance, quality, requests for quote and planning actions), `ask_planning` (why an order is late, what can be built, what runs out; needs Planning; never returns prices, costs or contact details)
- Work instructions (read only): `get_work_instruction` (needs the Production app on)
- Approvals: `get_task_approvals`, `request_task_approval` (no tool decides an approval; approvers decide in the app or through the API themselves)
- Agents: `list_agents`, `run_agent`, `get_agent_run`

Call `list_project_columns` before setting a status: the column slugs it
returns are the values `create_task` and `update_task_status` accept.
`list_workspace_members` resolves the user IDs the assignee tools expect.
A task can have up to 20 assignees: `set_task_assignees` replaces the list,
`update_task_assignees` adds or removes people and keeps the rest, and
`update_task_assignee` replaces everyone with one person.
There is no `delete_time_entry` tool yet.

Cycle and module dates are calendar days (`YYYY-MM-DD`). The cycle, module,
page and intake tools answer with the API's own message when a project has the
feature turned off. `triage_intake_item` checks what each action needs
before calling the API: `accept` needs `status`, `snooze` needs a future
`until`, and `duplicate` needs `duplicateOfTaskId`. Page content is markdown:
`get_page` returns it as `contentMarkdown`, and `replace_page_content` replaces
the whole document. `search` also finds pages. `get_whiteboard` returns a
board's text and how many elements of each type it holds, not its drawing;
`add_whiteboard_sticky` places a sticky note on top of the board.

`run_agent` starts one of the workspace's Margaya agents on a task and returns
the run's `id` and `status`; follow it with `get_agent_run`. Approve held
changes and answer the agent's questions in Margaya. (The HTTP endpoint at
`/api/mcp` can also return the run as an MCP Tasks handle.)

## Releasing

Bump `version` in `packages/mcp/package.json` and `packages/mcp/server.json`, run `pnpm --filter @margaya/mcp snapshot:tools` if the tool list changed (a test fails when the list changes without a new version), and merge to `main`. The [publish workflow](../../.github/workflows/publish-mcp.yml) runs the package tests, publishes the new version to npm, and creates a `mcp-v<version>` GitHub release. Nothing is published while the version stays the same, so tool changes reach npm only once the version is bumped.

Publishing a GitHub release manually also works: tag it `mcp-v<version>` with the tag version matching `packages/mcp/package.json` on the tagged commit.
