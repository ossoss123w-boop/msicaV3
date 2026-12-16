# Security Specification & Red-Team Audit Spec (BY MONTA)

## 1. Data Invariants
1. **Owner-Only PII Isolation**: `/users/{userId}` stores account email/display info and is strictly readable/writable only when `request.auth.uid == userId` (`allow list: if false` on `/users`).
2. **Master Gate on Subcollections**: `/users/{userId}/playlists/{playlistId}` and `/users/{userId}/history/{entryId}` require the parent `/users/{userId}` document to exist on create/update (`exists(...)`) and match `ownerId == request.auth.uid`.
3. **Email Verification Gate**: All write operations (`create`, `update`, `delete`) mandate `request.auth.token.email_verified == true`.
4. **Immutable Ownership & Creation Time**: `uid`, `ownerId`, `id`, and `createdAt` can never be mutated after creation; `createdAt == request.time` on create and `updatedAt == request.time` on both create and update.
5. **Bounded Arrays & Strings (Denial-of-Wallet Guard)**: Path IDs must match `^[a-zA-Z0-9_\\-]+$` (<= 128 chars). Playlist `trackIds` and `tracks` arrays are strictly capped at `<= 200` elements with first-element type/size verification.
6. **Strict Keys**: Every entity enforces `hasAll(...)` + `hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on named action updates.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read on `/users/{uid}`**: `auth = null` -> DENIED.
2. **Cross-user get on `/users/victimUid`**: `auth.uid = attackerUid` -> DENIED.
3. **Collection list scraping on `/users`**: `auth.uid = validUser` -> DENIED (`allow list: if false`).
4. **Email spoofing without `email_verified`**: `auth = { uid: userId, token: { email: 'a@b.com', email_verified: false } }` -> DENIED on write.
5. **Ghost/shadow field injection on `UserProfile`**: `{ ...validProfile, isAdmin: true, role: 'admin' }` -> DENIED.
6. **UID spoofing in playlist create**: `/users/attacker/playlists/p1` with `ownerId: 'victim'` -> DENIED.
7. **Orphaned subcollection write without parent `/users/{uid}`**: creating playlist when `/users/{uid}` does not exist -> DENIED.
8. **ID poisoning (> 128 chars or invalid regex)**: doc ID `'../bad:id!'` or 500-char ID -> DENIED.
9. **Client-forged timestamp on create/update**: `createdAt: Timestamp(2020-01-01)` != `request.time` -> DENIED.
10. **Immutable field mutation on playlist update**: changing `ownerId` or `createdAt` during playlist rename -> DENIED.
11. **Oversized playlist array (> 200 items) or value poisoning**: `trackIds` length 201 or `tracks[0]` missing required fields / 1MB title string -> DENIED.
12. **Unscoped/cross-user history list or invalid engine enum**: `history` entry with `engine: 'hacked'` or listing `/users/victim/history` -> DENIED.
