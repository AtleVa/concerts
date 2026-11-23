# Copilot instructions

Stavanger concert aggregator: an Express API scrapes venue sites and a React (Vite) client displays the merged list. See `README.md` for the per-venue source details.

## Commands

No test suite exists. Lint is client-only.

- Server (`server/`, CommonJS, Node): `npm install`, `npm start` or `npm run dev` (`node --watch`), listens on :4000.
- Client (`client/`, ESM, React 19 + Vite): `npm install`, `npm run dev` (:5173), `npm run build`, `npm run lint` (oxlint).
- Client API base URL comes from `VITE_API_BASE_URL` (`client/.env` = localhost, `client/.env.production` = the Azure App Service). `.env` is gitignored but `.env.production` is needed for production builds.

## Architecture

- `server/src/aggregator.js` holds the `SOURCES` array. Each source (`server/src/sources/*.js`) exports `{ id, name, fetchEvents() }` and returns `ConcertEvent[]` (shape in `sources/types.js`; ids prefixed with the source id).
- Sources run via `Promise.allSettled`; a failing source is reported in `sources[]` status (`ok`, `count`, `error`) and never breaks the others. Preserve this isolation.
- Cache has no TTL: it is warmed on startup and force-refreshed daily at 08:00 `Europe/Oslo` (`REFRESH_TZ`), or on demand with `/api/events?refresh=1`. (The README's "30-min cache" is outdated.)
- Past events (before start of today) are dropped; events with a null `date` are kept and sorted last.
- `server/src/index.js` sets `process.env.TZ = 'Europe/Oslo'` before any `Date` use, because venue sites publish Norwegian wall-clock times and Azure hosts run in UTC. Keep it first in the file and parse source times accordingly (helpers in `server/src/utils/norwegianDate.js` and `shortDate.js`).
- If `client/dist/index.html` exists next to the server, Express also serves the client with an SPA fallback for non-`/api/` routes, so the API service hosts both.
- To add a venue: add a file under `server/src/sources/` and register it in `SOURCES`; also add a row to the README table.

## Deployment (Azure, resource group `rg-concert`)

- API plus bundled client: App Service `concert-api-atlevatland`. Deploy a zip containing `package.json`, `package-lock.json`, `src/` and `client/dist/` (no `node_modules`; Oryx builds on deploy via `SCM_DO_BUILD_DURING_DEPLOYMENT`) with `az webapp deploy -g rg-concert -n concert-api-atlevatland --src-path <zip> --type zip`.
- Client only: Static Web App `swa-concert`, deployed from `client/dist`:
  ```
  $t = az staticwebapp secrets list -n swa-concert -g rg-concert --query properties.apiKey -o tsv
  cd client; npx --yes @azure/static-web-apps-cli deploy dist --deployment-token $t --env production
  ```
- Live URLs: API/app `https://concert-api-atlevatland.azurewebsites.net` (check `/api/health`, `/api/sources`), SWA `https://ashy-dune-09746e903.3.azurestaticapps.net`.
- Requires `az login` to the subscription containing `rg-concert`. Do not commit or print the SWA deployment token.
- Build the client (`npm run build` in `client/`) before either deploy. The repo-root `deploy.zip` and `concert-dist.zip` are committed legacy artifacts; don't rely on them being current.
