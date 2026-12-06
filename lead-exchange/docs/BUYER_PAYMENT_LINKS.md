# Buyer payment links and recording packages

How a buyer pays for a prepaid pack and how credits get onto their account. Agreed by Fabien on 6 December 2026.

**The rule:** one Tide payment link per buyer, per pack, made only once the buyer has agreed that pack. Tide links can only be paid once, so a link is never shared between buyers and is spent once paid. Credits are added only when Fabien has checked the payment in Tide by hand and recorded the package in Admin. A payment arriving, or someone clicking a link, never adds credits on its own.

## 1. Agree the pack
Agree the pack size, price and lead type with the buyer (by email or on the onboarding call). Use the buyer's agreed price, not a list price. Examples from December 2026:

| Buyer | Pack | Price |
|---|---|---|
| We Fix Roofs Limited (HLX-BYR-000003) | 5 spray foam removal leads | £400 (£80 each) |
| New buyer, standard | 5 verified enquiries | £425 (£85 each) |
| New buyer, exclusive (e.g. Ra Solar) | 5 exclusive verified enquiries | £600 (£120 each) |

## 2. Create the link in Tide
Tide: **Sell › Payment links**. Create a new link (or duplicate an old one, see the warning below).

- **Amount:** the agreed pack price, fixed, in GBP.
- **Customer:** optional. Leave it empty unless you want Tide to email the buyer the request itself; the description below is what identifies them.
- **Description:** start with the buyer's name and HLX reference, then the pack. For example:
  `We Fix Roofs Limited (HLX-BYR-000003): Halo Lead Exchange prepaid pack of 5 verified enquiries at £80 each. Credits are added once we've confirmed your payment.`

**If you duplicate an old link,** check both the amount and the description before sending. A duplicate may carry over an old link's text or price (for example a Solar & Battery appointment pack at £125 per lead).

Open the link in a private window and check the amount and description are right. Don't pay it.

## 3. Send it
- **New buyer:** save the link in Admin › Buyer Applications › the buyer › **Starter pack and payment link** (leads, amount, link) **before** activating them. Their "You're live" email includes it automatically, and the reminder follows 3 days later if no package is recorded.
- **Existing buyer topping up:** send it in an email to the buyer.

## 4. Check the payment
In Tide, **Sell › Activity**, find the payment with status **PAID**. Check the **gross** amount matches the pack price exactly, and that the customer and description match the buyer.

The amount that lands in the account is lower because of the card fee (1.5% + 9p on the current Tide plan, December 2026; it varies by payment method). Roughly:

| Pack price | Lands in the account (approx.) |
|---|---|
| £400 | £393.91 |
| £425 | £418.54 |
| £600 | £590.91 |

Record the **gross** price in Admin, not the amount that landed.

## 5. Record the package
Admin › **Credits** › Record a package:
- **Buyer:** the buyer who paid.
- **Amount paid:** the gross pack price.
- **Leads included** and **lead type:** as agreed.
- **Tide transaction reference:** the reference shown on the PAID payment in Sell › Activity.
- **Date paid:** the payment date.

The buyer then gets the "Credits added" email automatically, with their credits and expiry date (six months).

## 6. Tidy up
Once a link has been paid, or if the buyer changes their mind, deactivate it in Tide so it can't be paid again by mistake. Every few weeks, look through Sell › Activity for old unpaid links and deactivate any that shouldn't still be out there.
