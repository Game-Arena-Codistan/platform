# Campaign HE / NON HE and JazzCash MPIN scope

**Status:** Deferred / external — not blocking campaign Subs reporting on Game Arena.

## Decision

Game Arena campaign Subs and Admin attribution count **verified succeeded membership payments** only.

| Signal | Game Arena disposition |
|---|---|
| HE / NON HE classification | **Unavailable** until Payment Service publishes a stable contract and sample events. Daily/campaign APIs must not invent zeros. |
| JazzCash paywall visit | **Unavailable** in the current product BFF contract. |
| MPIN shown / submitted | **Out of scope forever for Game Arena capture.** Never collect, store, or email MPIN or full wallet secrets. |

## Follow-up owners

1. **Payment Service (Digisphere / Codistan jazzcash-service MR !4):** define optional telemetry fields (HE flag, paywall stage) without MPIN material.
2. **Product:** written waiver or acceptance once the provider contract lands; until then treat HE/MPIN as EXTERNAL in release evidence.
3. **Game Arena:** keep null/unavailable responses; do not block merge of campaign Subs reporting on this gap alone.

## Related

- Issue #203 requirements R17 / R18
- `docs/CAMPAIGN-ANALYTICS-CONTRACT.md` (when present on integrated branch)
- Admin hygiene for omitting erroneous rows: `POST /v1/admin/reports/campaign-attribution/hygiene`
