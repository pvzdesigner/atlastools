# ATLAS v8.36.9 — Zyro Checkout + Auto Key

## Checkout
- BASIC → https://zyrocheckout.com/checkout/checkout-atlas-basic
- PRO → https://zyrocheckout.com/checkout/atlas-pro
- TITAN → https://zyrocheckout.com/checkout/checkout-atlas-titan1

## Automatic key delivery
The checkout buttons now point directly to the three Zyro products. The backend also includes a Zyro webhook endpoint at `/api/payments/zyro/webhook` and a confirmation page at `/checkout/success`.

After Zyro confirms a paid event, the backend maps the product to BASIC/PRO/TITAN, creates a 30-day key, stores it encrypted in `atlas_sales`, and the confirmation page can reveal it after matching order + customer email.

## Required external configuration
Because the public Zyro checkout pages did not expose a documented webhook contract during implementation, the exact Zyro webhook event/payload still needs to be connected in the Zyro dashboard. If Zyro supports a webhook secret, set `ZYRO_WEBHOOK_SECRET` in Vercel and configure the same value on the webhook. Configure the success/return URL to `/checkout/success` if Zyro provides that option.
