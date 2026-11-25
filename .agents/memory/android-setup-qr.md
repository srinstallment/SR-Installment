---
name: Android provisioning QR security
description: Security constraints for assigning and consuming LockGuard enrollment tokens and provisioning QR codes.
---

Issue Android provisioning QR codes only for devices that are not yet enrolled or released. Assign each device one permanent HMAC-derived token, store only its hash, and reuse the same token on every QR view until successful enrollment consumes it. Do not apply a time-based expiry or offer general token regeneration. A separate recovery re-provision action is allowed only for an early-released device or an enrolled device with no check-in for at least 48 hours while its plan still has an unpaid balance; it must keep the plan, payments, and IMEI intact, clear stale credentials/queued commands, and advance a persisted token generation so the fresh token is distinct. On successful enrollment, atomically mark the device enrolled, bind any placeholder IMEI to the phone's submitted IMEI, clear the enrollment-token hash, and reject all subsequent use.

**Why:** An assigned setup code must remain stable until used, then be impossible to reuse for another phone. Deriving it from the stable server secret and device ID allows repeated QR display without storing plaintext.

**How to apply:** Keep QR issuance and recovery behind admin authentication. Derive initial tokens from the stable server secret and device ID; derive recovery tokens from the same secret, device ID, and incremented generation. Compare the submitted token's hash to the stored pending-device hash, then consume that hash in the same conditional update that marks enrollment complete. Support deriving prior expiry-based tokens only to preserve already-assigned legacy QR codes; never enforce their old expiry. Never issue a normal setup QR once a device is active, enrolled, or released.
