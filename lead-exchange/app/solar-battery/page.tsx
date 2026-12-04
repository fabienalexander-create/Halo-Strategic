import Link from 'next/link';
import SolarBatteryIllustration from '../components/SolarBatteryIllustration';
import Reveal from '../components/Reveal';
import { indexablePage } from '../../lib/seo';

// Organic search page for solar and battery lead buyers (rebuilt 2026-12-02, approved by Fabien).
// Copy rules for this page, so later edits keep it honest:
//   - No prices, ranges or "from" figures until Fabien approves commercial terms.
//   - Geography-neutral: no claim of coverage in any area.
//   - Expressions of interest only: solar and battery is not yet open to new buyers while coverage is
//     established, matching /become-a-buyer. Nothing may imply buyers can purchase solar and battery
//     leads now. Change this only when Fabien opens solar and battery to buyers.
//   - No historic acquisition costs (cost-per-lead figures), so they cannot be read as prices.
//   - Founder figures: GBP 102,663.59 and 15,797 leads are two campaigns only (Ads Manager screenshot
//     in the 2023 Alexander Twelve media deck, no dates or trade shown). Keep them labelled as
//     historical and not tied to a trade or a number of years unless Fabien confirms it.
//   - Replacement terms must match the published /lead-replacement-policy: five calendar days
//     from release of the full lead details (v2026-11-26-v1.1, effective 26 November 2026).
//   - No em or en dashes (house style).

const REGISTER_HREF = '/become-a-buyer/register-interest?utm_source=organic&utm_campaign=solar-page';
const h2 = { fontSize: '1.5rem', marginBottom: 16 } as const;
const link = { color: 'var(--bronze)' } as const;

export const metadata = indexablePage({
  path: '/solar-battery',
  title: 'Solar and Battery Leads UK | Halo Lead Exchange',
  description:
    'Solar and battery leads for UK installers. Homeowner enquiries qualified on ownership, roof and timescale, and previewed before you pay. Register your interest.',
});

export default function SolarBatteryPage() {
  return (
    <>
      <Reveal />
      <section className="hero hero-split">
        <div className="container hero-grid">
          <div className="hero-copy">
            <div className="eyebrow">Solar and battery leads, UK</div>
            <h1>Solar and battery leads for UK installers, qualified before you pay.</h1>
            <p className="lead">
              Homeowner enquiries for solar panels, battery storage or both, checked against criteria
              agreed with each buyer. Approved buyers see a redacted preview first and pay only for the leads they accept.
            </p>
            <div className="hero-actions">
              <Link href={REGISTER_HREF} className="btn btn-bronze">
                Register Your Interest
              </Link>
            </div>
            <p className="form-note" style={{ marginTop: 12 }}>
              Solar and battery isn&rsquo;t open to new buyers yet while we establish coverage. Register your interest and we&rsquo;ll contact you when it opens.
            </p>
          </div>
          <div className="hero-art" data-reveal>
            <SolarBatteryIllustration />
          </div>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">Solar, Battery or Both</div>
          <h2 style={h2}>You know what the homeowner wants before you call.</h2>
          <p>
            Every enquiry records whether the homeowner is looking at solar panels, battery storage, or
            both, and whether the home already has solar installed. So before you pick up the phone, you
            know whether you are quoting a full system or adding a battery to an existing one.
          </p>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">What a Solar Lead Includes</div>
          <h2 style={h2}>The details that shape the quote.</h2>
          <p>
            Every solar and battery enquiry is checked before it is offered to anyone. Depending on the
            criteria agreed with you, a lead can include:
          </p>
          <ul style={{ color: 'var(--slate)', paddingLeft: 20 }}>
            <li>Homeowner status, property type and postcode</li>
            <li>Whether they want solar panels, battery storage or both</li>
            <li>Roof type, where the homeowner knows it</li>
            <li>Whether solar is already installed</li>
            <li>When they want the work done</li>
          </ul>
          <p>
            Each answer is recorded as confirmed by the homeowner, estimated, or unknown, and nothing
            uncertain is presented to you as confirmed. The homeowner has also agreed to their details
            being shared with a suitable installer before the enquiry is offered.
          </p>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">How Buying Works</div>
          <h2 style={h2}>Preview first, then decide.</h2>
          <p>
            Once solar and battery opens and you are an approved buyer, each enquiry that matches your criteria arrives as an offer with a redacted preview: the
            general location, property type, qualification summary and price. It is enough to judge
            whether the installation is worth pursuing, but not enough to identify or contact the
            homeowner.
          </p>
          <p>
            You can accept it, decline it, or let the reservation expire. If you accept, a payment request
            is issued for that lead, unless it is covered by a package agreed with you. Payment is verified
            before anything is released, and then the homeowner&rsquo;s full contact details are delivered
            to you. See{' '}
            <Link href="/how-it-works" style={link}>
              how the Lead Exchange works
            </Link>{' '}
            for every step.
          </p>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">Exclusive or Shared</div>
          <h2 style={h2}>Set in your agreement, never assumed.</h2>
          <p>
            We don&rsquo;t claim every solar lead is exclusive. Whether a lead goes to you alone or is
            shared is agreed with you and written into your buyer agreement. Our guide to{' '}
            <a href="https://halostrategic.com/lead-guides/exclusive-vs-shared-leads" style={link}>
              exclusive vs shared leads
            </a>{' '}
            sets out what you are paying for with each.
          </p>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">Coverage</div>
          <h2 style={h2}>Only enquiries inside your territory.</h2>
          <p>
            Enquiries are not broadcast to every installer. Each one is matched on the service, on whether
            the homeowner&rsquo;s postcode falls inside your approved territory, on the volume of work you
            have told us you can take on, and on the terms of your agreement.
          </p>
          <p>
            Solar and battery isn&rsquo;t open to new buyers yet while we establish coverage, and we don&rsquo;t advertise specific areas. When you register your interest, tell us the areas you cover. If solar and battery opens for you, coverage is confirmed on your onboarding call before anything is activated.
          </p>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">Lead Replacement</div>
          <h2 style={h2}>If a lead doesn&rsquo;t meet the criteria.</h2>
          <p>
            Under our{' '}
            <Link href="/lead-replacement-policy" style={link}>
              Lead Replacement Policy
            </Link>
            , effective 26 November 2026, you can request a replacement within five calendar days of the date and time the full lead details are released to you, where the lead is demonstrably invalid: a disconnected or wrong number, a person who never made
            the enquiry, no genuine interest in solar or battery storage, the wrong service, or a duplicate.
            Requests are reviewed against reasonable evidence.
          </p>
          <p>
            A homeowner who doesn&rsquo;t answer, changes their mind or chooses another installer is not, on
            its own, grounds for a replacement. The Lead Exchange supplies homeowner opportunities, not
            guaranteed appointments or installations.
          </p>
        </div>
      </section>

      <section className="band">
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
            solar and battery specifically.
          </p>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="eyebrow">FAQ</div>
          <h2 style={h2}>What installers ask first.</h2>
          <div className="faq">
            <details>
              <summary>Do you supply battery-only enquiries?</summary>
              <p>
                Homeowners can ask for solar panels, battery storage or both, and each enquiry records which,
                along with whether solar is already installed. If you only want certain types of work, raise
                it on your onboarding call, where the criteria for your account are agreed.
              </p>
            </details>
            <details>
              <summary>How much do solar leads cost?</summary>
              <p>
                Pricing is agreed with you during onboarding, based on your coverage area and the
                arrangement that suits your business. Every offer shows its price in the preview, before you
                decide.
              </p>
            </details>
            <details>
              <summary>Are your solar leads exclusive?</summary>
              <p>
                Not as a blanket rule. Whether a lead is sold to you alone or shared is agreed with you and
                set out in your buyer agreement.
              </p>
            </details>
            <details>
              <summary>Do I have to buy every lead I&rsquo;m offered?</summary>
              <p>
                No. Once you are an approved buyer, you see a redacted preview of each enquiry and choose whether to accept it, decline it or let the reservation expire. You only pay for the leads you accept, unless a package has been
                agreed with you.
              </p>
            </details>
            <details>
              <summary>Which areas do you cover?</summary>
              <p>
                We don&rsquo;t advertise specific areas. Tell us your territory when you register your interest, and coverage is confirmed on your onboarding call before anything is activated.
              </p>
            </details>
            <details>
              <summary>Can I start buying solar and battery leads now?</summary>
              <p>
                Not yet. Solar and battery isn&rsquo;t open to new buyers while we establish coverage. Register your
                interest and we&rsquo;ll contact you when it opens. From there, every application is reviewed
                individually, and every approved buyer has an onboarding call to confirm fit, coverage and
                terms before the account is activated.
              </p>
            </details>
          </div>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">Becoming a Buyer</div>
          <h2 style={h2}>Register your interest in solar and battery leads.</h2>
          <p>
            Solar and battery isn&rsquo;t open to new buyers yet while we establish coverage. Register your interest and
            we&rsquo;ll contact you when it opens. Access is never automatic: every buyer is reviewed and
            completes an onboarding call before anything is offered.
          </p>
          <Link href={REGISTER_HREF} className="btn btn-bronze" style={{ marginTop: 12 }}>
            Register Your Interest
          </Link>
          <p className="form-note" style={{ marginTop: 32 }}>
            Homeowner looking into solar or battery storage?{' '}
            <Link href="/solar-battery/request-a-quote" style={link}>
              Request a quote here
            </Link>
            .
          </p>
        </div>
      </section>
    </>
  );
}
