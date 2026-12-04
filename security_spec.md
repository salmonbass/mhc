# Firestore Security Specification (Kiroku)

## 1. Data Invariants
- Every `/users/{userId}` document belongs exclusively to `request.auth.uid == userId` with verified email (`request.auth.token.email_verified == true`).
- Every `/users/{userId}/watchlist/{animeId}` subcollection document satisfies the Master Gate (`exists(/databases/$(database)/documents/users/$(userId))` or strict `userId == request.auth.uid` + verified email + `ownerId == userId`), where `animeId` matches `^[0-9]+$` and equals stringified `anilistId`.
- `createdAt` is strictly `request.time` on creation and immutable on update. `updatedAt` is strictly `request.time` on both creation and update.
- `ownerId` and `anilistId` are immutable once created.
- All string fields enforce `.size()` bounds; `genres` enforces `size() <= 10` and `collections` enforces `size() <= 10` with non-empty strings up to 40 chars, validating element type when non-empty.
- User preferences enforce `preferredQuality in ['auto', '1080p', '720p', '480p']` and boolean checks on `autoCleanOffline`, `autoPreloadNext`, and `autoSkipIntro`.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read/write to `/users/u1/watchlist/21` -> PERMISSION_DENIED
2. Cross-user read/write by `u2` to `/users/u1/watchlist/21` -> PERMISSION_DENIED
3. Unverified email (`email_verified: false`) write to `/users/u1/watchlist/21` -> PERMISSION_DENIED
4. Shadow field injection (`{ ..., isAdmin: true }`) on create or update -> PERMISSION_DENIED
5. Spoofed `ownerId` (`ownerId: "u2"` inside `/users/u1/watchlist/21`) -> PERMISSION_DENIED
6. Oversized `animeId` path (`"a".repeat(200)`) or non-numeric ID -> PERMISSION_DENIED
7. Oversized `notes` string (> 1000 chars) -> PERMISSION_DENIED
8. Client-spoofed `createdAt` or `updatedAt` timestamp != `request.time` -> PERMISSION_DENIED
9. Mutating immutable `ownerId` or `anilistId` or `createdAt` on update -> PERMISSION_DENIED
10. Unbounded `genres` or `collections` array (15 items) -> PERMISSION_DENIED
11. Invalid `watchStatus` enum (`"hacked"`), invalid `preferredQuality`, or `rating` out of bounds (`99`) -> PERMISSION_DENIED
12. Collection-wide `list` scraping across `/users` -> PERMISSION_DENIED
