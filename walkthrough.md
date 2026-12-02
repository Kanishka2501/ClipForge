# CLIPFORGE Application & Security Audit Walkthrough

# Security Summary

## Reviewed Files

- `server.ts` — Express API server, Firebase Admin token verification middleware, email-verification gate, deduplication, payload bounds, security response headers, discovery/analysis/comparison routes
- `server/urlFetcher.ts` — Outbound public URL validation, embedded-credential blocking, private/internal network blocking, streaming byte cap, redirect inspection, login/CAPTCHA detection
- `server/geminiService.ts` — Server-side Gemini 4 Hydrogen integration, Google Search grounding, structured campaign extraction, and comparison JSON validation
- `firestore.rules` — Cloud Firestore field-level schemas, ownership checks, email-verification gates, and immutable field enforcement
- `src/utils/scoring.ts` — URL protocol sanitizer (`sanitizeHref`), normalized deduplication keys (`buildDedupKey`), rule-based payout calculator (`calculateRuleBasedPayout`), and personalized match scoring engine (`evaluateCampaignMatch`)
- `src/lib/firebase.ts`, `src/lib/firestoreService.ts`, `src/lib/apiClient.ts` — Auth & Firestore CRUD wrappers, non-crashing subscription error handling, clip-performance cleanup, and HTTP error propagation
- `src/App.tsx`, `src/components/DashboardView.tsx`, `src/components/DiscoveryView.tsx`, `src/components/SourcesView.tsx`, `src/components/ImporterView.tsx`, `src/components/WorkspaceView.tsx`, `src/components/CampaignDetailModal.tsx`, `src/components/CompareView.tsx`, `src/components/EarningsView.tsx`, `src/components/PreferencesView.tsx` — React workspace modules, hydration loading states, form validation, and error feedback

## Issues Resolved

| Severity | Area | Finding | Fix Applied |
| :--- | :--- | :--- | :--- |
| High | Deduplication / Data Integrity | `buildDedupKey()` and `buildServerDedupKey()` accepted non-URL strings such as `"Not specified"` as URL keys, causing unrelated text, screenshot, and PDF imports without a URL to collide on the same deduplication key and overwrite one another. `ImporterView` could also store `"Not specified"` into `sourceUrl`. | Updated `buildDedupKey()` and `buildServerDedupKey()` to require a valid `http://` or `https://` hostname containing a domain dot (ignoring `"Not specified"`, `"Unknown"`, `"N/A"`, `"None"`, and `"manual"` prefixes), normalized tracking query parameters via `URLSearchParams`, and ensured `ImporterView` only adopts `campaignUrl` when `sanitizeHref()` passes. |
| High | Clip Views & Deletion Integrity | Clicking **Save Views** in `CampaignDetailModal` without editing the input read `undefined` from `viewDrafts` and overwrote existing tracked views with `0`. Switching campaigns did not reset clip sub-form fields, and deleting a clip submission left orphaned `clipPerformance` records still counted toward total views. | Fixed `handleUpdateClipViews` to preserve `existingPerf.views` when no draft override is present, reset clip form and draft states in `useEffect` on `campaign.id`, added `deleteClipPerformance()` cleanup on submission deletion in both `CampaignDetailModal` and `EarningsView`, and surfaced explicit save confirmations and errors. |
| High | Frontend / Link & Error Handling | External URLs previously lacked protocol filtering on render, and `apiClient.fetchPublicCampaignUrl()` returned raw JSON without checking `res.ok`, masking `401`/`403`/`5xx` API errors as paywall messages. Several `onSnapshot` listeners threw synchronously inside async callbacks, and inline workspace/source/earnings buttons lacked `try/catch` error banners. | Added `sanitizeHref()` for all `<a href>` bindings and URL inputs, updated `fetchPublicCampaignUrl()` to throw on non-400 HTTP failures, replaced fatal throws inside `onSnapshot` error callbacks with `logFirestoreError` + `onError` UI banners in `App.tsx`, added initial Firestore hydration skeleton + unverified-email notice, and wrapped inline mutations in `try/catch` across all views. |
| Medium | Outbound Fetch & Payload Bounds | `server/urlFetcher.ts` buffered upstream bodies via `response.text()` before truncating and did not reject URLs with embedded `username:password@` credentials. `server/geminiService.ts` parsed comparison JSON without block extraction or fallback normalization, and `server.ts` left `existingDedupKeys` and comparison `campaigns` unbounded. | Blocked embedded URL credentials and pre-flight `Content-Length > 5MB` responses, added a 1.5MB streaming reader cap in `safeFetchPublicUrl()`, hardened `generateComparisonRecommendation()` with `extractJsonBlock` and safe parsing, and bounded `existingDedupKeys`/`existingSlugs` (`<= 500`) and comparison `campaigns` (`<= 4`) in `server.ts`. |
| Medium | Financial & Match Consistency | `EarningsView` auto-estimation multiplied `views * payoutPer1k` while ignoring flat payouts, view thresholds, caps, and remaining budget; `CompareView` selector badges and difficulty/risk rows read stale `matchScores` instead of live `evaluateCampaignMatch` scores; `PreferencesView` Enter key in tag/keyword fields submitted the full form; `DashboardView` excluded limited-budget campaigns lacking `totalBudget`. | Wired `calculateRuleBasedPayout()` with campaign analyses into `EarningsView`, unified `CompareView` around a live `evalById` map, intercepted `Enter` inside `PreferencesView` tag/keyword inputs, and updated `DashboardView` limited-budget filtering to catch low `remainingBudget` even when `totalBudget` is omitted. |

## Safeguards Verified

| Control | Verification | Status |
| :--- | :--- | :--- |
| Outbound URL Safety | `server/urlFetcher.ts` (`assertSafePublicUrl` rejects embedded credentials, non-HTTP(S) schemes, local/internal hostnames, private/loopback/metadata IPs on initial and redirect hops, plus 1.5MB streaming cap). | Verified |
| Backend Authentication & Upload Guards | `server.ts` enforces Firebase ID token verification + `email_verified === true` on every `/api/*` mutation route, explicit upload MIME allowlist, and base64/array/string bounds. | Verified |
| Response Hardening | `server.ts` sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` without breaking iframe embedding. | Verified |
| Firestore Rules & Schema Validation | `npx eslint firestore.rules` passes cleanly, enforcing default-deny, verified auth, strict ownership, relational campaign ownership checks, and bounded fields. | Verified |
| Secret Isolation | `GEMINI_API_KEY` stays strictly in `server/geminiService.ts`; zero secrets bundled into Vite client code. | Verified |
| Dependency Audit (`bun audit`) | Transitive advisories on `@grpc/grpc-js` (`firebase`/`firebase-admin`) affect gRPC mTLS server instances only. CLIPFORGE runs no gRPC server (`getAuth().verifyIdToken()` uses HTTPS REST/JWKS only), so the path is unreachable. | Assessed (Unreachable) |

---

## PoC Verification

### 1. Deduplication Key Isolation for URL-less Imports (`buildDedupKey`)
1. Call `buildDedupKey("Not specified", "Creator A", "Podcast Clipping")` and `buildDedupKey("Not specified", "Creator B", "Gaming Bounty")`.
2. Both reject `"Not specified"` as a URL and resolve to distinct `text:creator-a-podcast-clipping` and `text:creator-b-gaming-bounty` keys while normalizing tracking parameters (`utm_*`, `ref`, `fbclid`, `gclid`) and `www.` prefixes on real URLs.

### 2. Server Authentication & Outbound Fetch Protection (`server.ts`, `server/urlFetcher.ts`)
1. Send unauthenticated and malformed-Bearer-token `POST` requests to `/api/discover`, `/api/analyze`, `/api/import/fetch-url`, `/api/verify-link`, and `/api/compare/recommend`: all return HTTP `401` before reaching Gemini or outbound fetchers.
2. Call `safeFetchPublicUrl()` with `http://127.0.0.1:3000/api/health`, `http://localhost:3000/`, `http://169.254.169.254/latest/meta-data/`, `https://user:pass@example.com/campaign`, and `ftp://example.com/file`: all reject prior to network connection.

### 3. Rule-Based Payout & Match Engine Verification (`src/utils/scoring.ts`)
1. Evaluate `calculateRuleBasedPayout()` against a campaign with `$2.00/1K`, `$25` flat bonus, `10,000` minimum view threshold, and `$150` remaining budget: `5,000` views yields `$0`, `20,000` views yields `$65`, and `200,000` views is capped at `$150`.
2. Evaluate `evaluateCampaignMatch()` with high advertised payout and missing budget/payment terms: returns an explicit `advertisedVsGuaranteedNote` warning and populated `missingInformation` list.

### 4. Clip View Preservation & Orphan Cleanup (`CampaignDetailModal.tsx`, `EarningsView.tsx`)
1. Trigger `handleUpdateClipViews` on a submission without editing its view input: existing `clipPerformance.views` is preserved rather than overwritten with `0`.
2. Delete a clip submission: linked `clipPerformance` records are deleted via `deleteClipPerformance()` so `totalViews` KPIs stay accurate.

