# Phase 17.2 — Application & API Performance

**Status:** implemented on a feature branch; ready for CI review. This part makes targeted request-path improvements and adds bundle-analysis tooling. It does not change database schema, business rules, account permissions, or response contents.

## Baseline captured from the current application

- AL Task is on Next.js 16.4.5, React 19.3 and Turbopack.
- `next.config.ts` already has `cacheComponents: true` and `partialPrefetching: true`. These were retained.
- The latest successful Phase 17.1 CI build generated the 93-route static-page set in 887 ms. That is a build-time figure, not a production response-latency measurement.
- Worker dashboard data already batches its independent wallet, earnings, pending, profile and recent-activity reads using `Promise.all`; worker progress is also started in parallel.
- The My Tasks page already starts its stats, submissions and active-reservation reads together.
- The dashboard shell was the notable waterfall: it awaited the unread notification count before starting the profile lookup.
- The root layout also waited for public website settings before reading the independent request cookie store.

## Changes in this part

### 1. Dashboard shell request waterfall

A small, framework-independent `loadDashboardChromeData` helper starts the unread-count RPC and profile query concurrently. The same authenticated Supabase client and user id are passed through; the existing RLS scope and error handling remain unchanged.

This removes one avoidable database round-trip from the serialized dashboard-shell path. It does not cache the result across users or requests.

### 2. Root layout request setup

The root layout now reads public website settings and request cookies using `Promise.all`. Document preferences still load after website defaults are available, and signed-in users' language/time-zone preference precedence is unchanged.

### 3. Bundle-analysis command

Added `npm run analyze`, which invokes Next.js' built-in `next analyze` command. Next.js 16.1 and later include the Turbopack module-graph analyzer, so no analyzer package or production dependency is added.

Run it locally with:

```bash
npm run analyze
```

Use the analyzer to inspect client and server modules by route and trace large imports before deciding whether a component or third-party library should be dynamically loaded. No speculative dynamic imports were added without bundle evidence.

## API and caching review

The audited admin, captcha, cron, evidence-download and support-download handlers already return explicit `Cache-Control: no-store` responses. Those contracts are covered by regression tests and were left in place.

Authentication, permission, origin checks, rate limits, signed-download handling and cron authorization remain ahead of privileged work. The endpoints were not made cacheable.

No global `use cache` directive was added to profile, wallet, notifications, campaign, proof, task or Admin data. These are user- or permission-specific reads; sharing cached results across requests without carefully designed identity keys and invalidation could expose stale or cross-account data.

## Validation added

- Concurrency test proves the unread and profile readers are both started before the shell loader yields.
- Error-contract test verifies a profile error remains visible and the unread badge still degrades to zero.
- Root layout test guards the independent settings/cookie parallelization.
- Shell test preserves the server-side `requireMode` gate.
- Config test protects the existing Next.js Cache Components and Partial Prefetching flags.
- API response tests keep the explicit no-store boundary on sensitive routes.
- The analyzer command is checked against the installed Next.js CLI version.

## What remains for later performance work

This environment has not generated a route-by-route production bundle report or measured production p50/p95 latency. The analyzer is now available to run against the local build, and representative traffic/load testing remains necessary before making caching, dynamic-import or CDN decisions.

### References

- Next.js production checklist: https://nextjs.org/docs/app/guides/production-checklist
- Next.js Cache Components and caching: https://nextjs.org/docs/app/getting-started/caching
- Next.js bundle analysis: https://nextjs.org/docs/pages/guides/package-bundling
