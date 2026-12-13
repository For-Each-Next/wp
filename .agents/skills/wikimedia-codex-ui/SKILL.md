---
name: wikimedia-codex-ui
description: Design, implement, or review Wikimedia Codex interfaces and web frontends that adopt the Wikimedia Codex Style Guide. Use for component and token choices, interactive page layouts, and accessibility or localization reviews of Codex-styled interfaces.
---

# Wikimedia Codex UI

Identify the user's task, the host interface, and the installed Codex version.
Keep the content and the main task prominent. In WP, follow the owning
product's instructions for integration and locales.
[WP tool design guide](../../../docs/tool-design.md) ·
[Wikimedia Codex Style Guide](https://doc.wikimedia.org/codex/latest/style-guide/overview.html)

## Components and tokens

- Use the host's existing Codex integration when available, including
  ResourceLoader in MediaWiki. For standalone frontends, use Codex Vue 3
  components in an existing Vue stack or the documented CSS-only markup
  and native controls in other stacks. Supply any keyboard, focus, and
  state behavior that the CSS-only variant requires. Confirm props, markup,
  and states against the component documentation for the target version.
  [Developing with Codex](https://doc.wikimedia.org/codex/latest/using-codex/developing.html) ·
  [Component catalog](https://doc.wikimedia.org/codex/latest/components/overview.html)
- Use semantic theme tokens for text, backgrounds, borders, spacing,
  typography, and interaction states. Use neutral surfaces, progressive
  colors for advancing actions, and status colors for their defined
  meanings. Use the Codex type scale and host system font stacks, with
  room for longer strings and scripts with taller glyphs. Verify in each
  theme the host supports.
  [Design tokens](https://doc.wikimedia.org/codex/latest/design-tokens/overview.html) ·
  [Colors](https://doc.wikimedia.org/codex/latest/style-guide/colors.html) ·
  [Typography](https://doc.wikimedia.org/codex/latest/style-guide/typography.html)
- Choose icons from the Codex catalog by meaning. Give icon-only controls
  accessible names and use accompanying labels where the meaning is
  unfamiliar.
  [Icons](https://doc.wikimedia.org/codex/latest/icons/overview.html)

## Interaction and layout

- Use links for destinations and buttons for commands. Give each page or
  dialog at most one primary button. Choose progressive or destructive
  variants by action outcome and give secondary actions less emphasis.
  [Links and buttons](https://doc.wikimedia.org/codex/latest/style-guide/using-links-and-buttons.html) ·
  [Button](https://doc.wikimedia.org/codex/latest/components/demos/button.html)
- Put persistent labels above fields, associate labels and feedback with
  their controls, and group related choices with a fieldset and legend.
  Show specific validation feedback beside the input. In dialogs, keep
  actions reachable at narrow widths, contain modal focus, and restore
  focus to the invoking control on close.
  [Forms](https://doc.wikimedia.org/codex/latest/style-guide/constructing-forms.html) ·
  [Dialog](https://doc.wikimedia.org/codex/latest/components/demos/dialog.html)
- Let longer content wrap and let layouts grow. Where a documented
  fixed-height component uses truncation, keep the full label or value
  accessible. Set the appropriate language and direction, use logical CSS
  properties, and mirror directional controls while preserving the
  reading direction of values such as URLs and email addresses.
  [Content overflow](https://doc.wikimedia.org/codex/latest/style-guide/content-overflow.html) ·
  [Bidirectionality](https://doc.wikimedia.org/codex/latest/style-guide/bidirectionality.html)
- Write clear, neutral copy with consistent labels. Localize complete
  messages and preserve canonical identifiers. Tell the user what happened
  and give a specific recovery action when an error allows one.
  [Voice and tone](https://doc.wikimedia.org/codex/latest/style-guide/voice-and-tone.html) ·
  [Writing for copy](https://doc.wikimedia.org/codex/latest/style-guide/writing-for-copy.html)

## Verify the result

Check WCAG AA contrast in the rendered colors, including 4.5:1 for standard
text and 3:1 for large text. Pair color with text or another visible cue for
status. Check keyboard operation, visible focus, accessible names, and
reflow with zoom, narrow widths, long translations, and RTL where applicable.
Exercise loading, empty, error, and success states that the workflow uses.
[Accessibility](https://doc.wikimedia.org/codex/latest/style-guide/accessibility.html)

For a design deliverable, name the components, action weights, tokens,
and interaction states needed for handoff. For implementation, inspect the
rendered UI and run the owning product's verification command.
