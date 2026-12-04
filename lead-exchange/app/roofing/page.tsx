import Link from 'next/link';
import RoofingIllustration from '../components/RoofingIllustration';
import Reveal from '../components/Reveal';
import { indexablePage } from '../../lib/seo';

// Organic search page for roofing lead buyers (rebuilt 2026-12-02, approved by Fabien).
// Copy rules for this page, so later edits keep it honest:
//   - No prices, ranges or "from" figures until Fabien approves commercial terms.
//   - Geography-neutral: no claim of coverage in any area.
//   - Expressions of interest only: roofing is not yet open to new buyers while coverage is
//     established, matching /become-a-buyer. Nothing may imply buyers can purchase roofing
//     leads now. Change this only when Fabien opens roofing to buyers.
//   - No historic acquisition costs (cost-per-lead figures), so they cannot be read as prices.
//   - Founder figures: GBP 102,663.59 and 15,797 leads are two campaigns only (Ads Manager screenshot
//     in the 2023 Alexander Twelve media deck, no dates or trade shown). Keep them labelled as
//     historical and not tied to a trade or a number of years unless Fabien confirms it.
//   - Replacement terms must match the published /lead-replacement-policy: five calendar days
//     from release of the full lead details (v2026-11-26-v1.1, effective 26 November 2026).
//   - No em or en dashes (house style).

const REGISTER_HREF = '/become-a-buyer/register-interest?utm_source=organic&utm_campaign=roofing-page';
const h2 = { fontSize: '1.5rem', marginBottom: 16 } as const;
const link = { color: 'var(--bronze)' } as const;

export const metadata = indexablePage({
  path: '/roofing',
  title: 'Roofing Leads UK for Roofers | Halo Lead Exchange',
  description:
    'Roofing leads for UK roofers. Homeowner repair and replacement enquiries, checked against agreed criteria and previewed before you pay. Register your interest.',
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
              Homeowner enquiries for roof repairs and replacements, qualified against criteria agreed with each buyer. Approved buyers see a redacted preview first and pay only for the leads they accept.
            </p>
            <div className="hero-actions">
              <Link href={REGISTER_HREF} className="btn btn-bronze">
                Register Your Interest
              </Link>
            </div>
            <p className="form-note" style={{ marginTop: 12 }}>
              Roofing isn&rsquo;t open to new buyers yet while we establish coverage. Register your interest and we&rsquo;ll contact you when it opens.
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
            Once roofing opens and you are an approved buyer, each enquiry that matches your criteria arrives as an offer with a redacted preview:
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
            Roofing isn&rsquo;t open to new buyers yet while we establish coverage, and we don&rsquo;t advertise specific areas. When you register your interest, tell us the areas you cover. If roofing opens for you, coverage is confirmed on your onboarding call before anything is activated.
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
            , effective 26 November 2026, you can request a replacement within five calendar days of the date and time the full lead details are released to you, where the lead is demonstrably invalid: a disconnected or wrong number, a person who never made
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
            Halo&rsquo;s founder has run paid-social lead generation for home-improvement businesses,
            including solar, conservatory roofs, kitchens, windows and roofing. Documented figures from
            his past campaigns:
          </p>
          <div className="disclaimer-box" style={{ marginTop: 16 }}>
            <ul className="dont-list" style={{ margin: 0 }}>
              <li>
                &pound;102,663.59 in ad spend and 15,797 leads from two of the founder&rsquo;s past
                paid-social campaigns
              </li>
            </ul>
          </div>
          <p style={{ marginTop: 16 }}>
            Historical results, not a forecast of Lead Exchange performance, and not a claim of results in
            roofing specifically.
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
                you decide.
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
                No. Once you are an approved buyer, you see a redacted preview of each enquiry and choose whether to accept it, decline it or let the reservation expire. You only pay for the leads you accept, unless a package has
                been agreed with you.
              </p>
            </details>
            <details>
              <summary>What happens if a roofing lead is bad?</summary>
              <p>
                If it doesn&rsquo;t meet the agreed criteria, for example a wrong number or the wrong
                service, you can request a replacement within five calendar days of the full details being released, under our{' '}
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
                We don&rsquo;t advertise specific areas. Tell us your territory when you register your interest, and coverage is confirmed on your onboarding call before anything is activated.
              </p>
            </details>
            <details>
              <summary>Can I start buying roofing leads now?</summary>
              <p>
                Not yet. Roofing isn&rsquo;t open to new buyers while we establish coverage. Register your
                interest and we&rsquo;ll contact you when it opens. From there, every application is reviewed
                individually, and every approved buyer has an onboarding call to confirm fit, coverage and
                terms before the account is activated.
              </p>
            </details>
          </div>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">Becoming a Buyer</div>
          <h2 style={h2}>Register your interest in roofing leads.</h2>
          <p>
            Roofing isn&rsquo;t open to new buyers yet while we establish coverage. Register your interest and
            we&rsquo;ll contact you when it opens. Access is never automatic: every buyer is reviewed and
            completes an onboarding call before anything is offered.
          </p>
          <Link href={REGISTER_HREF} className="btn btn-bronze" style={{ marginTop: 12 }}>
            Register Your Interest
          </Link>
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
