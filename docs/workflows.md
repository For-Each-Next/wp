# Engineering workflows

## Maintain the workspace

WP's [repository catalog](../repositories.json) describes the workspace. Each
entry gives its `directory`, GitHub `repository`, `kind`, and `dependsOn`
repository IDs. IDs are repository basenames. WP uses `.` as its directory.
The catalog gives script entries their public `artifact.id` and
`artifact.basename`. Kanade integrates all entries of kind `script`.

The optional `verification` fields select the npm `script` (default
`verify`), Playwright Chromium (`browser`), and a paired `python` and `uv`
version. An optional `build` names an npm build script. `release` defaults to
`true`. WP's catalog `rev` is the shared release version.

```sh
npm run workspace -- bootstrap
npm run workspace -- install
npm run workspace -- validate
npm run workspace -- build --target wp-kanade
```

`bootstrap` clones missing repositories beside each other under WP. `status`
reports checkout state, `fetch` refreshes refs, and `update` fast-forwards
clean branches with upstreams. Each command accepts `--target <id>`.
Bootstrap, install, validation, and build include the target's dependencies.
Independent graph nodes can run in parallel. Set `WP_WORKSPACE_JOBS` to a
positive integer to choose how many can run at once. The default is three.
The output identifies a failed repository and operations that depend on it.

Install uses `npm ci`, `uv sync --locked --dev` for Python projects, and
Chromium for repositories with browser checks. The WP download caches live
under `.cache/`. Each checkout uses separate dependencies and generated
output. Run `npm ci` and `npm run verify` directly from a repository to verify
it independently. Use Aranami's setup guide for its locked Python tools.
Kanade's aggregate build takes the selected script outputs described below.
For workspace integration checks, use clean Kanade script checkouts with
versions matching the catalog. The workspace collects their outputs in a
temporary development plan.

Shared agent instructions live in `configs/agent-workflow.md`. Use
`npm run workspace -- sync check`, `sync diff`, or `sync apply` to find,
inspect, or apply updates. Managed blocks record a content hash. Leave a
blank line after the opening marker. The synchronizer reports edited or
malformed blocks for review and preserves other repository instructions.

## Install and update shared code

Products pin `@for-each-next/wp` to a full commit with a Git HTTPS npm
dependency and record that resolution in `package-lock.json`. Update the
pin and lock together. A local `npm pack` tarball can test WP changes before
publication. Scripts and Kanade also pin the Kanade library's full commit
in `kanade-library.json`. Their locked install extracts that exact library
source into `.kanade/library/` for browser, tooling, and fixture imports.

WP's browser-safe `./mediawiki` export reads MediaWiki envelopes.
`readActionQuery` reads the query object or its absence, `readQueryPages`
reads format version 2 page records, and `readFirstRevision` reads the first
revision record. The product adapter owns validation of domain fields such
as required revision IDs. The `./build`, `./userscripts`, and `./release`
exports run in Node.js. Verify affected products when changing a shared
contract. Python products use their own locked uv project and environment.

## Build browser distributions

Each script defines its public identity, eligible pages, permissions,
licenses, and startup roles in `tool.mjs`. Tests own behavior for that tool;
Kanade tests shared startup and installation against the integrated outputs.
Use the [script template](tool-design.md#add-a-kanade-script) to start a new
script.

The shared userscript formatter validates ordered directives, including
repeated and localized fields. `buildDistributions` takes build targets
and their named artifacts, adds `LICENSE.txt`, and validates JavaScript
syntax and userscript headers before replacing `dist/`. The build generates
`manifest.json` and `SHA256SUMS`. For identical inputs it produces identical
bytes. A manifest file entry gives its name, size, and hexadecimal SHA-256.

Each script's build provides `<basename>.user.js`, `<basename>.min.js`,
`kanade-handoff.json`, and the common distribution files. The handoff carries
the tool metadata, notices, and compact and readable startup programs for each
of its roles. Kanade takes a release plan from `KANADE_RELEASE_PLAN` and
verified script artifacts from `KANADE_ARTIFACTS`. Each input directory is
`<artifact-root>/<member.id>/` with `build-receipt.json` and `dist/`. Kanade
matches the plan and receipt and checks the bytes before assembling the
collection. `script-index.json` records tool identities and installation URLs.
`kanade-release.json` records each script's source revision and tree, artifact
hashes, dependency pins, and build toolchain.

Kanade serves install and update URLs under `releases/latest/download/` and
immutable downloads under `releases/download/v<version>/` in `wp-kanade`.
The `.user.js` files support userscript managers. The native `.min.js` entry
points can be pasted into MediaWiki personal JavaScript, as described in the
[Kanade installation guide][kanade]. Stable installation metadata and page
startup rules are public compatibility contracts.

## Prepare and publish a release

WP uses `YYYY.MDD.N`. `YYYY` is the four-digit Gregorian year, `MDD` is
`month * 100 + day` written as a decimal integer, and `N` is the nonnegative
sequence for that UTC date. `2026.1130.0` means November 30, 2026, sequence
zero. `2027.101.5` illustrates the sixth release on January 1, 2027. A Git tag
adds the prefix `v`. The package, lockfile, runtime and script metadata, and
release records all use the same canonical version. Product data schema
versions describe their own contracts.

1. Run `npm run workspace -- release next` to preview the next UTC version.
   Allocate it in the release coordinator's WP checkout with
   `npm run workspace -- release allocate <candidate-id>`. Reuse that
   candidate ID when retrying. Allocation is serialized by a persistent WP
   Git ref shared by worktrees of that checkout. The initial allocation uses
   `--initial` for `2026.1130.0`. Same-day allocation increments the sequence;
   a later UTC date starts at zero.
2. Run `npm run workspace -- release stamp <version>` to update the catalog,
   package metadata and npm lock versions. This invokes the version sync hook
   for products that have one. Review generated files and changelogs, and run
   `npm run workspace -- release check`. Move pending changelog entries to the
   release heading. Verify documentation against the actual artifact names.
3. Commit in dependency order and update shared commit pins and lockfiles
   before committing consumers. Push the selected revisions so CI can fetch
   them. Generate a plan from clean workspace checkouts with
   `npm run --silent workspace -- release plan > /path/to/release-plan.json`.
   An optional JSON selection file maps every participating non-WP repository
   ID to its full commit SHA. The plan records the full commit and Git tree
   for every member, including the checked-out WP commit. Keep the plan and
   receipts with the rehearsal or workflow artifacts.
4. Rehearse locally with
   `npm run workspace -- release build /path/to/new-output-directory` after
   installation. Choose a new directory outside the workspace, with an
   existing parent. This writes `release-plan.json` and `artifacts/<id>/`
   after verification. On GitHub, dispatch **Release** on `trunk` with `revisions`
   set to the JSON selection and `publish` set to `false`. Review the release
   plan, checks, Kanade install and update coverage, and distribution hashes.
5. Dispatch **Release** with the same revisions and WP source commit and
   `publish` set to `true`. A WP workflow run uses its own commit for WP. The
   publisher reserves the version against the verified plan and asset record
   using an annotated WP tag. A conflicting tag or asset stops publication.

Local builds and the publish-disabled workflow produce verifiable development
or rehearsal artifacts. An official release is the verified set published by
WP, with every participant tagged at its selected source commit.

### Configure publication

Install a GitHub App on the participating repositories with Contents write
and Administration read access. Enable immutable releases on every
participant. The `wp-release` environment in WP uses the
`WP_RELEASE_APP_CLIENT_ID` variable and `WP_RELEASE_APP_PRIVATE_KEY` secret.
Restrict the environment to `trunk` and use the single coordinated workflow to
publish. Verification has read access. Only the publication job receives the
short-lived App token scoped to the selected repositories. Account-level
administrative credentials stay outside the workflow.

### Handle an interrupted release

The workflow checks all planned commits, tags, draft releases, and asset
hashes. It stages the full set, publishes the independent members, then
publishes versioned Kanade assets and verifies the public downloads. It
advances Latest after those downloads pass verification, verifies the stable
paths, and publishes WP's `release-record.json` last. The record contains
source revisions, asset SHA-256 values, and release URLs.

Rerun the original workflow with the same selection after an interruption.
The WP reservation and GitHub draft, tag, and published state let it resume
verified work. Keep conflicting or failed drafts available for inspection.
If a stable cutover requires recovery, an administrator can select the last
verified Kanade release as Latest and recheck its stable assets. Ship a higher
version to deliver a correction to managers already running the affected
version. The ordinary release workflow enforces forward version order.

[kanade]: https://github.com/For-Each-Next/wp-kanade#install-and-use
