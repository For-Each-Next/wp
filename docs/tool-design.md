# Design a WP tool

Start with one user operation in its owning product. Document the entry
point, eligible hosts or routes, accepted inputs, expected result, and
any change to data. Name the owner of validation and failure feedback
before changing the implementation.

## Interface

Follow Wikimedia Codex for component choices, action hierarchy, and
design tokens. Use visible field labels and focus, links for navigation,
and buttons for commands. Keep progress and errors beside the affected
controls. Make dialog actions reachable at narrow widths and restore
focus when closing. [Wikimedia Codex](https://doc.wikimedia.org/codex/latest/)

- Kanade's Source Editor, Revision Copy, Meta Profile Editor, and Article
  Assessor use Vue and Codex from MediaWiki. Draft Copy opens a native
  wiki edit preview or diff. WPVG Source Labels uses a native dialog and
  scoped CSS on game review sites.
  [Kanade UI guidelines](https://github.com/For-Each-Next/wp-kanade/blob/trunk/docs/ui-guidelines.md)
- Aranami serves Jinja HTML with native controls and self-hosted Codex
  tokens and component CSS. JavaScript enhances navigation and tables.
  Vue provides a compatibility view.
  [Aranami frontend guide](https://github.com/For-Each-Next/wp-aranami/blob/trunk/docs/webservice/frontend.md)

## Interface language

Provide English (`en`), Simplified Chinese (`zh-Hans`), and Traditional
Chinese (`zh-Hant`) for new localized tools. Keep catalog keys and named
placeholders aligned. Resolve the interface locale once from the host
language and variant or the request preference. Map Chinese regional
aliases to their script catalog and fall back to English for unsupported
preferences. Set the appropriate language tag on rendered content.
Translate UI copy while preserving canonical wiki titles, account names,
and source identifiers. [Language tags](https://www.w3.org/International/articles/language-tags/)

Kanade's wiki tools use all three catalogs. Source Editor, Revision Copy,
and Article Assessor also support Japanese and Russian. WPVG Source Labels
uses Traditional Chinese. Aranami selects language from the query, cookie,
then `Accept-Language`, and uses regional Chinese variants for extracts
where available.

## Code and side effects

Give each input boundary one validation owner. Entry points establish
host eligibility and accept user input. API adapters and storage readers
normalize external responses and saved records into typed data. Reuse
WP's MediaWiki envelope readers and keep product rules in the product.
Keep computation separate from browser, network, and storage effects.

Mount once per owning page or editor. Accept asynchronous results only
while their input and session still match. Preserve drafts and the last
valid result through recoverable errors. For interactive edits, identify
the target and proposed change before the explicit apply or save action.
Keep Aranami's scheduled updates in its configured report workflows.

## Add a Kanade tool

Implement the tool in Kanade with its own entry point, metadata, and tests.
Register its ID and public artifact basename with Kanade's build. Declare
eligible hosts, startup roles, manager permissions, asset dependencies, and
notices. Keep shared browser behavior in Kanade's library code.

Test boundary failures, stale responses, and the user's result with local
fixtures. Run `npm run verify` and test the affected standalone and aggregate
install and update paths. [Kanade development guide][kanade-development]

## Add an Aranami tool

Use a read-only route and a presentation model backed by saved observations.
Document the operation in the product guide. Keep scheduled acquisition and
publication in the configured report workflows. Test the route and its
interface with saved observations and run the product verification commands.

[kanade-development]: https://github.com/For-Each-Next/wp-kanade/blob/trunk/docs/development.md
