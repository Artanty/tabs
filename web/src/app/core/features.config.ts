// Frontend feature-slot config (feat feature-slots spec). FOR NOW a local
// constant — later this can be served by the backend (plst's GET /api/features
// pattern), so flipping/moving features needs no app rebuild. Rows: which
// feature fills which slot, from where, at which version.
export interface FeatureRow {
  slot: string;
  id: string;
  element: string;
  baseUrl: string;
  version: string;
  namespace: string;
}

// NOTE: ngx-env inlines ONLY the bracket form process.env['KEY'] (dot syntax stays
// literal and throws "process is not defined" in the browser).
const FEAT_URL = `${process.env['FEAT_URL'] || 'https://feat.twc1.net'}`.replace(/\/+$/, '');

export const FEATURE_ROWS: FeatureRow[] = [
  // app-version: version badge in the app shell footer.
  // First resident: feat version-display v4 — <deploy-info> badge (renders
  // nothing for 0.0.0 dev builds by design).
  { slot: 'app-version', id: 'version-display', element: 'deploy-info', baseUrl: FEAT_URL, version: 'v4', namespace: 'js-web' },
];
