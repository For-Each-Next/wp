# Kanade script template

From WP, check out the Kanade library and run the scaffold. The scaffold
reads the committed version and full source revisions from WP and the
library. Use reviewed commits that contributors can fetch.

```sh
npm ci
npm run workspace -- bootstrap --target wp-kanade-library
node tools/templates/kanade-script/scaffold.mjs example-script
cd wp-kanade-example-script
npm install --package-lock-only --ignore-scripts
npm ci
npm run verify
```

The scaffold creates a standalone Git-ready directory with installation
metadata, a MediaWiki startup example, a boundary test, and shared CI. Replace
the example behavior and metadata. `tool.mjs` owns the script ID, artifact
basename, host matches, permissions, startup roles, assets, and license
notices. The starter uses one matching Meta-Wiki host and marks a ready
page with a DOM attribute. Use the pinned library's startup helpers to keep
standalone and aggregate installs from starting the same tool twice.

Run `npm run format` after editing and `npm run verify` before committing.
`npm run build` writes the two installation files, `kanade-handoff.json`,
and the common distribution metadata and license in `dist/`. Declare
additional dependency and runtime requirements in the script repository.
For browser tests, declare the Playwright dependencies and add a
`playwright.config.ts`. Set `verification.browser` in the catalog and
`install-browser` in the CI workflow to `true`.

Create the script's independent GitHub repository and register one catalog
entry in WP. Use this catalog entry for the example.

```json
{
    "directory": "wp-kanade-example-script",
    "repository": "For-Each-Next/wp-kanade-example-script",
    "kind": "script",
    "dependsOn": ["wp", "wp-kanade-library"],
    "artifact": { "id": "example-script", "basename": "example-script" },
    "build": "build"
}
```

Kanade includes the repository's verified output through the catalog.
Publish through the [coordinated release workflow](../../../docs/workflows.md#prepare-and-publish-a-release).
