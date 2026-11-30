# WP platform

Read [the engineering workflow](docs/workflows.md) before changing a
workflow. Update the contract with its boundary owner before modifying
the implementation and tests.

Use [the tool design guide](docs/tool-design.md) for interfaces, language
support, and user workflows in new tools.

Keep shared exports in `packages/`, reusable GitHub jobs in
`.github/workflows/`, and workspace coordination in `tools/`.
Each product owns its user operations and maintains its own `AGENTS.md`.

Run `npm ci` and `npm run verify` in this repository. Run the product's
verification entrypoint when changing a shared contract it consumes.
