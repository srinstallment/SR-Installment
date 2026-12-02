---
name: Location reporting consent
description: Consent and collection boundaries for LockGuard device location reporting.
---

While any installment remains unpaid, location sharing is required and customers cannot turn it off. Use only the latest available location during agent check-ins, not continuous tracking. Once the plan is fully paid, sharing may be turned off; clear saved coordinates when sharing stops or the device is released.

**Why:** The user corrected the prior implementation: location sharing must remain enforced until all installments are paid.

**How to apply:** Determine payoff from server installment records, enforce sharing consistently on the phone and server until payoff, disclose this in the device-management UI, avoid continuous location listeners, and stop reporting after payoff/release.
