# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Recruiters and hiring managers who run many candidates through interviews and review results daily. Interview panelists and engineers who join live rounds and read reports. Candidates are a third audience on a separate public flow (invite link, voice or video interview, no account). Dashboard users work on desktop, scan lists, and make approve, hold or reject decisions.

## Product Purpose
Resiliencesoft Interview AI ("Measure what matters") designs an interview from plain language, shares a link, and the AI conducts the conversation with follow-ups, then produces scored analysis. Success is a hiring team trusting the report enough to decide, with less manual interviewing.

## Positioning
AI runs voice, chat and video interviews, and rounds chain per candidate: Round 1 is AI, and the recruiter adds any number of next rounds that are either a live manual panel (with an AI copilot) or another AI round with chosen questions. Each round has its own score, a combined score and a cross-round summary. Also open-source and self-hostable.

## Operating Context
Dashboard app: interviews, batches and CV imports, sessions and reports, next rounds (awaiting candidates and a timeline), question bank, org and project settings, AI provider keys, integrations and API. Live panel rooms use LiveKit video with scorecards. Candidates open an invite link in the browser.

## Capabilities and Constraints
Next.js 14 App Router, TypeScript, Tailwind with shadcn components, Hugeicons and Lucide, tRPC, Postgres via PostgREST. UI is English and Chinese (`app-locale-provider`). Permissions gate pages per org member (for example `round2.manage`, labelled "Manage next rounds"). Terminology: Round N for the real round number, Manual (live panel) vs AI, "Next rounds".

## Brand Commitments
Keep the Resiliencesoft Interview AI name and logo as they are. Keep the existing Tailwind and shadcn system and the current icon sets: no new fonts or component libraries.

## Evidence on Hand
Logo and marketing screenshots live in `public/images`. Docs content is in `src/content/docs`. No customer testimonials, logos or benchmarks are on hand: never invent them.

## Product Principles
- Decisions first: a recruiter should see score, status and the next action without opening anything.
- Dense but calm: many candidates and rounds scan quickly; restraint over decoration in the app.
- One vocabulary: "Round N", Manual vs AI, approve / hold / reject, used the same everywhere.
- Never fabricate: show real scores and states, mark missing data plainly.
- Candidate flow stays simple and trustworthy, since candidates are under pressure and often on unknown devices.

## Accessibility & Inclusion
Keyboard and screen-reader support, sufficient contrast and reduced-motion fallbacks. Interface must work in English and Chinese, including longer translated labels.
