import Link from 'next/link';
import SolarBatteryIllustration from '../components/SolarBatteryIllustration';
import Reveal from '../components/Reveal';
import { indexablePage } from '../../lib/seo';

// Organic search page for solar and battery lead buyers (rebuilt 2026-12-02, approved by Fabien).
// Copy rules for this page, so later edits keep it honest:
//   - No prices, ranges or "from" figures until Fabien approves commercial terms.
//   - Geography-neutral: no claim of coverage in any area, and no claim that solar or battery
//     leads are available now. Coverage is confirmed on the onboarding call. This must stay
//     consistent with /become-a-buyer, which says Solar & Battery is not yet open to new buyers.
//   - Replacement terms must match the published /lead-replacement-policy (currently five
//     calendar days, v2026-11-26-v1.1).
//   - No em or en dashes (house style).

const REGISTER_HREF = '/become-a-buyer/register-interest?utm_source=organic&utm_campaign=solar-page';
const APPLY_HREF = '/become-a-buyer/apply?utm_source=organic&utm_campaign=solar-page';
const h2 = { fontSize: '1.5rem', marginBottom: 16 } as const;
const link = { color: 'var(--bronze)' } as const;

export const metadata = indexablePage({
  path: '/solar-battery',
  title: 'Solar Leads UK, Battery Storage Leads | Halo Lead Exchange',
  description:
    'Solar and battery storage leads for UK installers. Homeowner enquiries qualified on ownership, roof and timescale, and previewed before you pay.',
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
              agreed with you. You see a redacted preview first and pay only for the leads you accept.
            </p>
            <div className="hero-actions">
              <Link href={REGISTER_HREF} className="btn btn-bronze">
                Register Your Interest
              </Link>
            </div>
            <p className="form-note" style={{ marginTop: 12 }}>
              We&rsquo;re building solar and battery buyer coverage now. Whether we can supply your area
              is confirmed on your onboarding call.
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
            When an enquiry matches your criteria, you receive an offer with a redacted preview: the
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
            You tell us the areas you cover when you apply. We&rsquo;re still building solar and battery
            buyer coverage, so we confirm on your onboarding call whether we can supply your area before
            anything is activated.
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
            , you can request a replacement within five calendar days of receiving the full lead details
            where the lead is demonstrably invalid: a disconnected or wrong number, a person who never made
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
            This is home-improvement lead-generation experience, not a claim of results in solar and battery
            specifically.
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
                No. You see a redacted preview of each enquiry and choose whether to accept it, decline it or
                let the reservation expire. You only pay for the leads you accept, unless a package has been
                agreed with you.
              </p>
            </details>
            <details>
              <summary>Which areas do you cover?</summary>
              <p>
                We&rsquo;re building solar and battery buyer coverage now and don&rsquo;t advertise specific
                areas yet. You tell us your territory when you apply, and we confirm on your onboarding call
                whether we can supply it.
              </p>
            </details>
            <details>
              <summary>How do I become a solar and battery buyer?</summary>
              <p>
                Register your interest, complete the full application, and we review it individually. Every
                approved applicant has an onboarding call to confirm fit, coverage and terms before the
                account is activated.
              </p>
            </details>
          </div>
        </div>
      </section>

      <section className="band">
        <div className="container">
          <div className="eyebrow">Becoming a Buyer</div>
          <h2 style={h2}>Approval before access.</h2>
          <p>
            Every installer that buys leads is reviewed first. Access isn&rsquo;t automatic, and nothing is
            offered to you until your onboarding call is done and terms are agreed.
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
