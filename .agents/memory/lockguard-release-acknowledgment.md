---
name: LockGuard release acknowledgment
description: Reliability constraint for remote LockGuard release after removing Android Device Owner.
---

When remotely releasing a LockGuard device, persist a scheduled server-acknowledgment retry before clearing Android Device Owner. Device Owner removal can close the app before the release result reaches the server; the device must remain queued until that acknowledgment is confirmed.

Keep admin-initiated early release available when installments remain unpaid; releasing device controls must not mark those installments paid or erase the balance. The user also says early release is useful when a device needs a hardware wipe.

**Why:** The user observed the app closing during manual check-in while the admin stayed at “Release Queued.” A later acknowledgment is needed to mark the device Released and clear its server enrollment. The user also identified hardware wipe as a reason to keep admin early release available.

**How to apply:** Keep a durable retry path for both command-driven and manual check-ins; if acknowledgment fails, retry rather than marking the worker complete. Do not mark Released server-side before Android reports successful local removal. Preserve the admin early-release override and its unpaid balance.
