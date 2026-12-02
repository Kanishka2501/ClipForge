# CLIPFORGE Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Strict Ownership**: Every private record (`users`, `userPreferences`, `campaignSources`, `savedCampaigns`, `campaignAnalyses`, `campaignSubmissions`, `clipPerformance`, `earnings`, `searchHistory`, `notifications`) belongs to a single verified Firebase Auth UID (`request.auth.uid`) and cannot be read, listed, updated, or deleted by any other user.
2. **PII Isolation**: User email addresses exist exclusively in `/users/{userId}` and are readable/writable only when `request.auth.uid == userId`.
3. **Public vs Private Separation**: `/discoveredCampaigns/{campaignId}` stores only public discovery metadata (`visibility == 'public'`), never private notes, earnings, or user emails, and requires `discoveredByUid == request.auth.uid` for mutations.
4. **Temporal & Identity Immutability**: `createdAt` and `userId` / `uid` / `discoveredByUid` are immutable after creation; `createdAt == request.time` on create and `updatedAt == request.time` on updates.
5. **Relational Integrity**: `campaignSubmissions`, `clipPerformance`, and `earnings` verify that the referenced `savedCampaignId` exists and is owned by `request.auth.uid`.
6. **Bounded Strings & Arrays**: All strings have explicit `.size()` bounds; all arrays have explicit `.size() <= MAX` bounds; all document IDs match `^[a-zA-Z0-9_-]+$` and `<= 128` chars.
7. **Email Verification**: All mutations require `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Any request without `request.auth != null`.
2. **Cross-Tenant Read**: User B calling `get` on `/savedCampaigns/{userA_doc}`.
3. **Blanket List Scraping**: User B calling `list` on `/earnings` without `where('userId', '==', userB_uid)`.
4. **UID Spoofing on Create**: User A creating `/savedCampaigns/{id}` with `userId: "userB_uid"`.
5. **Shadow Field Injection**: Creating `/campaignSources/{id}` with an undocumented ghost field `isAdmin: true`.
6. **Immutable Field Tampering**: Updating `/savedCampaigns/{id}` and mutating `createdAt` or `userId`.
7. **Client Timestamp Forgery**: Creating `/earnings/{id}` with a backdated `createdAt` instead of `serverTimestamp()`.
8. **ID Poisoning**: Writing to `/savedCampaigns/../../admin` or a 500-char document ID.
9. **Resource Exhaustion / Payload Bomb**: Writing a 50,000-char string into `campaignName` or 500 items into `niches`.
10. **Type Poisoning**: Updating `amount` in `/earnings/{id}` to a boolean or string instead of a number.
11. **Orphaned Submission/Earning**: Creating `/earnings/{id}` referencing a `savedCampaignId` owned by another user or non-existent.
12. **Unverified Email Mutation**: Calling write operations with `request.auth.token.email_verified == false`.
