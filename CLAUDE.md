No human reads this file. It is the map, the reuse index, and the scars. Scars, not scores.

@AGENTS.md

# Owner's standing rules (read first)

These come straight from the owner. Do not make them repeat themselves.
Rules 1 and 2 apply to every UI change. Rules 3 to 6 and 8 apply to EVERYTHING.

1. **Fit on mobile AND desktop before you ship.** Every UI change must look
   right at phone width (~375px) and desktop width (~1280px+). Nothing may
   overlap, crowd, wrap awkwardly or push other controls off the line.
   Scar: the "How this page works" link was dropped into the Expenses
   page's header bar and overlapped the other items on mobile.
   Visual QA (Playwright is installed): run the app, open each affected
   page at both widths, screenshot, look for overlap, overflow, spacing
   problems, repetition and generic AI/SaaS patterns, fix, re-check.
   Compiling is not proof the UI is right.
2. **Match the app's design system and theme.** New elements must look like
   they belong. Never just shove something in because it was asked for;
   find the place in the existing layout where it fits. Before changing a
   page, read its implementation, components, data and the patterns used
   elsewhere, then reuse: no new component when one already does the job,
   no slightly different versions of the same pattern.
3. **Unclear request: ask only when it matters.** Covers any request, not
   just UI. If it can be read more than one way AND the answer would change
   something expensive to undo, ask ONE clarifying question before doing
   anything. Otherwise go with the most likely reading and say which one
   you picked.
4. **Report to the owner extremely concisely.** Short fragments are fine;
   drop grammar and filler. Lead with the result. Never apologize: fix it
   and say what changed.
5. **Only change what was asked.** Don't touch code, UI or behaviour the
   owner didn't ask about. If you spot something else worth fixing, mention
   it and ask; don't fix it on your own. Visual work never changes business
   logic or breaks: database/Supabase queries, auth, permissions, RLS,
   estimate/invoice/financial calculations, PDF generation, email, client
   portal, existing routes, existing API behaviour.
6. **Plan tool calls and batch them.** Work out the calls up front and run
   independent ones together instead of one at a time.
7. **Check speed on the whole page, not just the button reported.** Before
   shipping a UI change, tap every control on the page and look for lag.
   Scars (field job page /today/<id>, Dec 21): show/hide rows used
   `router.push/replace`, which refetched the whole dynamic page from the
   server per tap (use `window.history.pushState/replaceState` for UI-only
   URL state); every save reloaded the whole job instead of the one list it
   changed; photos uploaded at full phone size (run `compressImageForUpload`).
8. **PRs: ready, then merge, no asking.** Open PRs as ready (not draft)
   against `PWA-v2` and merge them yourself once checks pass. Don't ask the
   owner to say "merge". Only exception: a PR with SQL the owner must run
   first: wait until they say it ran.

# OSRPros Frontend Design System

## Core Design Principle

OSRPros is a professional roofing and renovation business. The software must feel like real, production-grade business software for contractors, estimators, project managers and office staff, designed by a professional product designer, NOT like an AI-generated website or generic SaaS template. If a design looks like something an AI UI generator would produce, redesign it.

The goal is not "fancy". Distinctive > generic. Intentional > decorative. Useful > trendy. Professional > flashy. Human-designed > AI-generated.

## Visual Direction

Favor:

- Strong typography
- Clear hierarchy
- Intentional spacing
- Practical information density
- Editorial/commercial composition
- Subtle visual details
- High-quality photography when appropriate
- Restrained use of color
- Strong alignment and grid systems
- Clear separation between primary and secondary information
- Interfaces that feel established and trustworthy
- Design decisions that have a functional reason

Avoid:

- Generic AI dashboard layouts
- Excessive rounded cards
- Excessive pill-shaped controls
- Purple/blue AI gradients
- Glassmorphism unless specifically justified
- Excessive shadows
- Floating blobs
- Decorative gradients with no purpose
- Cartoon illustrations
- Generic AI-generated icons
- Excessive emoji
- Stock-looking corporate graphics
- Making every section a card
- Making every element symmetrical
- Huge headings that waste space
- Excessive whitespace that reduces useful information density
- Random decorative elements
- Unnecessary animations
- "Dribbble shot" aesthetics that hurt usability
- Cookie-cutter Tailwind layouts
- Generic admin templates
- Interfaces that look like they came from a UI generator

## Typography

Typography should create hierarchy and personality.

Do not automatically use the same default font and font sizes everywhere.

Use:

- Clear distinction between page titles, section headings, labels, values, and supporting information
- Strong readable numbers for financial information
- Compact typography where users need to scan many records
- Larger typography only when it improves hierarchy

Do not use oversized typography simply to make a page look modern.

## Cards

Cards should be used only when they improve grouping or hierarchy.

Do not put every piece of information inside a rounded card.

Prefer:

- Sections
- Dividers
- Tables
- Structured rows
- Panels
- Inline information
- Strong spacing

when those patterns communicate information better.

## Data-Dense Business Interfaces

OSRPros contains estimates, invoices, expenses, payments, clients, projects, and financial information.

Prioritize:

1. Information hierarchy
2. Scannability
3. Fast comprehension
4. Useful density
5. Clear actions
6. Visual consistency

Do not sacrifice usability merely to create a visually minimal interface.

Tables should feel professional and compact.

Mobile layouts should preserve hierarchy without simply stacking every desktop element vertically.

## Color

Use the existing OSRPros brand language whenever it exists.

Do not introduce a new color system simply because a component needs styling.

Avoid:

- Neon gradients
- Purple AI aesthetics
- Excessive blue SaaS styling
- Rainbow dashboards
- Decorative colors without semantic meaning

Color should communicate hierarchy, state, action, or branding.

## Icons

Use icons sparingly.

Do not add an icon to every button, heading, card, or navigation item.

Icons must communicate something useful.

Avoid generic AI-looking icon compositions.

## Responsive Design

Desktop and mobile should feel intentionally designed.

Do not treat mobile as an afterthought.

For mobile:

- Prioritize the most important information
- Reduce unnecessary secondary information
- Preserve important actions
- Use appropriate touch targets
- Avoid excessive vertical scrolling
- Avoid unnecessarily tall cards
- Make tables and lists usable
- Keep navigation predictable

For desktop:

- Use available horizontal space intelligently
- Avoid excessively narrow content
- Avoid filling the screen with unnecessary cards
- Maintain clear visual hierarchy

## Anti-AI Design Check

Before considering a significant UI redesign complete, ask:

- Does this look like a generic AI-generated SaaS dashboard?
- Did I add unnecessary rounded cards?
- Did I add unnecessary gradients?
- Did I use too many icons?
- Did I make everything symmetrical?
- Did I use decorative elements without purpose?
- Does the typography have meaningful hierarchy?
- Does the interface feel appropriate for a real roofing/renovation company?
- Is the information density appropriate for actual business use?
- Does this look like a template?
- Could this design be recognized as a generic AI-generated interface?

If the answer to the last two questions is yes, redesign it.

## Design Before Code

For substantial frontend redesigns, establish the visual direction before implementing the components.

Do not immediately start generating JSX simply because the user requested a redesign.

First determine:

- Layout structure
- Information hierarchy
- Typography hierarchy
- Spacing strategy
- Color usage
- Component relationships
- Desktop behavior
- Mobile behavior

Then implement.
