# Frontend — tabs

- Angular 18, **standalone components** (no NgModules), `provideRouter` in
  `app.config.ts`; routes in `app.routes.ts`.
- Pages: `browse`, `artist`, `song`, `tab-viewer`, `import`, `ug-import`,
  `chords`; shared `components/chord-diagram/`; `services/api.service.ts`.
- Dev: `npx ng serve --proxy-config proxy.conf.json` (`/api` → :3042).
- Viewer specifics: [tab-viewer.md](tab-viewer.md).
