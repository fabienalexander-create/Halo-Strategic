# Claude Browser brief: Meta → Lead Exchange → TextMagic setup

Goal: a spray foam Meta Instant Form lead reaches Lead Exchange (LX), and LX sends the homeowner one follow-up text through Make and TextMagic.

## Rules for the whole brief
- Stop at the end of each phase and report back. Don't start the next phase without Fabien's go.
- Text only Fabien's own mobile. No real homeowner or buyer is texted at any point.
- Never paste secret values into chat or a report. Say "set" or "not set".
- Don't edit, pause or delete the existing Meta → LX intake scenario. Only check it.
- Never turn on `SMS_VERIFICATION_ENABLED` or `META_FOLLOW_UP_SMS_ENABLED` before Phase 3.
- Build every new Make scenario **inactive** (scheduling OFF).

---

## Phase 1: Make and TextMagic (no changes to Lead Exchange)

### 1. Check the existing Meta intake
In Make, find the scenario that sends Meta Instant Form leads to
`https://halostrategic.com/leads-exchange/api/integrations/meta-homeowner-leads`.

Report:
- its name;
- whether it's ON;
- which Facebook page or form it watches;
- the time and HTTP status of the last 3 runs (we want 2xx);
- the `industry_slug` value it sends. It must be `spray_foam_removal`.

### 2. TextMagic
Report:
- the sender number, which must be a UK number that can receive replies (say if it can't);
- the account balance;
- the current callback URLs for inbound messages and delivery receipts.

Change nothing yet.

### 3. Create four secrets
Generate four random values. Store them in Make's keychain or a password manager. Never put them in chat.
- `MAKE_SMS_OUT_SECRET`: 32+ random characters
- `SMS_INBOUND_SECRET`: 32+ random characters
- `SMS_SENDER_SECRET`: 32+ random characters
- `SMS_LINK_ENCRYPTION_KEY`: exactly 32 random bytes, base64, i.e. the output of `openssl rand -base64 32` (44 characters ending `=`)

### 4. Build scenario "HLX SMS out" (inactive)
1. **Custom webhook.** Turn on "Get request headers" and the raw body. Note the webhook URL.
2. **Verify the request before anything else.**
   - `x-halo-signature` must equal the hex HMAC-SHA256 of `{x-halo-timestamp}.{raw body}`, keyed with `MAKE_SMS_OUT_SECRET`.
   - `x-halo-timestamp` (unix seconds) must be within 300 seconds of now.
   - If either check fails, add a Webhook response with status 401 and stop.
3. **TextMagic "Send a message".**
   - To: `to`. Text: `text`, exactly as received.
   - Never edit, shorten or add to the text.
   - From: the reply-capable UK number.
4. **Webhook response.**
   - Status 200, body `{"message_id": "<TextMagic messageId>"}`.
   - Use the message id that TextMagic's delivery receipts will quote, not the session or bulk id.
   - Any other reply means "not sent", and LX will retry.

There is no other logic in Make: no quiet hours, limits, STOP handling or retries. LX does all of that.

### 5. Build scenario "HLX SMS in" (inactive)
1. Custom webhook receives TextMagic's inbound-message callback.
2. HTTP POST to `https://halostrategic.com/leads-exchange/api/webhooks/sms/inbound`.
   - Header `x-halo-sms-secret: <SMS_INBOUND_SECRET>`, Content-Type `application/json`.
   - Body `{"from": <sender>, "text": <text>, "message_id": <id>}`.

### 6. Build scenario "HLX SMS delivery" (inactive)
1. Custom webhook receives TextMagic's delivery-receipt callback.
2. HTTP POST to `https://halostrategic.com/leads-exchange/api/webhooks/sms/delivery`.
   - Same header as "HLX SMS in".
   - Body `{"message_id": <message id>, "status": <status>}`.
   - LX accepts `d`/`delivered` as delivered, and `f`, `u`, `r`, `failed`, `undelivered`, `rejected` or `expired` as failed. It ignores anything else.

### 7. Phase 1 test (Fabien's mobile only)
- In "HLX SMS out", use "Run this module only" on the TextMagic module. Send to Fabien's mobile: `Halo Strategic test. Please ignore.`
- Fabien replies `hello`. Confirm TextMagic received the reply.

### Phase 1 report
- [ ] Meta intake scenario: name, ON/OFF, last 3 runs, `industry_slug`
- [ ] TextMagic: sender number, can receive replies (yes/no), balance, current callbacks
- [ ] "HLX SMS out", "HLX SMS in" and "HLX SMS delivery" built and inactive, with their 3 webhook URLs
- [ ] Test text received on Fabien's mobile (yes/no), and TextMagic logged the reply (yes/no)
- [ ] 4 secrets created and stored (say where, not the values)

**STOP. Report to Fabien.**

---

## Phase 2: wiring (after Fabien's go; still sends nothing)

### 1. Netlify
Site: Lead Exchange (f4fd8664…). Go to Environment variables. Set these for the **Production** context only:
- `MAKE_SMS_OUT_WEBHOOK_URL`: the "HLX SMS out" webhook URL
- `MAKE_SMS_OUT_SECRET`
- `SMS_INBOUND_SECRET`
- `SMS_SENDER_SECRET`
- `SMS_LINK_ENCRYPTION_KEY`

Do **NOT** set `SMS_VERIFICATION_ENABLED` or `META_FOLLOW_UP_SMS_ENABLED`.

### 2. TextMagic
Point the inbound callback at the "HLX SMS in" webhook and the delivery callback at the "HLX SMS delivery" webhook. Note the old values first, so they can be restored.

### 3. Make
Turn ON "HLX SMS out", "HLX SMS in" and "HLX SMS delivery". These are safe to have on: LX sends nothing while its switches are off.

### 4. Redeploy
Trigger a production deploy (Deploys → Trigger deploy → Deploy site) so the new variables load. Report whether it reaches **Published**. Netlify recently stopped building, so if it fails or stalls, report the error and stop.

### 5. Report
- every variable listed as set or not set (no values);
- the old and new TextMagic callbacks;
- deploy ID and status.

**STOP. Report to Fabien.**

---

## Phase 3: end-to-end test (only after Fabien explicitly says "go Phase 3")

Do this between 08:00 and 20:00 UK time. Outside those hours, LX holds the text until 08:00.

Warning for Fabien: while `SMS_VERIFICATION_ENABLED` is on, a real **solar website** enquiry would also get the approved "reply YES to verify" text. Keep the window to about 15 minutes.

1. In Netlify (Production), set `SMS_VERIFICATION_ENABLED=true` and `META_FOLLOW_UP_SMS_ENABLED=true`. Trigger a deploy and wait for **Published**.
2. Use Meta's Lead Ads Testing Tool (developers.facebook.com/tools/lead-ads-testing) on the spray foam Instant Form. Submit a test lead:
   - name: "HLX SMS TEST";
   - Fabien's mobile and email;
   - postcode in a covered area.
3. Expect, within about 2 minutes:
   - the lead appears in LX admin › Leads as qualification pending;
   - Fabien's phone gets: "Halo Strategic: thanks for your spray foam removal enquiry. Please complete your details here: [link] If an installer covers your area, they may contact you directly. Reply STOP to opt out."
4. In Make, confirm:
   - "HLX SMS out" ran with a 200 response;
   - "HLX SMS delivery" ran and LX answered `{"updated":1}`.
5. Open the link on the phone. Check the completion page loads, but **don't submit it**.
6. Last, Fabien replies `STOP`. Confirm "HLX SMS in" ran and LX answered 200. (This blocks Fabien's number from future LX texts. That's expected and can be cleared later.)
7. **Switch off.** Remove or unset `SMS_VERIFICATION_ENABLED` and `META_FOLLOW_UP_SMS_ENABLED`, trigger a deploy and wait for **Published**. Leave the Make scenarios on.
8. In LX admin, mark the test lead as a test, or close it, so it's never allocated.

### Phase 3 report
- [ ] Test lead showed in LX (time)
- [ ] Text received (time, and the exact wording seen)
- [ ] SMS out = 200; delivery = updated 1
- [ ] Link page opened
- [ ] STOP handled (200)
- [ ] Both switches OFF again, and the deploy published
- [ ] Test lead closed or marked as a test
