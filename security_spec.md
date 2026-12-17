# Security Specification & TDD Plan — Passagem de Serviço IMPACTO MNT

## 1. Data Invariants
1. **Identity Integrity**: Every created `handovers`, `companies`, `mechanics`, `bases`, `publicHandoverSummaries`, and `auditLogs` document must have `createdByUid` or `actorUid` strictly equal to `request.auth.uid` (except unauthenticated form submissions locked to `createdByUid == "public_form"`), with `request.auth.token.email_verified == true` for authenticated writes.
2. **Privilege Escalation Prevention**: A standard user creating `users/{userId}` can only self-assign `role == "mecanico"` and `active == false` (unless `request.auth.token.email == "fteraoka.impacto@gmail.com"` with `email_verified == true`, who is bootstrapped as `"admin"`). Only an active `"admin"` can change `role` or `active` on any user profile.
3. **PII & Commercial Data Isolation**: User email addresses are stored exclusively in `/users/{userId}/private/{infoId}` and `/pendingInvites/{inviteId}`, readable only by the document owner or an active admin. Public continuity lookup reads `/publicHandoverSummaries` only (zero PII, zero hourly rates, zero internal approval metadata, excluding `REJEITADO` records).
4. **Approval Terminal Locking**: A newly created handover must have `approvalStatus == "PENDENTE"`. Only an active `"aprovador"` or `"admin"` can transition `approvalStatus` to `"APROVADO"` or `"REJEITADO"`. Once `"APROVADO"`, the creator cannot edit or delete the handover.
5. **Temporal Integrity**: `createdAt` and `updatedAt` are validated strictly against `request.time`. `createdAt` and `createdByUid` are immutable on update.
6. **Strict Payload Boundaries**: Every string field is bounded by `.size()` checks matching `firebase-blueprint.json`, IDs match `^[a-zA-Z0-9_\-]+$`, and `.keys().hasOnly(...)` rejects shadow/ghost fields.
7. **Time Sheet Payroll Corrections RBAC**: Only verified active users with role `"aprovador"` or `"admin"` can create, update, or delete `/timeSheetAdjustments/{adjustmentId}` documents. Standard mechanics (`role == "mecanico"`) and unauthenticated callers are strictly blocked from modifying Time Sheet corrections.

## 2. Dirty Dozen Payloads (Expected: PERMISSION_DENIED)
1. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create `/handovers/h1`.
2. **Self-Assigned Admin Role**: Non-admin user creates `/users/{uid}` with `role: "admin"`.
3. **Role Escalation Update**: Mechanic updates `/users/{uid}` changing `role` from `"mecanico"` to `"aprovador"`.
4. **Cross-User Profile Read (PII)**: Non-admin reads `/users/otherUid/private/info`.
5. **Spoofed Handover Creator**: Mechanic creates `/handovers/h2` with `createdByUid: "someoneElse"`.
6. **Pre-Approved Creation Bypass**: Mechanic creates `/handovers/h3` with `approvalStatus: "APROVADO"`.
7. **Shadow Ghost Field Injection**: Mechanic creates `/handovers/h4` with extra key `isVerified: true`.
8. **Self-Approval Update**: Mechanic updates their own `/handovers/h1` setting `approvalStatus: "APROVADO"`.
9. **Post-Approval Tampering**: Mechanic attempts to edit `durationMinutes` on a handover already marked `approvalStatus: "APROVADO"`.
10. **ID Poisoning**: User attempts write to `/handovers/invalid@id!with#chars` or 200-char ID.
11. **Backdated Timestamp**: User creates `/handovers/h5` with `createdAt` different from `request.time`.
12. **Audit Log Forgery**: Non-approver creates `/auditLogs/log1` with `action: "APROVADO"` or spoofed `actorUid`.
13. **Unauthorized Time Sheet Tampering**: Active mechanic (`role == "mecanico"`) attempts to create/update/delete `/timeSheetAdjustments/adj1`.
