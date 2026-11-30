# WP engineering platform

WP provides shared MediaWiki readers, userscript build tools, workspace
commands, and GitHub workflows. The independent repositories in the
[workspace catalog](repositories.json) participate in one coordinated release.

| Product            | Responsibility                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| [Kanade][kanade]   | Installable tools for editing and copying wikitext, updating global profiles, assessing articles, and labeling game review sources. |
| [Aranami][aranami] | Toolforge services and reports for WikiProject Video games on Chinese Wikipedia.                                                    |

## Develop

Use Git, Node.js 26, and npm 11 or newer. For Aranami, install the Python and
uv versions in the catalog. Run these commands from the WP checkout.

```sh
npm ci
npm run workspace -- bootstrap
npm run workspace -- install
npm run workspace -- validate
```

Use `--target <id>` to work on a single repository and the dependencies needed
for the operation. Each checkout supports its own locked install and checks.
See the [engineering workflows](docs/workflows.md) for workspace commands and
release procedures, [architecture](docs/architecture.md) for repository and
artifact ownership, and [tool design](docs/tool-design.md) for interfaces and
localization.

[kanade]: https://github.com/For-Each-Next/wp-kanade
[aranami]: https://github.com/For-Each-Next/wp-aranami
