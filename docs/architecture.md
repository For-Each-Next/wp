# WP architecture

WP owns the repository catalog, shared packages, verification workflows,
and official release version. Aranami owns its Toolforge source, locked
environment, and deployment procedure. Kanade owns the public install and
update paths. Each script repository owns one tool's source, tests, metadata,
and build. The Kanade library owns shared browser capabilities, build tooling,
and the build handoff that Kanade assembles.

The graph starts with WP. Aranami and the Kanade library use WP directly.
Scripts use both libraries. Kanade selects every registered script build and
uses the library to validate and assemble the installable collection. The
[workspace catalog](../repositories.json) declares identifiers and edges.
The workspace derives GitHub HTTPS URLs from the registered owner and name.

## Source selection

Manifest-driven checkout lets each repository keep normal Git development and
an independent locked install. The catalog supports day-to-day discovery. A
release plan binds the catalog version and every participating Git commit and
tree to an immutable build input. The plan is generated outside the selected
commits, so downstream source pins and WP's own commit ID can appear together.

| Mechanism                | Fit                                                                                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manifest-driven checkout | Selects a complete source graph by revision and makes it available for local work and CI.                                                             |
| Build artifacts          | Give Kanade a verified interface to each script's runnable outputs and public metadata.                                                               |
| Git submodules           | Could record source revisions as Git links. GitHub serves raw files from the linked source repository, and release consumers need compiled artifacts. |
| Git subtrees             | Could include complete source trees for self-contained source distribution. Each imported copy adds synchronization and pinning work.                 |

WP uses manifest-driven checkout for source selection and artifact assembly
for Kanade. Existing TypeScript, Rolldown, esbuild, and npm tooling produce
self-contained browser programs. Rolldown resolves the script graph into one
program, and esbuild transforms and minifies the output. The builds preserve
MediaWiki's runtime ownership of Vue and Codex, and each script declares any
additional code or asset it includes.

## Artifact ownership

A build receipt identifies the repository, source commit and tree, workspace
version, and SHA-256 and size of every release asset. Script receipts accompany
an independent install pair, its distribution metadata and license, and a
handoff containing compiled startup programs and notices. Kanade verifies each
script's receipt and artifact inventory before composing the collection. The
[engineering workflows](workflows.md#build-browser-distributions) describe
these inputs and the stable install paths.

The WP release record connects repository commits, immutable versioned
releases, and verified artifact hashes. GitHub's Latest release pointer serves
Kanade's stable install and update URLs. Toolforge deployment remains an
Aranami operation using the product's verified source bundle.
