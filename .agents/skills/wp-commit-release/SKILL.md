---
name: wp-commit-release
description: Prepare, review, and create Git commits or coordinated WP releases. Use for pre-commit cleanup, Conventional Commit messages, release version and tag selection, verification, and requested publication.
---

# WP commits and releases

Read the owning repository's `AGENTS.md` and the
[engineering workflows](../../../docs/workflows.md). Each workspace repository
has an independent Git root. Review its branch, staged changes, and unstaged
changes before editing or staging.

## Prepare the commit

- Update the owning contract and follow its entrypoint, artifact, and data
  boundaries. Inspect callers, startup hooks, and tests before removing code.
  Generate tracked artifacts through the owning build.
- Run `npm ci` and the owner's verification commands. Verify consumers when
  changing a shared contract. Run `git diff --check` and review the staged
  diff before creating a requested commit.
- Use Conventional Commits 1.0.0 for development commits. Use
  `type(scope): short summary`, omitting the scope when it adds little
  context. Use `!` before the colon or a `BREAKING CHANGE:` footer when the
  commit changes a supported contract incompatibly.

## Prepare a coordinated release

- Use WP's `YYYY.MDD.N` allocator. `MDD` is `month * 100 + day`, and the
  sequence starts at zero each UTC day. The tag adds `v`. Set the same version
  in each selected project, lockfile, generated script, and release build.
- Select and verify immutable commits. Review the plan, locked builds,
  licenses, and tool guides against the resulting artifacts. For browser
  distributions, exercise the supported installation and update paths.
- Rehearse WP's **Release** workflow with publication disabled. Publish the
  verified plan through the central workflow when requested. When an
  interrupted run left a reservation or draft, retry its original selection.
  [Release procedure](../../../docs/workflows.md#prepare-and-publish-a-release)
