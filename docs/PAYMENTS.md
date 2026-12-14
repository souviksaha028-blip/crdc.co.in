# Payments (Razorpay)

CRDC takes payments for consultations, artworks bought online, quotation deposits and balances, and course registrations through **Razorpay**. Card, UPI, netbanking and wallet details are entered only in Razorpay's own checkout window; this site never receives or stores them.

## How a payment is confirmed

1. The customer chooses what to pay for. The browser sends only *what* (service and time, artwork, quotation, course), never an amount.
2. `payments-create` (Edge Function) works out the price from the database (special price, discount, deposit), **holds** the slot or artwork for a few minutes so nobody else can take it, and creates a Razorpay order for that amount.
3. Razorpay Checkout opens. When it finishes, the browser sends Razorpay's response to `payments-verify`.
4. `payments-verify` checks the HMAC signature with the key secret, then **fetches the payment from Razorpay** and checks that its order, amount and currency match. Only if the payment is *captured* does it mark the payment paid, confirm the booking, order or registration, create the invoice and send the email.
5. `razorpay-webhook` does the same independently when Razorpay notifies it, so a payment is still confirmed if the customer closed the window before step 4.

The site shows "confirmed" only when step 4 or 5 has succeeded. If the bank is slow, the customer sees "payment processing" and receives an email once it is confirmed. If a payment arrives after its hold expired and the slot was taken by someone else, it is refunded automatically and the customer is told.

## Setting up

### 1. Keys

Razorpay Dashboard → **Account & Settings → API Keys → Generate key**. Start in **Test mode**.

- **Key Id** (`rzp_test_…`): public. Put it in `js/config.js` as `RAZORPAY_KEY_ID` **and** set it as an Edge Function secret.
- **Key Secret**: secret. Only as an Edge Function secret, never in any website file.

```bash
supabase secrets set RAZORPAY_KEY_ID=rzp_test_xxx RAZORPAY_KEY_SECRET=xxx
```

### 2. Webhook

Razorpay Dashboard → **Account & Settings → Webhooks → Add new webhook**:

- **Webhook URL:** `https://<project-ref>.supabase.co/functions/v1/razorpay-webhook`
- **Secret:** a long random string. Set the same value as `RAZORPAY_WEBHOOK_SECRET`:

  ```bash
  supabase secrets set RAZORPAY_WEBHOOK_SECRET=the-same-string
  ```

- **Active events:** `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`

Test mode and live mode have separate webhooks; create one in each.

### 3. Payment capture

In **Account & Settings → Payment capture**, choose automatic capture. (If a payment is only *authorised*, `payments-verify` captures it itself.)

### 4. Test

In test mode, pay with Razorpay's test cards or test UPI ID (listed in Razorpay's documentation under *Test card details*). Check that:

- the booking shows as confirmed in *My account* and in *Admin → Bookings*;
- the invoice opens and prints;
- a refund from *Admin → Bookings* appears in the Razorpay dashboard.

### 5. Going live

1. Complete Razorpay's KYC and activate the account.
2. Generate **live** keys and create the live-mode webhook.
3. Replace `RAZORPAY_KEY_ID` in `js/config.js` and in the secrets, and `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` in the secrets.
4. Make one small real payment and refund it.

## Refunds and cancellations

- **Customer cancels** inside the cancellation window (*Admin → Calendar → Booking rules*): the booking is cancelled and either refunded automatically or marked *refund due* for you to approve, depending on the *Automatic refunds* setting.
- **Admin refund**: from a booking or order, full or partial. It is sent to Razorpay and recorded against the payment.
- Refunds take Razorpay's usual 5–7 working days to reach the customer.

## Prices

- Consultation prices, special prices, discounts and deposits are set in *Admin → Services & pricing*.
- Artwork prices are set per work. Only works with **fixed price** and **available** can be bought online.
- **Commissions and custom materials are never priced automatically.** You send a quotation from *Admin → Requests & quotes*; the customer pays the deposit and then the balance against that quotation.
- Amounts are stored in paise (₹1 = 100 paise) to avoid rounding errors.

## GST

Invoices show the GSTIN entered in *Admin → Settings → Site & contact* when one is set. Tax is not added on top of prices automatically: enter prices inclusive of any applicable tax, or confirm the treatment with your accountant before going live.
