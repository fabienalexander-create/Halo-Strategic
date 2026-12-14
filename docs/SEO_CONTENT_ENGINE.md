# Halo Strategic — Evergreen SEO Content Engine

Status: Living document, governs the Insights pipeline going forward. Owner: Claude Code. Written 2026-07-31/08-04 from a brief Fabien provided, adjusted in one material way before approval (cadence) — see ADR-021 for the full reasoning. **Superseded in part on 2026-11-24** — see "Cadence update, 2026-11-24" below: a single daily engine now covers both businesses and publishes everything to Insights; Lead Guides (docs/LEAD_GUIDES_CONTENT_ENGINE.md) is closed to new content. **Further updated on 2026-11-26** — see "Cadence update, 2026-11-26" below: normal days are unchanged, but one designated day a week (currently Wednesday) now produces four articles instead of two.

## Cadence update, 2026-11-24

As of 2026-11-24, a single scheduled task ("Halo Strategic – Daily SEO & Editorial Engine") fires twice a day and covers both businesses:

- **Morning run:** one Halo Strategic article (the audience, pillars and evidence rules below).
- **Afternoon run:** one Lead Exchange article (UK installers and lead buyers; category "Lead Exchange"), also published here in Insights rather than under `/leads-exchange`.

Both runs publish to `/insights/<slug>` and both are gated the same way: draft the article, build it, open a pull request into `main`. **Approval is merging the pull request** — nothing goes live without that. This replaces the Google Drive draft-review step described under "Workflow" below.

The evidence discipline is unchanged in substance: never invent statistics, clients, case studies, quotes or prices; outside figures only from real, named, verified sources; worked numbers labelled illustrative. What has changed is the volume ceiling — daily cadence for both businesses means most articles will now draw on outside research and general commercial reasoning rather than Halo's own six case studies, since the case-study base cannot support two articles a day. The "2–3/week, evidence-gated" reasoning directly below this note explains why that ceiling existed in the first place; it's kept for the record, but the ceiling itself no longer applies.

Lead Guides (`/lead-guides/`) stopped receiving new guides on 2026-11-24. Its existing approved backlog finishes publishing via its own daily task, then that task is disabled. See docs/LEAD_GUIDES_CONTENT_ENGINE.md.

## Cadence update, 2026-11-26

As of 2026-11-26, the twice-daily engine described above produces a variable number of articles depending on the day:

- **Normal day** (every day except the designated high-output day): unchanged from the 2026-11-24 model above. The morning firing writes one Halo Strategic article; the afternoon firing writes one Lead Exchange article. Two articles a day.
- **High-output day:** currently **Wednesday** (Asia/Ho_Chi_Minh). On this one day, each of the two firings (morning and afternoon) writes one Halo Strategic article *and* one Lead Exchange article, instead of just one business each. That is four articles that day: two Halo Strategic, two Lead Exchange.
- **Weekly total:** 6 normal days × 2 + 1 high-output day × 4 = **16 articles/week** (up from roughly 14/week under the 2026-11-24 model, assuming every slot finds a genuine topic).

This is a volume change only. Nothing else about the pipeline moved:

- The underlying schedule is untouched: the scheduled task still fires at the same two times, every day (`CRON_TZ=Asia/Ho_Chi_Minh 58 8,15 * * *`). The variable output is entirely prompt logic inside that one task, not a second schedule.
- Every article, on a normal day or the high-output day, still gets its own full pipeline from scratch: its own research, its own branch and slug, its own `tools/insights-articles.json` entry, its own pull request, its own featured image, and its own register row. The two articles produced in a single high-output firing are never combined into one PR or one register row.
- Between the two articles in a high-output firing, the task re-reads the register and `tools/insights-articles.json` before choosing the second topic, so the two don't repeat each other's pillar, trade, keyword or category — on top of the existing rule that Halo Strategic and Lead Exchange keyword strategies never overlap.
- Quality over volume (above) still overrides the count on every single article: a weak second topic on the high-output day gets a "Skipped" register row and no PR, exactly as a weak topic would on any other day. The high-output day is a ceiling, not a quota.
- Publishing stays PR-approval-only: more articles means more pull requests waiting for Fabien's review, never more automatic publishing. The "merging is the approval" rule applies identically to every one of the four articles on a high-output day.
- The designated high-output day is named explicitly in the scheduled task's own prompt (currently just Wednesday) and is only ever changed there, on Fabien's direct instruction. Fabien may add a second high-output day later once satisfied with quality and PR review load; that would raise the weekly total to roughly 18 (two high-output days, one normal-day article count unchanged).

## Topic focus, 2026-12-02

Fabien approved two topic clusters on 2026-12-02, one per business, so each brand builds topical authority without the two mixing. The scheduled task's instructions were updated the same day to match. The schedule, volume model, evidence rules, brand separation and PR approval process are unchanged.

- **Cluster A, Halo Strategic (morning run):** commercial diagnostics; commercial audits; commercial growth constraints and commercial performance, including commercial problems versus marketing problems.
- **Cluster B, Lead Exchange (afternoon run):** pay-per-lead for trades; roofing leads; solar and battery leads; exclusive homeowner enquiries and lead quality. Trades are limited to roofing and solar and battery, both live categories, plus trade-agnostic articles for UK firms that buy homeowner enquiries.

What changed in practice:

- The afternoon run no longer rotates through 18 trades. Most of the 8 Lead Exchange articles published before this date covered categories that are not live (insulation, heat pumps, EV chargers, kitchens, windows and doors, damp proofing), and none covered roofing or solar.
- Lead generation economics moves from the Halo Strategic pillar list to Cluster B, so the two businesses do not compete for the same keywords.
- Repetition is now avoided by primary keyword and angle within a cluster (14-day window), not by rotating pillars or trades. A slot with no fresh, evidence-backed angle is skipped, never filled from outside the cluster.
- Every roofing article links to /leads-exchange/roofing and every solar or battery article to /leads-exchange/solar-battery. Trade-agnostic articles link to both.
- Choice of keywords draws on Search Console data for 30 Aug to 29 Nov 2026. No article targets a primary keyword an existing page already holds; it supports that page instead.

The pillar and taxonomy material further down this document stays as the record of earlier decisions. Where it conflicts with this section, this section applies until Fabien changes it.

## Halo-centered and advertorial requirement, 2026-12-14

Fabien said directly on 2026-12-14 that articles had drifted into generic third-party data journalism, built around an outside survey or news story with Halo, or Lead Exchange, reduced to a CTA bolted on at the end, rather than being about Halo and more advertorial. This followed a Run 1 article ("Profit Growth Isn't Commercial Health") built almost entirely around two outside datasets (Sage's SME Pulse and the CBI's Service Sector Survey), which he merged live and then flagged as not what he wants going forward. The schedule, volume model, clusters, evidence rules, brand separation and PR approval process are all unchanged; what changes is what an article is *about*.

From 2026-12-14 onward:

- **Every Run 1 article is built around Halo Strategic itself**: its own methodology, frameworks and judgement (the Commercial Diagnostic, the Commercial Audit, the Commercial Leaks, the Data to Signal to Judgement to Decision to Outcome chain), and, where genuinely applicable, Halo's own real engagement evidence. An article opens with a Halo judgement, question or pattern, not with someone else's headline statistic.
- **Every Run 2 article is built around Halo Lead Exchange itself**: how it actually works and why that solves the problem under discussion, not an outside news or compliance story with Lead Exchange mentioned only in the mandatory sales section.
- Outside data and named sources are still required wherever the evidence rule calls for a figure, a stat or a market claim. That has not changed. What changed is their role in the piece: they now support a Halo-centered argument, they are not the subject of the piece. A simple test: if a draft could run on a different consultancy's or lead marketplace's website with only the brand name swapped, it fails this requirement and needs rebuilding around Halo's own angle before anything is published.
- Write more like genuine advertorial: useful and honest on its own merits, but built throughout to make the case for Halo's own service, not only in a CTA paragraph or sales section tacked on at the end.
- This sits alongside quality over volume, not instead of it. If a day's topic cannot be made genuinely Halo-centered without stretching or inventing evidence, the slot is skipped, exactly as quality over volume already requires, rather than publishing a generic piece to fill it. Given Halo's evidence base is still a handful of real case studies (see the "Cadence: 2-3 articles a week, evidence-gated" section above for why that is the actual constraint), this will mean more skipped slots than before where a genuinely Halo-centered, evidence-backed angle cannot be found; that is the intended effect, not a bug to route around.

This section was added by the scheduled task session itself; the auto-mode permission classifier declined to let that same session edit the scheduled task's own stored prompt directly (a separate, more sensitive action), so that prompt still needs Fabien's direct edit or explicit approval to carry this requirement forward into future firings. Until then, this document is the authoritative record of the decision, and the task reads it every run.

## Objective

Turn Halo Strategic into the leading commercial growth resource for founder-led businesses. Not traffic for its own sake — the goal is to attract business owners already experiencing commercial growth problems and position Halo as the consultancy they trust before they ever book a call. Every article should increase topical authority, commercial credibility, organic traffic, founder trust, and Commercial Diagnostic enquiries, in that order of importance.

## Audience

Primary: founder-led businesses (£500k–£20m turnover), marketing agencies, lead-generation agencies, high-ticket B2B service businesses, SaaS companies, commercial directors, managing directors, CEOs, business owners.

Secondary: sales directors, growth leaders, revenue leaders, agency owners, PE-backed SMEs.

## Core philosophy

Every article reinforces Halo's founding belief: most businesses don't have a marketing problem, they have a commercial problem. Every article should move the reader toward thinking commercially rather than tactically — this is the same First Law that runs through How Halo Thinks, Product Journey, and the homepage.

## Tone

Write like a trusted commercial adviser, not an SEO writer, not ChatGPT, not a generic agency. Use evidence, frameworks, observations, practical examples, strategic thinking. Avoid hype, buzzwords, fake urgency, clickbait, AI clichés. This is not a new rule: it's the same voice check already running on every page (see [[feedback_halo_voice_check]]).

**No em dashes or en dashes anywhere, in anything published** (Fabien, 2026-11-27, elevated from a line item to its own rule after an em dash turned up in an already-published meta description). Use a comma, a period, or a colon instead, and a plain hyphen for genuine ranges and compounds. This is the single most recognisable "an LLM wrote this" tell, and it is checked mechanically: `node tools/build-insights.js` now fails the build if either character appears anywhere in `tools/insights-articles.json`. The fuller house-style rule, including the broader "does this read as AI-generated" checklist (AI-sounding openers, empty corporate language, padding, over-hedging, suspiciously even paragraph rhythm), lives in `.claude/skills/halo-house-style/SKILL.md`. Read it before drafting or editing anything that will be published, the same way this document already gets read every run.

## Cadence: 2–3 articles a week, evidence-gated — not daily

Fabien's original brief specified daily publishing toward ~365 articles/year. That was adjusted before approval, and this is the one place this document deliberately diverges from the original brief:

**Why the change:** the evidence standard already running this entire project (see [[feedback_evidence_standard]]) requires every case-specific figure or example to trace to a real, verified Halo engagement. Right now that's exactly 6 Selected Engagements case studies. Daily publishing across the pillars below — several of which touch industries Halo has never actually worked in — would outrun that evidence base within weeks, leaving every article after that point with two options: go generic (the exact "sounds like an SEO writer" failure mode this brief itself warns against), or fabricate specifics (the thing this project has repeatedly refused to do). There's no third option once the real evidence runs out.

**The actual rule:** publish 2–3 articles a week as a ceiling, not a quota. If a week doesn't have 2–3 genuinely evidence-backed, non-generic topics ready, publish fewer that week rather than pad the count. Cadence scales up only as real client work produces new case material to write from — this is a constraint to loosen deliberately later, not a target to hit immediately.

**Precedent worth remembering:** an earlier version of the `halo-article-drafter` scheduled task attempted something close to full automated article production and it broke — it drafted competing full-length articles into a disconnected local folder and duplicated topics the live pipeline had already published. That task is now deliberately scoped to derivatives-only and is read-only against this repo (see its SKILL.md). The new task this document governs (see "Workflow" below) exists specifically to avoid repeating that mistake: draft-only, one canonical pipeline, human review before anything touches the live site.

## Content pillars, reconciled against the existing category taxonomy

`tools/insights-articles.json` already carries a live category field across the 15 published articles. Nine distinct category strings exist today: Leadership & Commercial Decision Support, Commercial Diagnosis & Constraint-Finding (4 articles — currently the most-weighted), Channel Strategy & Media Buying, CRM & Data Trust, Founder Mindset & Growth Misconceptions (2), Commercial Diagnostics & Frameworks (2), Reporting & Decision Systems, Marketing Systems & Vanity Metrics, Agency Partnerships (2). See [[feedback_content_mix_balance]] for the standing balance rule.

Fabien's six proposed pillars map onto this existing taxonomy rather than replacing it:

| New pillar | Maps to existing category, or is net-new |
|---|---|
| Commercial Growth | Commercial Diagnosis & Constraint-Finding / Commercial Diagnostics & Frameworks |
| Founder Challenges | Founder Mindset & Growth Misconceptions |
| Sales Performance | **Net-new.** Closest existing neighbour is Reporting & Decision Systems, but sales-process content (lead response time, qualification, CRM discipline) is genuinely distinct — add as its own category going forward. |
| Marketing Agencies | Agency Partnerships |
| High-Ticket B2B | Cross-cutting, not a standalone category — fold into whichever underlying category the specific article's argument actually belongs to (most will land in Commercial Diagnosis or Sales Performance). |
| AI & Commercial Growth | **Net-new category.** Genuinely nothing published in this space yet. Approach with particular care on the evidence rule — Halo's own AI usage (in this content pipeline, in client dashboards where documented) is fair game; generic "AI is transforming X" claims are not. |

Before drafting the next article, check the current category distribution and favour whichever is underrepresented — same rule as before, now with two new legitimate categories (Sales Performance, AI & Commercial Growth) added to the rotation.

**Industry pages (Property, Manufacturing, Hospitality, Financial Services, Recruitment, etc.) are explicitly out of scope for now.** Halo's 6 real case studies span home-services/construction (ADU building), architecture, in-home care, and international education — not most of the verticals in the original brief's industry-page list. Writing "Commercial Problems in Manufacturing" today would either be generic thinking dressed as vertical expertise, or would need to lean on invented specifics. Revisit once Halo has real engagement history in a given vertical, or write it explicitly as general framework content that doesn't claim sector-specific experience Halo doesn't have.

## SEO standards

Every article: unique title, meta description, H1, H2 structure, internal links (Commercial Diagnostic, Commercial Audit, About, Contact, plus 2–5 related Insights articles), a soft CTA (never a hard sell — the existing pattern already in every published article, e.g. "If that gap sounds familiar, a Commercial Diagnostic is a free, 45-minute way to find out where it actually sits in your business," is the template to keep reusing). FAQ sections are a new addition this document introduces — use the existing `.faq details/summary` CSS pattern already built into `tools/insights-article-template.html` (shared with Commercial Audit's FAQ) rather than inventing new markup. Article/FAQPage JSON-LD schema per Insights article remains an open, not-yet-decided item (see Pending Decisions in docs/ARCHITECTURAL_DECISIONS.md) — do not add schema markup speculatively without a separate decision to do so.

**No external backlinks in source citations (Fabien, 2026-11-30).** The evidence rule above ("outside figures only from real, named, verified sources") requires naming an outside source in the body text. It does not require, and from 2026-11-30 onward must not, hyperlink to that source's site: do not wrap a citation in `<a href="https://...">`. Cite it by name only ("Belkins' October 2026 survey found...", "a Gartner press release reported..."), with the source name and finding in plain text. Every prior article hyperlinked its outside sources directly, and `rel="noopener"` alone does not stop that link passing SEO value to the external domain, which is the exact outcome Fabien does not want. This rule covers external research/news/government citations only; it does not apply to Halo's own owned links elsewhere on the site (LinkedIn, Facebook, or any halostrategic.com/leads-exchange internal link), none of which need changing. It does not retroactively change the ~148 external citation links already live across the 59 previously-published articles pending a separate decision on whether and how to unwind those.

## Workflow (current, as of 2026-11-26)

1. A single scheduled task ("Halo Strategic – Daily SEO & Editorial Engine") fires twice a day, every day. On a normal day (see "Cadence update, 2026-11-26" above), before 12:00 Asia/Ho_Chi_Minh it writes one Halo Strategic article; after, one Lead Exchange article. On the designated high-output day (currently Wednesday), each of the two firings writes one Halo Strategic article *and* one Lead Exchange article. Each run reads this document, `tools/insights-articles.json`, `tools/lead-guides.json` and two recent Insights pages for context and category balance, re-reading them between the two articles on a high-output firing.
2. For each article, the task adds its entry to `tools/insights-articles.json`, runs `node tools/build-insights.js`, confirms the only changed paths are `tools/insights-articles.json`, `insights/index.html` and the new article page (anything else changing means stop and report drift, not push), updates `sitemap.xml` and `_redirects`, commits to its own new branch, pushes, and opens its own pull request into `main`. On a high-output day this happens twice, independently, producing two separate branches, commits and pull requests, never one combined PR.
3. Fabien reviews each pull request and merges it. **Merging is the approval** — it is also what puts that article live via Netlify's auto-deploy from `main`. This is unchanged by the volume increase: more articles means more pull requests awaiting review, never automatic publishing.
4. If the task cannot push or open a PR for a given article, it saves a Google Doc draft plus the JSON entry to the Drive folder instead and reports that plainly, rather than silently failing.

### Workflow (superseded, kept for reference)

The process below ran from 2026-07-31 until 2026-11-24 and is no longer in use:

1. A scheduled task (`halo-seo-article-writer`, see ADR-021) drafts one article at a time, 3x/week, following this document and reading `tools/insights-articles.json` for current category balance. Draft-only — it does not touch the live repo, run the generator, or publish anything.
2. Drafts save to `C:\Users\user\Documents\Halo Strategic\09 Editorial & Content Engine\Insights Drafts\`, one file per article, formatted so Fabien can review in 10–15 minutes: title, H1, meta description, category, teaser, FAQ, full body, and a note on which internal links and evidence sources it used.
3. Fabien reviews: adds his own commercial perspective, removes anything generic, confirms voice, confirms every factual claim traces to a real source.
4. Once approved, an interactive Claude Code session (not the scheduled task) adds the entry to `tools/insights-articles.json`, runs `node tools/build-insights.js`, reviews the generated output, adds the URL to `sitemap.xml` and `_redirects`, commits, pushes, and verifies live — the same process already used for every prior article.

## Long-term shape (adjusted framing)

The original brief targeted ~365 articles in 12 months as a fixed goal. That number is dropped in favour of a rate governed by real evidence and genuine category balance: roughly 100–150 articles in a year is a more honest ceiling at 2–3/week, and even that assumes Halo's case-study base grows meaningfully over the same period. The qualitative goal stands as written: when a founder searches for commercial growth, agency profitability, high-ticket sales, or founder bottlenecks, Halo Strategic should consistently appear with genuinely useful, commercially grounded content — earned at a pace the evidence can actually support, not manufactured to hit a number.
