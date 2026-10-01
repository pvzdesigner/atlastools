# ATLAS v8.36.11 — Stock Keys Activate on Bind

## Fix
- `/gerarkeylote` now creates inventory keys with `active = false` and `expires_at = NULL`.
- Pre-generated Zyro stock keys do not count as active licenses and do not consume their 30/90/365-day duration while waiting for a customer.
- When a customer links a stock key, ATLAS activates it, starts the duration countdown, links the Clerk user, and records `last_used_at`.
- Existing untouched stock keys from older batches are automatically repaired on the first database access after deployment: `active = false` and `expires_at = NULL`.
- Bound/sold keys are not touched by the repair.
- Normal `/gerarkey` licenses remain unchanged.
