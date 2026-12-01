import Link from 'next/link';
import RoofingIllustration from '../components/RoofingIllustration';
import Reveal from '../components/Reveal';
import { indexablePage } from '../../lib/seo';

// Organic search page for roofing lead buyers (rebuilt 2026-12-02, approved by Fabien).
// Copy rules for this page, so later edits keep it honest:
//   - No prices, ranges or "from" figures until Fabien approves commercial terms.
//   - Geography-neutral: no claim of coverage in any area, and no claim that roofing leads are
//     available now. Coverage is confirmed on the onboarding call. This must stay consistent
//     with /become-a-buyer, which says roofing is not yet open to new buyers.
//   - Replacement terms must match the published /lead-replacement-policy (currently five
//     calendar days, v2026-11-26-v1.1).
//   - No em or en dashes (house style).

const REGISTER_HREF = '/become-a-buyer/register-interest?utm_source=organic&utm_campaign=roofing-page';
const APPLY_HREF = '/become-a-buyer/apply?utm_source=organic&utm_campaign=roofing-page';
const h2 = { fontSize: '1.5rem', marginBottom: 16 } as const;
const link = { color: 'var(--bronze)' } as const;

export const metadata = indexablePage({
  path: '/roofing',
  title: 'Buy Roofing Leads UK: Pay Per Lead | Halo Lead Exchange',
  description:
    'Roofing leads for UK roofers. Homeowner repair and replacement enquiries, checked against agreed criteria, previewed before you pay and matched to your territory.',
});

export default function RoofingPage() {
  return (
    <>
      <Reveal />
      <section className="hero hero-split">
        <div className="container hero-grid">
          <div className="hero-copy">
            <div className="eyebrow">Roofing leads, UK</div>
            <h1>Roofing leads for UK roofers, checked before you pay.</h1>
            <p className="lead">
              Homeowner enquiries for roof repairs and replacements, qualified against criteria agreed
              with you. You see a redacted preview first and pay only for the leads you accept.
            </p>
            <div className="hero-actions">
              <Link href={REGISTER_HREF} className="btn btn-bronze">
                Register Your Interest
              </Link>
            </div>
            <p className="form-note" style={{ marginTop: 12 }}>
              We&rsquo;re building roofing buyer coverage now. Whether we can supply your area is
              confirmed on your onboarding call.
            </p>
          </div>
          <div className="hero-art" data-reveal>
            <RoofingIllustration />
          </div>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">What a Roofing Lead Includes</div>
          <h2 style={h2}>The details you need to judge the job.</h2>
          <p>
            Every roofing enquiry is checked before it is offered to anyone. Depending on the criteria
            agreed with you, a lead can include:
          </p>
          <ul style={{ color: 'var(--slate)', paddingLeft: 20 }}>
            <li>Homeowner status, property type and postcode</li>
            <li>The work needed: a repair, a partial replacement or a full replacement</li>
            <li>Roof type, where the homeowner knows it</li>
            <li>Urgency, for example an active leak or simply getting prices</li>
            <li>The homeowner&rsquo;s own description of the problem</li>
            <li>When they want the work done</li>
          </ul>
          <p>
            Each answer is recorded as confirmed by the homeowner, estimated, or unknown, and nothing
            uncertain is presented to you as confirmed. The homeowner has also agreed to their details
            being shared with a suitable roofing business before the enquiry is offered.
          </p>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">How Buying Works</div>
          <h2 style={h2}>Preview first, then decide.</h2>
          <p>
            When a roofing enquiry matches your criteria, you receive an offer with a redacted preview:
            the general location, property type, qualification summary and price. It is enough to judge
            whether the job is worth pursuing, but not enough to identify or contact the homeowner.
          </p>
          <p>
            You can accept it, decline it, or let the reservation expire. If you accept, a payment
            request is issued for that lead, unless it is covered by a package agreed with you. Payment
            is verified before anything is released, and then the homeowner&rsquo;s full contact
            details are delivered to you. See{' '}
            <Link href="/how-it-works" style={link}>
              how the Lead Exchange works
            </Link>{' '}
            for every step.
          </p>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">Exclusive or Shared</div>
          <h2 style={h2}>Set in your agreement, never assumed.</h2>
          <p>
            We don&rsquo;t claim every roofing lead is exclusive. Whether a lead goes to you alone or
            is shared is agreed with you and written into your buyer agreement. If you want to weigh the
            two models first, our guide to{' '}
            <a href="https://halostrategic.com/lead-guides/exclusive-vs-shared-leads" style={link}>
              exclusive vs shared leads
            </a>{' '}
            sets out what you are paying for with each.
          </p>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">Coverage</div>
          <h2 style={h2}>Only enquiries inside your territory.</h2>
          <p>
            Roofing enquiries are not broadcast to every buyer. Each one is matched on the service, on
            whether the homeowner&rsquo;s postcode falls inside your approved territory, on the volume
            of work you have told us you can take on, and on the terms of your agreement.
          </p>
          <p>
            You tell us the areas you cover when you apply. We&rsquo;re still building roofing buyer
            coverage, so we confirm on your onboarding call whether we can supply your area before
            anything is activated.
          </p>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">Lead Replacement</div>
          <h2 style={h2}>If a lead doesn&rsquo;t meet the criteria.</h2>
          <p>
            Under our{' '}
            <Link href="/lead-replacement-policy" style={link}>
              Lead Replacement Policy
            </Link>
            , you can request a replacement within five calendar days of receiving the full lead details
            where the lead is demonstrably invalid: a disconnected or wrong number, a person who never made
            the enquiry, no genuine interest in roofing work, the wrong service, or a duplicate. Requests
            are reviewed against reasonable evidence.
          </p>
          <p>
            A homeowner who doesn&rsquo;t answer, changes their mind or chooses another roofer is not,
            on its own, grounds for a replacement. The Lead Exchange supplies homeowner opportunities, not
            guaranteed appointments or jobs.
          </p>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">Why Halo</div>
          <h2 style={h2}>Built on real numbers, not a pitch.</h2>
          <p>
            Halo&rsquo;s founder ran paid-social lead generation across solar, conservatory roofs,
            kitchens, double glazing and other home-improvement trades for six years. Real, documented
            figures from that work (UK market):
          </p>
          <div className="disclaimer-box" style={{ marginTop: 16 }}>
            <ul className="dont-list" style={{ margin: 0 }}>
              <li>&pound;102,663.59 combined ad spend across home-improvement campaigns</li>
              <li>15,797 leads generated at a blended &pound;6.50 cost-per-lead</li>
              <li>&pound;2 to &pound;20 real cost-per-lead range across different verticals and audiences</li>
              <li>10x cost-per-lead swing observed on the same day, same trade, different targeting</li>
            </ul>
          </div>
          <p style={{ marginTop: 16 }}>
            This is home-improvement lead-generation experience, not a claim of results in roofing
            specifically.
          </p>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">FAQ</div>
          <h2 style={h2}>What roofers ask first.</h2>
          <div className="faq">
            <details>
              <summary>How much do roofing leads cost?</summary>
              <p>
                Pricing is agreed with you during onboarding, based on your coverage area and the
                arrangement that suits your business. Every offer shows its price in the preview, before
                you decide. For a wider view of how roofing leads are priced across the market, read{' '}
                <Link href="/insights/how-much-do-roofing-leads-cost-in-the-uk" style={link}>
                  how much roofing leads really cost in the UK
                </Link>
                .
              </p>
            </details>
            <details>
              <summary>Are your roofing leads exclusive?</summary>
              <p>
                Not as a blanket rule. Whether a lead is sold to you alone or shared is agreed with you and
                set out in your buyer agreement.
              </p>
            </details>
            <details>
              <summary>Do I have to buy every lead I&rsquo;m offered?</summary>
              <p>
                No. You see a redacted preview of each enquiry and choose whether to accept it, decline it
                or let the reservation expire. You only pay for the leads you accept, unless a package has
                been agreed with you.
              </p>
            </details>
            <details>
              <summary>What happens if a roofing lead is bad?</summary>
              <p>
                If it doesn&rsquo;t meet the agreed criteria, for example a wrong number or the wrong
                service, you can request a replacement within five calendar days under our{' '}
                <Link href="/lead-replacement-policy" style={link}>
                  Lead Replacement Policy
                </Link>
                . A lead that simply doesn&rsquo;t turn into a job is not, on its own, grounds for a
                replacement.
              </p>
            </details>
            <details>
              <summary>Which areas do you cover?</summary>
              <p>
                We&rsquo;re building roofing buyer coverage now and don&rsquo;t advertise specific areas
                yet. You tell us your territory when you apply, and we confirm on your onboarding call
                whether we can supply it.
              </p>
            </details>
            <details>
              <summary>How do I become a roofing buyer?</summary>
              <p>
                Register your interest, complete the full application, and we review it individually. Every
                approved applicant has an onboarding call to confirm fit, coverage and terms before the
                account is activated.
              </p>
            </details>
          </div>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">Becoming a Buyer</div>
          <h2 style={h2}>Approval before access.</h2>
          <p>
            Every roofing business that buys leads is reviewed first. Access isn&rsquo;t automatic, and
            nothing is offered to you until your onboarding call is done and terms are agreed.
          </p>
          <Link href={REGISTER_HREF} className="btn btn-bronze" style={{ marginTop: 12 }}>
            Register Your Interest
          </Link>
          <p className="form-note" style={{ marginTop: 12 }}>
            Already know you&rsquo;re ready?{' '}
            <Link href={APPLY_HREF} style={link}>
              Go straight to the full application
            </Link>
            .
          </p>
          <p className="form-note" style={{ marginTop: 32 }}>
            Homeowner needing a roof repair or replacement?{' '}
            <Link href="/roofing/request-a-quote" style={link}>
              Request a quote here
            </Link>
            .
          </p>
        </div>
      </section>
    </>
  );
}
