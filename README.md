# WP engineering platform

WP provides shared MediaWiki readers, userscript build tools, workspace
commands, and GitHub workflows. The [workspace catalog](repositories.json)
lists WP, Aranami, and Kanade. WP coordinates a release from one selected
commit per repository.

| Product            | Responsibility                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| [Kanade][kanade]   | Installable tools for editing and copying wikitext, updating global profiles, assessing articles, and labeling game review sources. |
| [Aranami][aranami] | Toolforge services and reports for WikiProject Video games on Chinese Wikipedia.                                                    |

## Develop

Use Git, npm 11 or newer, and a Node.js version supported by
[`package.json`](package.json). Run WP's checks from this checkout.

```sh
npm ci
npm run verify
```

Use Node.js 26 and the selected products' toolchains for workspace work.
See the [engineering workflows](docs/workflows.md#maintain-the-workspace) to
check out and verify products, [architecture](docs/architecture.md) for
repository and artifact ownership, and [tool design](docs/tool-design.md)
for interfaces and localization.

[kanade]: https://github.com/For-Each-Next/wp-kanade
[aranami]: https://github.com/For-Each-Next/wp-aranami
