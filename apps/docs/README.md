# Margaya Docs

This directory contains the Margaya documentation content. The public website
(`apps/site`) renders it at `/docs`.

## Monorepo setup

- Content root: `/apps/docs`
- Navigation config: `apps/docs/docs.json`
- OpenAPI source file: `apps/docs/openapi.json` (regenerate with `pnpm openapi:check:fix`)

## Local preview

Run the site dev server from the repository root:

```bash
pnpm --filter @margaya/site dev
```

Then open `http://localhost:3001/docs`.

To preview the production build in Docker instead:

```bash
docker compose -f compose.local.yml up -d --build site
```

The site is built for the address in `MARGAYA_SITE_URL` (default: the
project's GitHub Pages site; `next dev` uses `http://localhost:3001`). A path
in that address, as on GitHub Pages without a custom domain
(`https://<owner>.github.io/Margaya`), is put in front of every link. In the
docs, link to website pages outside `/docs` with `site:/download`, never with
a domain.

## Content structure

- `index.mdx`: docs landing page
- `core/**`: product and deployment guides
- `api-reference/**`: overview/auth pages
- `api-reference/endpoints/**`: one hand-written page per operation in `openapi.json`, each listed in `docs.json`; the page body is rendered from the spec
