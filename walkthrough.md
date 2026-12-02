# CLIPFORGE Application & Security Audit Walkthrough

# Security Summary

## Reviewed Files

- `server.ts`, `api/index.ts`, `vercel.json` — Express API app factory & Vercel serverless adapter, Firebase Admin token verification middleware, email-verification gate, deduplication, JSON/payload error handlers, timeout mapping (`504`), security response headers, discovery/analysis/comparison routes
- `server/urlFetcher.ts` — Outbound public URL validation, embedded-credential blocking, private/internal network blocking, streaming byte cap, redirect inspection, login/CAPTCHA detection
- `server/geminiService.ts` — Server-side Gemini 4 Hydrogen integration with per-request deadlines, Google Search grounding, structured campaign extraction, and comparison JSON validation
- `firestore.rules` — Cloud Firestore field-level schemas, ownership checks, email-verification gates, immutable field enforcement, and expanded earnings edit allowlist
- `src/utils/scoring.ts` — URL protocol sanitizer (`sanitizeHref`), normalized deduplication keys (`buildDedupKey`), deduplicated clip view aggregator (`computeUniqueTotalViews`), deadline parser (`parseDeadlineTimestamp`), rule-based payout calculator (`calculateRuleBasedPayout`), and personalized match scoring engine (`evaluateCampaignMatch`)
- `src/lib/firebase.ts`, `src/lib/firestoreService.ts`, `src/lib/apiClient.ts` — Auth & Firestore CRUD wrappers, non-crashing subscription error handling, cascade campaign deletion (`deleteSavedCampaignWithCascade`), earnings edit/view sync helpers, client-side `AbortController` timeouts, and safe non-JSON HTTP error handling
- `src/App.tsx`, `src/components/AuthGate.tsx`, `src/components/DashboardView.tsx`, `src/components/DiscoveryView.tsx`, `src/components/SourcesView.tsx`, `src/components/ImporterView.tsx`, `src/components/WorkspaceView.tsx`, `src/components/CampaignDetailModal.tsx`, `src/components/CompareView.tsx`, `src/components/EarningsView.tsx`, `src/components/PreferencesView.tsx` — React workspace modules, Auth redirect fallback & domain authorization diagnostics, hydration loading states, strict form validation, inline delete confirmations, and error feedback

## Issues Resolved

| Severity | Area | Finding | Fix Applied |
| :--- | :--- | :--- | :--- |
| Critical | Authentication / Vercel API Deployment | Deployed Vercel domain (`clipforge-pi-five.vercel.app`) encountered `auth/unauthorized-domain` on Google sign-in, and the Express `/api/*` backend had no Vercel serverless entry point or timeout/JSON error handling. `src/lib/apiClient.ts` also assumed every response was JSON and could hang indefinitely. | Refactored `server.ts` to export `createApiApp()` / default app for `api/index.ts` and added `vercel.json` routing (`/api/* -> /api`, SPA fallback), `withTimeout` guards in `server/geminiService.ts`, Express `400`/`413`/`504` JSON handlers, `AbortController` timeouts + safe text/JSON parsing in `apiClient.ts`, and `AuthGate.tsx` `getRedirectResult()` + `auth/unauthorized-domain` & `auth/popup-blocked` diagnostics with redirect fallback. Note: adding `clipforge-pi-five.vercel.app` to Firebase Console Authorized Domains remains a required project-owner console step. |
| High | Deduplication / Data Integrity | `buildDedupKey()` and `buildServerDedupKey()` accepted non-URL strings such as `"Not specified"` as URL keys, causing unrelated text, screenshot, and PDF imports without a URL to collide on the same deduplication key and overwrite one another. Quick Add in `WorkspaceView` also lacked duplicate detection. | Updated `buildDedupKey()` and `buildServerDedupKey()` to require a valid `http://` or `https://` hostname containing a domain dot (ignoring `"Not specified"`, `"Unknown"`, `"N/A"`, `"None"`, and `"manual"` prefixes), normalized tracking query parameters via `URLSearchParams`, ensured `ImporterView` validates URL inputs before fetch/submit, and blocked duplicate campaign creation in `WorkspaceView` Quick Add. |
| High | Clip Views, Earnings Editing & Deletion Integrity | Updating views in `Clip Submissions` left linked `EarningRecord.views` out of sync; `EarningsView` lacked inline edit support for logged records and hid `Payment Date` in the create form; deleting a saved campaign left orphaned `campaignAnalyses`, `campaignSubmissions`, `clipPerformance`, and `earnings` documents; `firestore.rules` blocked editing `clipTitle`, `platform`, or `submissionDate` on earnings. | Updated `firestore.rules` and deployed via `DeployRules` RPC, added `updateEarningRecord()`, `updateEarningViews()`, `deleteCampaignAnalysis()`, and `deleteSavedCampaignWithCascade()`, built inline earning editing and `computeUniqueTotalViews()` across `DashboardView` and `EarningsView`, and added inline delete confirmations in `EarningsView`, `WorkspaceView`, and `CampaignDetailModal`. |
| High | Frontend / Validation & Error Handling | Negative payouts/views in `CampaignDetailModal`, `WorkspaceView`, and `EarningsView` were either accepted or silently nulled; `WorkspaceView` `"Recently Updated"` sort returned `0`; `DashboardView` upcoming deadlines included `'Paid'` or expired items; `ImporterView` lacked `try/catch` around `FileReader`. | Added strict non-negative validation with visible error banners across `CampaignDetailModal`, `WorkspaceView`, `EarningsView`, and `PreferencesView`, fixed `WorkspaceView` `recent`/`deadline` sorting and dynamic custom niche filters, filtered `DashboardView` deadlines to non-paid future dates chronologically, and wrapped `FileReader` in `try/catch`. |
| Medium | Outbound Fetch & Payload Bounds | `server/urlFetcher.ts` buffered upstream bodies via `response.text()` before truncating and did not reject URLs with embedded `username:password@` credentials. `server/geminiService.ts` parsed comparison JSON without block extraction or fallback normalization, and `server.ts` left `existingDedupKeys` and comparison `campaigns` unbounded. | Blocked embedded URL credentials and pre-flight `Content-Length > 5MB` responses, added a 1.5MB streaming reader cap in `safeFetchPublicUrl()`, hardened `generateComparisonRecommendation()` with `extractJsonBlock` and safe parsing, and bounded `existingDedupKeys`/`existingSlugs` (`<= 500`) and comparison `campaigns` (`<= 4`) in `server.ts`. |

## Safeguards Verified

| Control | Verification | Status |
| :--- | :--- | :--- |
| Outbound URL Safety | `server/urlFetcher.ts` (`assertSafePublicUrl` rejects embedded credentials, non-HTTP(S) schemes, local/internal hostnames, private/loopback/metadata IPs on initial and redirect hops, plus 1.5MB streaming cap). | Verified |
| Backend Authentication & Upload Guards | `server.ts` enforces Firebase ID token verification + `email_verified === true` on every `/api/*` mutation route, explicit upload MIME allowlist, base64/array/string bounds, and JSON `400`/`413`/`504` responses. | Verified |
| Response Hardening | `server.ts` sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` without breaking iframe embedding. | Verified |
| Firestore Rules & Schema Validation | `npx eslint firestore.rules` passes cleanly and updated rules deployed via `DeployRules` RPC, enforcing default-deny, verified auth, strict ownership, relational campaign ownership checks, and bounded fields. | Verified |
| Secret Isolation | `GEMINI_API_KEY` stays strictly in `server/geminiService.ts`; zero secrets bundled into Vite client code (`dist/`). | Verified |
| Dependency Audit (`bun audit`) | Transitive advisories on `@grpc/grpc-js` (`firebase`/`firebase-admin`) affect gRPC mTLS server instances only. CLIPFORGE runs no gRPC server (`getAuth().verifyIdToken()` uses HTTPS REST/JWKS only), so the path is unreachable. | Assessed (Unreachable) |

---

## PoC Verification

### 1. Deduplication Key Isolation & View Deduplication (`buildDedupKey`, `computeUniqueTotalViews`)
1. Call `buildDedupKey("Not specified", "Creator A", "Podcast Clipping")` and `buildDedupKey("Not specified", "Creator B", "Gaming Bounty")`.
2. Both reject `"Not specified"` as a URL and resolve to distinct `text:creator-a-podcast-clipping` and `text:creator-b-gaming-bounty` keys while normalizing tracking parameters (`utm_*`, `ref`, `fbclid`, `gclid`) and `www.` prefixes on real URLs.
3. Call `computeUniqueTotalViews()` with mixed linked (`submissionId`) and unlinked records: linked `clipPerformance` and `earnings` rows deduplicate per `submissionId` via `Math.max` instead of double-counting or dropping disjoint unlinked clips.

### 2. Server Authentication, Error Mapping & Outbound Fetch Protection (`server.ts`, `api/index.ts`, `server/urlFetcher.ts`)
1. Import `api/index.ts` in Node: Express app exports without binding port `3000` in serverless mode.
2. Send unauthenticated and malformed-Bearer-token `POST` requests to `/api/discover`, `/api/analyze`, `/api/import/fetch-url`, `/api/verify-link`, and `/api/compare/recommend`: all return HTTP `401` before reaching Gemini or outbound fetchers. Send malformed JSON: returns HTTP `400` JSON.
3. Call `safeFetchPublicUrl()` with `http://127.0.0.1:3000/api/health`, `http://localhost:3000/`, `http://169.254.169.254/latest/meta-data/`, `https://user:pass@example.com/campaign`, and `ftp://example.com/file`: all reject prior to network connection.

### 3. Rule-Based Payout & Match Engine Verification (`src/utils/scoring.ts`)
1. Evaluate `calculateRuleBasedPayout()` against a campaign with `$2.00/1K`, `$25` flat bonus, `10,000` minimum view threshold, and `$150` remaining budget: `5,000` views yields `$0`, `20,000` views yields `$65`, and `200,000` views is capped at `$150`.
2. Evaluate `evaluateCampaignMatch()` with high advertised payout and missing budget/payment terms: returns an explicit `advertisedVsGuaranteedNote` warning and populated `missingInformation` list.

### 4. Clip View Sync, Earnings Edits & Cascade Deletion (`CampaignDetailModal.tsx`, `EarningsView.tsx`, `WorkspaceView.tsx`)
1. Updating tracked clip views syncs both `clipPerformance` and any linked `earnings` record sharing `submissionId`; editing an earning record syncs back to `clipPerformance`.
2. Deleting a saved campaign invokes `deleteSavedCampaignWithCascade()`, removing linked analyses, submissions, clip performance records, and earning rows so dashboards stay free of orphaned counts.

