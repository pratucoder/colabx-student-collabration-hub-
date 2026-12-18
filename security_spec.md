# CampusConnect Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` must belong to `request.auth.uid == userId` on creation and update (unless admin), and `verificationStatus` on self-create is strictly `'pending'`.
2. PII fields (`email`, `prnNumber`) are isolated in `/users/{userId}/private/{docId}` (`docId == 'account'`) and are readable/writable only by the owning user or an admin.
3. `/verifications/{userId}` records require `userId == request.auth.uid`, an existing `/users/{userId}` profile, and self-created/resubmitted status must be `'pending'` (only admins may transition status to `'approved'` or `'rejected'`).
4. All timestamp fields (`createdAt`, `updatedAt`) must equal `request.time` on create, and `createdAt`/`uid`/`userId` are immutable on update.
5. No blanket `allow list` or `allow read` on PII or verification collections; list queries must match `resource.data.uid == request.auth.uid` or `resource.data.userId == request.auth.uid` (or `isAdmin()`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated write to `/users/attacker` -> `PERMISSION_DENIED`.
2. Identity spoofing: user A creates `/users/userB` with `uid: "userB"` -> `PERMISSION_DENIED`.
3. Self-verification privilege escalation: user creates `/users/userA` with `verificationStatus: "approved"` -> `PERMISSION_DENIED`.
4. Shadow field injection: user creates `/users/userA` with extra field `role: "admin"` -> `PERMISSION_DENIED`.
5. Oversized ID poisoning: document ID > 128 chars or containing invalid characters (`user$123`) -> `PERMISSION_DENIED`.
6. Oversized string DoS: `fullName` > 120 chars -> `PERMISSION_DENIED`.
7. Client timestamp forgery: `createdAt` set to past/future client timestamp instead of `request.serverTimestamp()` -> `PERMISSION_DENIED`.
8. PII read leak: user B reads `/users/userA/private/account` -> `PERMISSION_DENIED`.
9. Verification state shortcutting: user A updates `/verifications/userA` setting `status: "approved"` -> `PERMISSION_DENIED`.
10. Orphaned verification: user A creates `/verifications/userA` when `/users/userA` does not exist -> `PERMISSION_DENIED`.
11. Immutable field mutation: user A updates `uid` or `createdAt` on `/users/userA` -> `PERMISSION_DENIED`.
12. Unscoped list scraping: user A lists `/verifications` without `userId == request.auth.uid` filter -> `PERMISSION_DENIED`.
