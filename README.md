# M-Pesa Express Checkout — hardened integration reference

## Start
1. `npm install`
2. Copy `.env.example` to `.env.local`; configure secrets and MongoDB Atlas **replica set**.
3. Set `APP_ORIGIN` to the exact checkout origin. Callback URL must be publicly reachable over HTTPS and include the same `MPESA_CALLBACK_TOKEN` configured in the environment.
4. `npm run dev` and visit `/checkout`.
5. Run `npm run build` before deployment.
6. Schedule authenticated GET `/api/internal/reconcile` with `Authorization: Bearer <CRON_SECRET>` at least once per minute using a trusted scheduler. Do not expose the secret in client code.

## Security and operational design
- Fixed-price server-side demo product, per-guest signed HttpOnly cookie, same-origin mutation checks, MongoDB rate limits, atomic active payment claim, no duplicate initiation while uncertain, authenticated status polling.
- Callback is **not** independently authenticated by Safaricom; query-string shared token is defense in depth, NOT a signature. Callback alone cannot mark an order paid. STK Query is used to confirm the checkout outcome and callback metadata must match amount, phone and receipt.
- `success` represents matched STK query + callback data, **not independently verified settlement**. For financial-grade fulfillment, reconcile receipt and amount against authoritative merchant transaction records/settlement, or use an official verification mechanism approved for your merchant account. Manual review is required when success metadata is missing or inconsistent.
- Recovery cron retries ambiguous statuses. A request that times out before a CheckoutRequestID is returned is sent to manual review rather than blindly retried.
- Use MongoDB Atlas/replica set for transactions. In production add structured audit logging, alerting, backups, WAF, secret rotation, privacy retention policies, and integration tests with your merchant credentials.
- This is a production-oriented **reference implementation**, not a guarantee of production readiness. Test with sandbox and actual merchant onboarding before going live.
- For a full storefront, replace the demo SKU and signed guest checkout session with your authenticated cart, server-calculated totals, inventory reservation and customer ownership checks.

## Key endpoints
`POST /api/orders`, `POST /api/mpesa/stk-push`, `POST /api/mpesa/callback`, `GET /api/mpesa/status/[paymentId]`, `GET /api/internal/reconcile`.
