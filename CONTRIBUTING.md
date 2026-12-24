# Contributing to Margaya

Thanks for wanting to contribute to Margaya! Whether you're fixing bugs, adding features, or improving docs, we appreciate your help.

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Getting Started](#getting-started)
  - [What You'll Need](#what-youll-need)
  - [Setting Up Your Dev Environment](#setting-up-your-dev-environment)
- [Making Your First Contribution](#making-your-first-contribution)
  - [Finding Something to Work On](#finding-something-to-work-on)
  - [The Process](#the-process)
- [Development Guidelines](#development-guidelines)
  - [Code Style](#code-style)
  - [Commit Messages](#commit-messages)
  - [Localization (i18n)](#localization-i18n)
  - [Project Structure](#project-structure)
- [Using AI](#using-ai)
- [Need Help?](#need-help)

## Code of Conduct

We want everyone to feel welcome here. Please be respectful and follow our [Code of Conduct](./CODE_OF_CONDUCT.md).

## Getting Started

### What You'll Need

- **Node.js** 24 or newer
- **pnpm** 10.32.1 (not npm or yarn). With Corepack, `corepack enable` picks the right version by itself
- **PostgreSQL** 16, your own or in Docker
- **Git**
- **Docker** (optional, for PostgreSQL and for testing full deployments)

### Setting Up Your Dev Environment

1. **Fork and clone the repo**:
```bash
git clone https://github.com/<your-username>/Margaya.git
cd Margaya
```

2. **Install dependencies**:
```bash
pnpm install
```

3. **Set up environment variables**:
   Create a `.env` file in the repository root for server configuration. The web app includes localhost development defaults; put local Vite overrides such as `VITE_API_URL` in `apps/web/.env.local`. See [ENVIRONMENT_SETUP.md](ENVIRONMENT_SETUP.md) for a `.env` you can copy and a command that starts PostgreSQL.

4. **Start everything up**:
```bash
pnpm run dev
```

This starts the API (port 1337), the web app (port 5173) and the website with the docs (port 3001). They reload when you make changes.

> **Tip**: The web app at http://localhost:5173 will automatically connect to the API at http://localhost:1337

5. **Fill it with demo data** (optional), in a second terminal:
```bash
pnpm db:seed
```

This makes a made-up company with records in every module and prints the accounts to sign in with. Use it only on a test database.

> **Need help with setup?** See our [Environment Setup Guide](ENVIRONMENT_SETUP.md) for detailed instructions and troubleshooting tips.

## Making Your First Contribution

### Finding Something to Work On

- **Browse [open issues](https://github.com/manu14357/Margaya/issues)** - look for "good first issue" labels
- **Found a bug?** Feel free to fix it and open a PR

### The Process

1. **Create a branch** for your work:
```bash
git checkout -b fix/whatever-youre-fixing
# or
git checkout -b feat/cool-new-feature
```

2. **Make your changes** and test them locally (`pnpm test` for unit tests; `pnpm test:integration` for API integration tests with PostgreSQL)

3. **Commit using conventional commits**:
```bash
git commit -m "fix: resolve calendar date selection bug"
git commit -m "feat: add bulk task operations"
git commit -m "docs: update deployment guide"
```

4. **Push and create a PR**:
```bash
git push origin your-branch-name
```

Then open a pull request on GitHub with a clear description of what you changed and why.

## Development Guidelines

### Code Style

We use **Biome** for formatting and linting. Before you commit:

```bash
pnpm exec biome check --write <the files you changed>
```

This checks the files and fixes formatting. `pnpm lint` does the same for the whole repository, so it can change files that are not yours. Most editors can auto-format on save if you install the Biome extension.

### Commit Messages

We use [conventional commits](https://www.conventionalcommits.org/). The release tool reads them to choose the next version and to write the changelog, so the form matters:

```text
type(scope): short title in lower case

Why the change was needed.
```

- **Types:** `feat`, `fix`, `perf`, `docs`, `refactor`, `test`, `build`, `ci`, `chore`, `style`, `revert`
- **Scope:** optional. The app or area, such as `web`, `api`, `db`, `i18n`, `inventory` or `desktop`
- **Title:** starts in lower case, no period at the end. The whole first line has at most 100 characters
- **Body:** after an empty line, with at most 100 characters per line. Say why, not only what
- **Breaking change:** put `!` before the colon and add a `BREAKING CHANGE:` footer that says what to do when upgrading
- One change per commit

| Commits since the last release | Next version |
| --- | --- |
| `fix` or `perf` | patch |
| `feat` | minor |
| any breaking change | major |
| only other types | no release |

A Git hook checks the staged files with Biome and the message with commitlint. Don't skip it. To test a title first:

```bash
echo "fix(web): keep the filter after a reload" | pnpm exec commitlint
```

The title of a pull request follows the same rules and is checked too, because it can become the commit on `main`. Never change version numbers or `CHANGELOG.md` by hand; the release does that. Never commit `.env` files, passwords or keys.

### Localization (i18n)

Margaya uses [i18next](https://www.i18next.com/) with [react-i18next](https://react.i18next.com/) in the web app. We want user-facing copy to stay consistent, translatable, and easy to maintain.

#### Approach

- Use translation keys for all user-facing strings instead of hardcoded copy
- In React components, call `t("namespace:key.path")` from `useTranslation()`
- Translation files live in [`i18n/`](./i18n) and use locale-style filenames such as `en-US.json` and `de-DE.json`
- [`i18n/en-US.json`](./i18n/en-US.json) is the source of truth for translation keys
- Locale selection comes from the signed-in user's saved preference when available, otherwise from the browser locale

#### i18n commands

The root `package.json` includes scripts to keep locale files in sync:

| Command | Description |
| ------- | ----------- |
| `pnpm i18n:check [locale]` | Compares `en-US.json` with the other locale files and reports missing or extra keys. You can filter by locale, for example `pnpm i18n:check de-DE`. |
| `pnpm i18n:check:fix [locale]` | Adds missing keys to other locale files using the English source text from `en-US.json`. Translate every added value before you commit. |
| `pnpm i18n:report` | Scans `.ts` and `.tsx` files in the React app and reports missing keys, unused locale keys, values still identical to English, and dynamic translation calls that static analysis cannot verify. The `landing`, `press` and `invitations.email` copy is read outside the React app and never counts as unused. |
| `pnpm i18n:report:fix` | Removes the unused keys from `en-US.json` and the other locale files. Review the list from `pnpm i18n:report` first. |
| `pnpm i18n:schema` | Generates [`i18n/schema.json`](./i18n/schema.json) from `en-US.json` for editor and tooling validation. |

#### Adding a new locale

1. Create a new file in [`i18n/`](./i18n) using a locale code filename such as `fr-FR.json`.
2. Copy [`i18n/en-US.json`](./i18n/en-US.json) and translate the values.
3. Register the locale in [`i18n/resources.ts`](./i18n/resources.ts) by updating `supportedLocales` and the import in `loadLocale`.
4. Add it to [`apps/site/lib/landing-locales.ts`](./apps/site/lib/landing-locales.ts) and to `LANDING_LOCALES` in [`packages/landing`](./packages/landing), so the landing page has it too. The language picker in the app reads `supportedLocales` by itself.
5. Run `pnpm i18n:check`, `pnpm i18n:report`, and `pnpm i18n:schema` before opening your PR.

#### Adding translations

1. Add the new key to [`i18n/en-US.json`](./i18n/en-US.json) first.
2. Use it in code with a static key:

```tsx
const { t } = useTranslation();

return <p>{t("common:actions.close")}</p>;
```

3. Use interpolation for dynamic values instead of concatenating translated strings:

```tsx
t("projects:greeting", { name: userName });
```

4. Keep translation keys static. Calls like `t(someVariable)` or ``t(`tasks:${key}`)`` cannot be validated by the i18n report and will be flagged.

#### Translation key conventions

- Use namespaces at the top level such as `common`, `settings`, and `tasks`
- Use dot notation inside each namespace, for example `settings.preferencesPage.title`
- Keep keys descriptive and stable
- Put widely shared labels in `common`
- Group feature-specific keys under the feature or component they belong to

#### Contribution notes

- If you change UI copy, update all 20 locale files in the same PR
- If you remove or rename translation keys, run `pnpm i18n:report`, check the unused list, then `pnpm i18n:report:fix` to keep locale files clean
- Every locale gets a real translation. Don't leave English text in another locale; if you can't translate a string, say so in your pull request so a maintainer can

### Project Structure

```
margaya/
├── apps/
│   ├── api/                # Backend API (Node.js/Hono)
│   ├── desktop/            # Desktop app for Windows, macOS and Linux (Tauri)
│   ├── docs/               # Product and API documentation content
│   ├── extension-starter/  # Example app on the public API
│   ├── site/               # Public website and documentation host (Next.js)
│   └── web/                # Frontend app (React/Vite)
├── packages/
│   ├── apps/               # List of the modules and what each one needs
│   ├── editor-schema/      # Shared schema of the text editor
│   ├── email/              # Email templates and delivery
│   ├── file-preview/       # Viewer for documents, CAD files and 3D models
│   ├── landing/            # Landing page, shared by the site and the web app
│   ├── libs/               # Typed API client and shared helpers
│   ├── mcp/                # stdio MCP package
│   ├── permissions/        # Permission vocabulary and built-in roles
│   ├── typescript-config/  # Shared TypeScript configuration
│   └── whiteboard/         # Whiteboard model shared by the web app and the API
├── services/geometry/      # Optional service that reads CAD files (Rust)
├── i18n/                   # Texts in 20 languages
├── scripts/                # i18n, OpenAPI, release and demo data scripts
├── tests/                  # API unit and integration tests, end-to-end tests
└── charts/                 # Kubernetes Helm chart
```

## Using AI

You are welcome to use AI tools to help you contribute, and we as maintainers do the same. They are useful for research, writing code or tests, and exploring unfamiliar parts of the project. Two boundaries apply to every contribution.

### Speak for yourself

Write issues, pull request descriptions, and review replies in your own words. Clear, imperfect writing is better than a generated explanation that is longer than necessary or does not accurately describe the contribution.

### Think for yourself

Understand and take responsibility for every change you submit. Before requesting review, reproduce the problem, reduce the solution to its necessary scope, and verify the behavior yourself. You should be able to explain the design decisions, tradeoffs, and tests without relying on an AI-generated answer.

AI output is not evidence that a change is correct. Include meaningful regression coverage for behavior changes and keep unrelated or speculative work out of the pull request.

Automated review can be part of preparing an open pull request. Address relevant bot feedback and stabilize the change before requesting review from a maintainer.

Maintainers may close a pull request without a detailed implementation review when its description is inaccurate, its scope exceeds the linked issue, important behavior is untested, or the author cannot explain and validate the submitted work. Review feedback identifies problems; it does not replace the contributor's own investigation and validation.

## Licensing of contributions

Margaya is open source under the [GNU AGPL-3.0](LICENSE) and is also sold under [commercial licenses](COMMERCIAL.md). Every contribution is accepted under the [Contributor Licence Agreement](CLA.md), which lets the maintainers distribute it under both. Tick the CLA box in your pull request; a pull request without it cannot be merged.

## Need Help?

- **Issues**: Open a [GitHub issue](https://github.com/manu14357/Margaya/issues) for bugs or feature requests
- **Questions**: Open an issue with the [question form](https://github.com/manu14357/Margaya/issues/new/choose)

## Types of Contributions We Love

- **Bug fixes** - Found something broken? Fix it!
- **New features** - Have an idea? Let's discuss it first
- **Documentation** - Help others understand how to use Margaya
- **Performance improvements** - Make things faster
- **Accessibility** - Help make Margaya usable for everyone

Thanks for contributing to Margaya!
