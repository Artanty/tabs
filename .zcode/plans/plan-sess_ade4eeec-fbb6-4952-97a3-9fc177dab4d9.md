Context
=======
Three tasks (safe api_version flip is already done by the owner): (1) commit the pending Angular 22 upgrade + SQLite-db removal, (2) add a feature-slot skeleton to tabs' Angular web app (it currently has zero feat/safe integration: no environments/, no config service, relative API paths only), (3) document which safe env rows enable the version-display feature.

Plan
====

1. Commit pending changes (owner asked in this message — allowed)
   - `git status --short` / `git diff --stat` first to see the full picture.
   - Commit message: "Angular 22 zoneless upgrade + drop local SQLite dbs (MySQL is the only store)" — no `-d;` anywhere.

2. Feature-slot skeleton in web (modeled after safe@web's existing implementation)
   - `web/src/app/core/feature-slot.component.ts` — standalone host wrapper rendering `<feat-slot slot="..." [attrs]>` + a loader that injects the web-component script from the feat host (pattern from `/Users/artyomantoshkin/server/safe/web/src/app/features/feature-slot.component.ts`).
   - `web/src/app/core/features.config.ts` — `FEATURE_ROWS` constant with one starter row: `{slot:'app-version', id:'version-display', element:'deploy-info', baseUrl: FEAT_URL, version:'v4', namespace:'js-web'}`.
   - Env plumbing: mirror safe@web — `ngx-env` with `process.env['FEAT_URL']` bracket form (add ngx-env to `web/package.json`, wire into `angular.json` + `tsconfig`). Zoneless rule: every async update in the new component needs `cdr.markForCheck()`.
   - Place the slot in the app shell (footer area of `app.component.html`).
   - `npm install` + `ng build` to rebuild `web/dist`.

3. Version-display safe envs (documentation delivered in chat, not a file)
   - version-display is frontend-only (v4 `<deploy-info>` in the app-version slot; no runtime FEAT_*_SLOT env — the host injects attrs). Safe rows needed for tabs@web:
     - `FEAT_URL = https://feat.twc1.net` (stage DEPLOY+RUNTIME) — where the slot loader fetches bundles.
     - `TAG_VERSION` (DEPLOY) — serf injects it into the deploy .env; the host passes it as the `version` attr (or `src` pointing at the backend's version JSON — pairs with `get-updates`: `FEAT_GET_UPDATES_SLOT=route` on tabs@back exposes `/get-updates` returning `{version, project, namespace, commit, repo}`).
     - `env_stages` gating rows for the new keys if not already present.

Verification
============
- `git log -1` shows the commit; working tree clean.
- `ng build` succeeds; serve locally, confirm `<feat-slot>` renders (badge stays empty in dev — version 0.0.0 renders nothing by design) with no console errors, and the async load works under zoneless.
- Stop any dev servers afterwards (user runs servers themselves).