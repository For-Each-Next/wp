# WP architecture

WP owns the repository catalog, shared packages, verification workflows,
and official release version. Aranami owns its Toolforge source, locked
environment, and deployment procedure. Kanade owns its tools, shared browser
code, tests, distribution build, and public install and update paths.

Aranami and Kanade depend on WP through an immutable npm pin. The
[workspace catalog](../repositories.json) declares the three repositories
and their dependencies. The workspace derives GitHub HTTPS URLs from the
registered owner and name.

## Source selection

Manifest-driven checkout lets each repository keep normal Git development and
an independent locked install. The catalog supports day-to-day discovery. A
release plan binds the catalog version and every participating Git commit and
tree to an immutable build input. The plan is generated outside the selected
commits, so downstream source pins and WP's own commit ID can appear together.

Kanade assembles standalone tools and aggregate installers from one source
checkout and lockfile. Its builds preserve MediaWiki's runtime ownership of
Vue and Codex. Each tool declares any additional code or asset it includes.

## Artifact ownership

A build receipt identifies the repository, source commit and tree, workspace
version, and SHA-256 and size of every release asset. Aranami and Kanade each
produce and verify their own distribution. WP verifies those receipts and
the complete release inventory before publication. The
[engineering workflows](workflows.md#build-browser-distributions) describe
Kanade's distribution and stable install paths.

The WP release record connects repository commits, immutable versioned
releases, and verified artifact hashes. GitHub's Latest release pointer serves
Kanade's stable install and update URLs. Toolforge deployment remains an
Aranami operation using the product's verified source bundle.
