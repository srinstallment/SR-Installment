---
name: Android provisioning QR security
description: Security constraints for assigning and consuming LockGuard enrollment tokens and provisioning QR codes.
---

Issue Android provisioning QR codes only for devices that are not yet enrolled or released. Assign each device one permanent HMAC-derived token, store only its hash, and reuse the same token on every QR view until successful enrollment consumes it. Do not apply a time-based expiry or offer general token regeneration. A recovery reset is allowed for an early-released device with an unpaid balance, or immediately for an enrolled active device with an unpaid balance; retain the plan, payments, and IMEI, invalidate the old token and queued commands, and advance a persisted token generation. Keep the Setup QR visible while the device is pending re-enrollment. On successful enrollment, atomically mark the device enrolled, clear its re-provisioning state and enrollment-token hash, and reject subsequent use of that token.

**Why:** An assigned setup code must remain stable until used, then be impossible to reuse for another phone. Recovery must support shop resets without changing the financing record, while the user explicitly requested immediate resets for active unpaid phones.

**How to apply:** Keep QR issuance and recovery behind admin authentication. Derive initial tokens from the stable server secret and device ID; derive recovery tokens from the same secret, device ID, and incremented generation. Compare the submitted token's hash to the stored pending-device hash, then consume that hash in the same conditional update that marks enrollment complete. Support deriving prior expiry-based tokens only to preserve already-assigned legacy QR codes; never enforce their old expiry. Never issue a normal setup QR once a device is active, enrolled, or released; only the explicit reset path can create a new token for recovery.
