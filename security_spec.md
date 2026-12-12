# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. Every document under `/users/{userId}`, `/users/{userId}/tasks/{taskId}`, and `/users/{userId}/reminderStates/{reminderId}` is strictly isolated to `request.auth.uid == userId` with verified email (`request.auth.token.email_verified == true`).
2. `ownerId` and `createdAt` are immutable once written; `createdAt == request.time` on create and `updatedAt == request.time` on all writes.
3. Subcollection writes require the parent `/users/{userId}` document to exist (Master Gate).
4. All IDs (`userId`, `taskId`, `reminderId`, `ownerId`) match `^[a-zA-Z0-9_\-]+$` with max length 128.
5. Task strings, optional date/time fields (`dueDate`, `dueTime`, `reminderTime`), photo metadata (`photoKey`, `photoMime`, `photoUrl`), and `subtasks` array (`size <= 50`) enforce explicit type and size constraints matching `firebase-blueprint.json`.
6. User settings (`darkMode` bool, `soundEnabled` bool, `sortBy` in `['dueDate', 'priority']`) reside exclusively on `/users/{userId}` with strict `affectedKeys().hasOnly(...)` update branches.

## 2. The "Dirty Dozen" Payloads
1. **Unauthenticated read/write**: `request.auth == null` reading `/users/u1/tasks/t1` -> `PERMISSION_DENIED`.
2. **Unverified email token**: `request.auth.token.email_verified == false` creating a task -> `PERMISSION_DENIED`.
3. **Cross-user read/list**: User `u2` listing `/users/u1/tasks` -> `PERMISSION_DENIED`.
4. **Owner ID spoofing**: User `u1` creating `/users/u1/tasks/t1` with `ownerId: "u2"` -> `PERMISSION_DENIED`.
5. **Shadow/ghost field on create**: Creating a task with `{ ..., isAdmin: true }` -> `PERMISSION_DENIED`.
6. **Shadow/ghost field on update**: Updating a task with `{ status: "done", secretRole: "admin" }` -> `PERMISSION_DENIED`.
7. **Orphaned subcollection write**: Creating `/users/u1/tasks/t1` before `/users/u1` exists -> `PERMISSION_DENIED`.
8. **ID poisoning**: Document ID exceeding 128 chars or containing invalid symbols (`../etc`) -> `PERMISSION_DENIED`.
9. **Value / size poisoning**: `title` empty `""`, `title` > 300 chars, or `notes` > 4000 chars -> `PERMISSION_DENIED`.
10. **Array overflow / malformed element**: `subtasks` exceeding 50 items or invalid element type -> `PERMISSION_DENIED`.
11. **Immutable field mutation**: Updating `createdAt` or `ownerId` on an existing task -> `PERMISSION_DENIED`.
12. **Client-forged timestamp / terminal snooze violation**: Writing `updatedAt` with client clock instead of `request.time`, or writing `action: "snoozed"` without positive `snoozedUntilMs` -> `PERMISSION_DENIED`.
