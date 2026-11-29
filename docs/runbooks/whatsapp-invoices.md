# WhatsApp invoices (Meta WhatsApp Cloud API)

Admin → **Service applications** creates an application and its invoice. With the
settings below in the server `.env`, the invoice PDF is sent to the customer's
WhatsApp automatically (when "Send the invoice … now" is ticked, or with **Send on
WhatsApp** on the application page). Without them everything else works; the
WhatsApp buttons are disabled and staff can download the PDF or copy the customer link.

## How it works

1. The API sends an approved **message template** through the Cloud API
   (`POST https://graph.facebook.com/<version>/<phone-number-id>/messages`).
2. The template's header is a **document**: Meta downloads the PDF from
   `https://royconsultancy.in/api/v1/public/invoices/<random-token>/Invoice-<number>.pdf`.
   That link needs no login; the 43-character random token is the only key. It must be
   reachable from the internet, so automatic sending only works on the live site (not localhost).
3. The result (sent / failed and the error) is stored on the invoice and written to the audit log.

## One-time setup in Meta

1. Create or use a **Meta Business** account, then a **Meta app** (type Business) at
   developers.facebook.com and add the **WhatsApp** product.
2. Add the business phone number that will send invoices and verify it. It must not be
   registered in the normal WhatsApp / WhatsApp Business phone app at the same time.
3. Complete **business verification** and add a **payment method** in WhatsApp Manager
   (Meta charges per business-initiated "utility" message).
4. Create a **System User** (Business settings → Users → System users), give it the
   WhatsApp account with *Manage* access, and generate a **permanent access token** with
   the `whatsapp_business_messaging` and `whatsapp_business_management` permissions.
5. In WhatsApp Manager → **Message templates**, create:
   - Name: `invoice_issued` (or set `WHATSAPP_INVOICE_TEMPLATE`)
   - Category: **Utility**; Language: **English** (`en`, or set `WHATSAPP_TEMPLATE_LANGUAGE`)
   - Header: **Document**
   - Body, with exactly four variables in this order:

     ```
     Dear {{1}}, thank you for choosing Roy Consultancy. Please find attached invoice {{3}} for {{2}}. Amount payable: {{4}}.
     ```
     ({{1}} customer name, {{2}} service, {{3}} invoice number, {{4}} total such as ₹4,630.00.
     You may reword the text, but keep four variables with these meanings.)
   - Optional footer, e.g. `Roy Consultancy · advocate · corporate & tax`
   - Submit and wait until the status is **Active / Approved**.

## Server settings

Add to `/srv/www/royconsultancy.in/.env` on the VPS (never paste the token into chat or commit it):

```
WHATSAPP_ACCESS_TOKEN=<permanent system-user token>
WHATSAPP_PHONE_NUMBER_ID=<Phone number ID from WhatsApp Manager → API setup>
WHATSAPP_INVOICE_TEMPLATE=invoice_issued
WHATSAPP_TEMPLATE_LANGUAGE=en
WHATSAPP_API_VERSION=v23.0
```

`NEXT_PUBLIC_SITE_URL` must be `https://royconsultancy.in` (it builds the PDF link).
Then recreate the api container: `docker compose … up -d api` (same flags as a redeploy).

## Check it

- Admin → **Integrations** → WhatsApp Business → **Run health check** (reads the sending number's profile).
- Create a test application for your own number with "Send … now" ticked.
- If it fails, the application page shows Meta's error. Common ones:
  - `132001 template name does not exist` → name or language code differs from the approved template.
  - `132000 number of parameters does not match` → the template body must have exactly 4 variables and a Document header.
  - `131026 message undeliverable` → the number is not on WhatsApp.
  - `190` → the access token expired or was revoked; generate a new system-user token.

## Settings in the admin

- **Settings → Organisation**: address lines, phone, email and **GSTIN** print on every invoice
  (GSTIN only on invoices with GST).
- **Settings → Invoices**: payment details (bank / UPI) printed on unpaid invoices, footer note,
  default GST rate.
- **Settings → Reference numbering**: `APPLICATION` (APP-…) and `INVOICE` (INV-…) sequences,
  reset each financial year.
