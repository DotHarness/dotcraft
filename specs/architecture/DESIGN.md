---
version: "0.26.1"
name: "DotCraft Desktop"
description: "Quiet operational desktop UI for repeated agent work."
colors:
  bg-primary: "var(--bg-primary)"
  bg-secondary: "var(--bg-secondary)"
  bg-tertiary: "var(--bg-tertiary)"
  bg-active: "var(--bg-active)"
  bg-hover: "var(--bg-hover)"
  bg-hover-strong: "var(--bg-hover-strong)"
  bg-elevated: "var(--bg-elevated)"
  text-primary: "var(--text-primary)"
  text-secondary: "var(--text-secondary)"
  text-dimmed: "var(--text-dimmed)"
  text-tertiary: "var(--text-tertiary)"
  border-default: "var(--border-default)"
  border-active: "var(--border-active)"
  accent: "var(--accent)"
  accent-hover: "var(--accent-hover)"
  accent-text: "var(--accent-text)"
  success: "var(--success)"
  warning: "var(--warning)"
  error: "var(--error)"
  info: "var(--info)"
  success-bg: "var(--success-bg)"
  warning-bg: "var(--warning-bg)"
  error-bg: "var(--error-bg)"
  info-bg: "var(--info-bg)"
  success-text: "var(--success-text)"
  warning-text: "var(--warning-text)"
  error-text: "var(--error-text)"
  info-text: "var(--info-text)"
  project-color-red: "var(--project-color-red)"
  project-color-orange: "var(--project-color-orange)"
  project-color-yellow: "var(--project-color-yellow)"
  project-color-green: "var(--project-color-green)"
  project-color-blue: "var(--project-color-blue)"
  project-color-purple: "var(--project-color-purple)"
  project-color-pink: "var(--project-color-pink)"
  ref-skill: "var(--ref-skill)"
  git-merged: "var(--git-merged)"
  permission-full-access: "var(--permission-full-access)"
  glass-surface-strong: "var(--glass-surface-strong)"
  background-activity-dock-background: "var(--background-activity-dock-background)"
  composer-top-accessory-separator: "var(--composer-top-accessory-separator)"
  composer-input-rest-border: "var(--composer-input-rest-border)"
  main-surface-border: "var(--main-surface-border)"
  main-surface-edge-glow: "var(--main-surface-edge-glow)"
  scrollbar-thumb: "var(--scrollbar-thumb)"
  scrollbar-thumb-hover: "var(--scrollbar-thumb-hover)"
  scrollbar-thumb-active: "var(--scrollbar-thumb-active)"
typography:
  ui:
    fontFamily: "var(--font-ui)"
    fontSize: "var(--type-ui-size)"
    fontWeight: 400
    lineHeight: "var(--type-ui-line-height)"
    letterSpacing: "0"
  ui-small:
    fontFamily: "var(--font-ui)"
    fontSize: "var(--type-secondary-size)"
    fontWeight: 400
    lineHeight: "var(--type-secondary-line-height)"
    letterSpacing: "0"
  ui-hint:
    fontFamily: "var(--font-ui)"
    fontSize: "var(--type-hint-size)"
    fontWeight: 400
    lineHeight: "var(--type-hint-line-height)"
    letterSpacing: "0"
  panel-heading:
    fontFamily: "var(--font-ui)"
    fontSize: "var(--type-heading-size)"
    fontWeight: 600
    lineHeight: "var(--type-heading-line-height)"
    letterSpacing: "0"
  page-heading:
    fontFamily: "var(--font-ui)"
    fontSize: "var(--type-page-title-size)"
    fontWeight: 600
    lineHeight: "var(--type-page-title-line-height)"
    letterSpacing: "0"
  detail-heading:
    fontFamily: "var(--font-ui)"
    fontSize: "var(--type-detail-title-size)"
    fontWeight: 500
    lineHeight: "var(--type-detail-title-line-height)"
    letterSpacing: "0"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  identity-hero: "16px"
  full: "999px"
components:
  turn-activity-status:
    color: "{colors.text-dimmed}"
    typography: "conversation body, regular, tabular numerals"
    padding: "0, content-width inline label flush with tool-row and reply text"
    divider: "none, left-aligned inline status/disclosure row without horizontal hairlines"
    spacing: "16px from the header to expanded activity or final response content"
    behavior: "Shown once work items appear, or when stopped or woken by a background task. Omitted while waiting for the first work item and on direct replies without process items. Final answer enables collapse, and cancellation keeps output expanded."
  primary-action:
    background: "{colors.text-primary}"
    color: "{colors.bg-primary}"
    border: "1px solid {colors.text-primary}"
  menu-overlay:
    border: "none"
    background: "var(--menu-surface)"
    shadow: "var(--menu-shadow)"
    rowHover: "var(--bg-hover)"
  nav-icon-motion:
    trigger: "hover or keyboard focus on a sidebar or Settings destination; plays once"
    duration: "340-720ms"
    behavior: "one glyph part moves; starts and ends on the static drawing; the row never moves"
  selection-row:
    border: "none"
    hoverBackground: "var(--bg-hover)"
  hover-annotation:
    cardPlacement: "inline axis — right, mirroring to left"
    controlPlacement: "block axis — top, mirroring to bottom"
    cardSurface: "var(--glass-surface-strong)"
---

# DotCraft Desktop Design

This document is the source of truth for DotCraft Desktop visual design: the
product-level intent, shared visual rules, and review checklist that new and
changed Desktop UI must follow. Token values live in the Desktop token stylesheet;
this file names the roles those tokens play.

The file runs from foundations (color, type, layout, surfaces, shape, motion) to
the shared controls built on them, then to overlays, inputs, and the conversation,
and ends with page grammars and feature surfaces.

## Overview

DotCraft Desktop is a quiet operational tool for repeated agent work. It should
feel calm, compact, legible, and consistent across conversation, settings,
skills, automations, plugins, channels, detail viewers, and modal flows.

The design posture is neutral-first:

- Use neutral surfaces, text, borders, spacing, and elevation as the default UI
  language.
- Use emphasis only when it clarifies current state, next action, risk, or
  selected context.
- Prefer existing Desktop tokens and shared components over one-off colors or
  bespoke control treatments.
- Avoid decorative gradients, page-specific palettes, and large color washes
  unless a feature owns a documented media or visualization surface.

The brand accent is intentionally conservative. It is not the default
call-to-action color.

## Window chrome

On Windows, the main window uses native caption controls in a 36px title-bar
overlay. Navigation and menus may use the remaining title-bar area but must
reserve the overlay's safe area. The overlay is transparent and its symbols follow
the active theme. When the top-level menus no longer fit, they collapse to one
entry that opens the same application menu. On Windows and Linux the title-bar
menus render as app menus over the native application menu. A top-level menu
answers hover with a neutral fill and opens on press. While one is open, hovering
another switches to it, and the arrow keys move between them. Choosing a command
returns focus to where it was before the menu opened. Linux uses custom caption controls;
macOS keeps its native traffic lights. While the sidebar is collapsed, macOS shows
a 36px title strip with the sidebar toggle after the traffic lights.

The update control follows the navigation controls and appears only while an
update is in progress or waiting. Until the update is ready, it is a 28px icon
button in the chrome's ink: the download icon when an update is found, a spinner
while it downloads or prepares, and the download icon with a 6px `--error` dot
after a failure. Once the update is ready to install, the control
becomes a 22px inverted pill (`--text-primary` fill, `--bg-primary` label) reading
**Update**, the same treatment as the update dialog's primary action, because only
then is there something for the user to do. It never uses `--accent`.

## Color

### Neutral roles

Neutral tokens carry most UI structure.

- `--bg-primary`: app and main content background.
- `--bg-secondary`: cards, panels, secondary controls, and repeated
  items.
- `--bg-tertiary` / `--bg-active`: nested or active neutral surfaces, and the
  hover step of a control that already rests on a surface.
- `--bg-hover` / `--bg-hover-strong`: hover, open, pressed, and selected fills of
  frameless controls such as ghost buttons, icon buttons, tabs, list rows, and
  menu items. They are translucent ink, so a state reads the same over a card,
  the chrome, or a theme backdrop. The strong step marks a pressed or selected
  control under the pointer.
- `--text-primary`: primary copy, headings, and inverted action backgrounds.
- `--text-secondary`: secondary copy, labels, inactive icons, and metadata.
- `--text-dimmed` / `--text-tertiary`: low-priority helper text and empty-state
  detail.
- `--border-default`: a control's, input's, or card's own edge. It does not
  divide a page into regions.
- `--border-active`: hover, focused, or active neutral boundaries.
- `--border-subtle`: the quietest rule, for separating stacked groups (see
  Detail sections).

The text ramp is `--text-primary` → `--text-secondary` → `--text-dimmed` →
`--text-disabled`. `--text-tertiary` is an alias of `--text-dimmed`, not a fifth
step.

### Accent

`--accent` and `--accent-hover` are reserved for restrained brand or navigation
emphasis:

- keyboard focus-visible outlines and accessibility affordances;
- selected navigation or live-state accents when neutral inversion is not
  appropriate;
- links or small inline affordances where product recognition helps;
- setup or onboarding moments where DotCraft is intentionally presented as the
  product;
- the sidebar's unread dot and its Needs input pill (see [Lists and
  pages](#lists-and-pages)), the two places the accent marks a thread that wants
  the person.

The default accent keeps DotCraft's blue-violet hue (225°): `#3b62e0` in light and
`#5c80f2` in dark. `--accent` is the fill for dots, controls, focus, and progress.
`--accent-text` is its reading tone (`#2f52c4` in light, `#7d9bf5` in dark), used
wherever the accent becomes text or tints a pill, because a fill chosen to stand
out as a dot does not clear AA as small text on a tint of itself.

Do not use `--accent` as the default primary button background for ordinary
actions such as create, start, save, submit, continue, or configure. Selection
inside a segmented control, a pressed toggle, and an open menu trigger are
neutral states, not accent ones.

### Semantic colors

Semantic colors communicate state, not decoration:

- `--success`: completed, healthy, connected, applied.
- `--warning`: caution, pending review, risky but recoverable.
- `--error`: destructive action, failed state, blocked state.
- `--info`: informational status when neutral text is insufficient.
- `--permission-full-access`: the full-access / auto-approve permission state, a
  warmer orange than `--warning`, used only on the composer approval pill and small
  option icons.

Semantic colors normally appear in icons, compact badges, borders, small text, or
alert surfaces. They do not take over an entire view.

Each hue has two companions. `--success-bg` and its siblings are tinted surfaces
mixed off the hue, used behind status badges and notice strips. `--success-text`
and its siblings are reading colours for anything readable on a tint: a status
colour chosen for a 16px glyph does not clear AA as 13px text on a tint of itself.
Use the `-text` token wherever a status colour becomes prose.

### Identity and data colors

Feature, channel, and provider colors are allowed only as small identity accents
inside icons, avatars, badges, media previews, or charts. They must not become a
view theme.

`--chart-series-1` through `--chart-series-4` and `--chart-series-other` are the
data-visualization palette: four hues in a fixed order, stepped per theme and
validated for color-vision deficiency, plus a neutral for the folded remainder.
Assign them in order, fold everything past the kept series into the neutral, and
keep chart text, axes, and legends on `--text-*` and `--border-*` tokens.

`--project-color-red`, `-orange`, `-yellow`, `-green`, `-blue`, `-purple`, and
`-pink` color a project icon the person chose. They identify a project, never a
state, and appear only on that icon and its swatch. Each theme steps them so the
pale hues still read on a light surface. **Default** is not a hue: the icon
follows its title's text color.

### Code token colors

Syntax highlighting is the one place where color does not come from product
tokens. Desktop ships one vendored TextMate theme pair and lets the highlighter
emit both theme colors per run, so one tokenization serves both themes and
switching appearance repaints without re-highlighting. The color scheme is set on
the code surface, never on the document.

The boundary is the code text. Everything framing it stays on product tokens:
gutters and line numbers, block and pane backgrounds, diff fills and accent bars,
selection, search highlights, and every surrounding control. Features do not read
or redefine the highlighter's token colors.

## Typography

Desktop typography is compact and readable. Card and panel headings use modest
weight increases rather than display-scale type; hero-scale type is reserved for
true entry surfaces. Letter spacing is `0` unless a technical label style
documents otherwise.

### UI type scale

Sizes come from the `--type-*` tokens. Do not write a raw font size in a
component: a literal cannot be retuned by context, and every literal is a new
tier nobody agreed to.

| Token | Size / leading | Use |
| --- | --- | --- |
| `--type-title` | 28 / 34 | entry surfaces only |
| `--type-detail-title` | 20 / 27 | the named subject in an identity-led detail header |
| `--type-page-title` | 18 / 23 | panel page heading |
| `--type-heading` | 15 / 20 | card, group, and dialog heading |
| `--type-body` | 14 / 21 | conversation and document body |
| `--type-ui` | 13 / 18 | ordinary UI text, row labels, inputs |
| `--type-secondary` | 12 / 16 | supporting text; use `--type-secondary-prose-line-height` (18) when it wraps |
| `--type-hint` | 11 / 16 | supporting text nested under an already-labelled control |

Size expresses nesting depth, colour expresses role. Copy that describes a
control is `--text-secondary` at whichever size its depth calls for; only
incidental metadata (version strings, timestamps) drops to `--text-dimmed`. Do
not pair the smallest size with the dimmest colour.

### Conversation type scale

The transcript has its own four tiers. Code follows the code font size setting;
the other three derive from `--conversation-font-size`.

| Token | Size / leading | Use |
| --- | --- | --- |
| `--conversation-font-size` | 14 / 1.5 | messages, markdown body, card titles, and every process line: the activity divider, tool rows, thinking and reasoning, system notices |
| `--conversation-secondary-size` | 13 / 1.5 | content nested under a process line: expanded tool output and commands, card subtitles and counts, reference chips, error blocks |
| `--text-code-size` | 12 / 1.5 | code blocks, diffs, inline code, file content |
| `--conversation-meta-size` | 12 / 16 | timestamps, message origin, key hints, counters |

A process line ranks against the answer by colour, not size: it stays at
conversation size in `--text-secondary` or `--text-dimmed`. Markdown headings
scale from the body in `em` (1.5, 1.25, 1.125, then 1 for `h4`–`h6`) at weight
600. Composer controls outside the input are UI chrome and use `--type-ui`.

### Retuning the scale by context

A surface may override the `--type-*` tokens for the subtree it owns instead of
changing components. The settings surface lifts the two smallest tiers one step
for CJK languages, whose glyphs carry far more strokes per em. Lift tiers in pairs
so the gap between them survives, and keep the override scoped: a global lift
reflows fixed-height rows in the composer and sidebar.

### Fonts

UI fonts are system-first and must not require bundled web fonts. `--font-ui`,
`--font-body`, and `--font-sans` may switch by document language for CJK locales
while preserving the same weight and spacing scale.

## Appearance preferences

The palette is stated as a per-variant seed (surface, ink, accent, and a 0-100
contrast) from which the surface, text, and border ramps derive. `surface` is the
base plane: the page in dark, the card in light, so both variants move away from
it by mixing in ink. A default seed writes nothing.

The Appearance settings expose:

- Theme mode `system | light | dark` (`system` resolves from the OS and is the default).
- A custom accent, from which `--accent`, `--accent-hover`, the on-accent
  foreground, and `--accent-text` derive. `--accent-text` moves the accent toward
  the ink until it reaches 6:1 on the surface, so a Needs input pill stays legible
  whatever accent or surface the person picks. A custom accent stays restrained per the Accent rules; it is
  never promoted to a primary-action fill.
- Accent and Background swatch rows. The first swatch is always the variant's
  default color, the current choice is marked only by the selection ring, and a
  custom color shows only in the custom swatch and the hex field. Each swatch is
  named by its tooltip (Default, Blue).
- Code font size, which overrides `--text-code-size`.
- Diff markers (`color` vs `+/-`) for every diff view.
- Reduced motion (`system | on | off`), which gates animations.
- Use pointer cursors is off by default. Interactive controls, including sidebar
  project and thread rows, use `--cursor-interaction`, and drag handles use
  `--cursor-grab` / `--cursor-grabbing`: the standard arrow unless the user opts
  into pointer cursors. Text, resize, and disabled states keep their own cursors.
- The [Welcome backdrop](#welcome-backdrop) is off by default.

Animated, accent-driven, or code-sized UI relies on these tokens and preferences
rather than hardcoding colors, sizes, or unconditional animations.

## Layout

### Density and stability

Desktop surfaces favor dense but organized operational layouts.

- Keep common workflows ergonomic for repeated use.
- Use stable dimensions for fixed-format controls such as rows, toolbars, icon
  buttons, counters, tabs, and menus.
- Constrain content so hover states, labels, icons, loading text, and dynamic
  content do not resize or shift the layout.
- Avoid nested cards and decorative section cards. Page sections are unframed
  layouts or full-width bands with constrained inner content. Cards are for
  repeated items, modals, or genuinely framed tools.
- A notice that interrupts a surface takes that surface's content column: the
  same width and centering as the rows, cards, or grid it sits above, never the
  full content box. Elements that share a column read its width from one place.

### Collapsed sidebar

Collapsing hides the sidebar entirely instead of leaving an icon rail, so the
conversation takes the full window width and its surface meets the window edge,
its leading corner radius easing to square as the sidebar closes. Collapsing and
docking follow Panel reveal: the docked sidebar slides with its shell and never
turns into a floating panel on the way. A window below the narrow breakpoint
collapses the same way.

While collapsed, the sidebar peeks. Resting the pointer on the sidebar toggle or
on the window's leading edge for 100ms slides the full sidebar in over the
conversation as a floating panel with the overlay shadow, a 10px radius, and 6px
from the window edges. It carries the same content and interactions as the docked
sidebar, and the same window material: the chrome surface, or the theme
backdrop's surface and blur. It is the sidebar itself rather than a menu, so it
does not take the opaque overlay surface. It keeps its floating form while it
slides back out.

- The panel stays while the pointer is within the sidebar's width, measured at its
  final position so a pointer that outruns the slide-in does not dismiss it, and
  while a menu opened from the panel is showing.
- Moving past that width or leaving the window closes it after 180ms. Escape or a
  press outside the panel closes it at once.
- Activating the toggle while the panel shows docks the sidebar in place without
  replaying the slide. The keyboard shortcut docks or collapses directly and never
  peeks.
- While collapsed, the toggle's tooltip opens beside it rather than below, so it
  never covers the panel.

### View color assignment

| Surface | Main visual color | Emphasis |
|---------|-------------------|----------|
| Conversation | Neutral surfaces | Neutral inversion for send/primary actions; small semantic/tool status colors |
| Automations | Neutral catalog/list surfaces | Neutral primary action; semantic status badges |
| Memory journal | Neutral surfaces | The page and the Dreams envelope carry their own paper, night, and wax colors |
| Skills / Plugins / Catalogs | Neutral cards and rows | Neutral management actions; small provider/icon colors |
| Settings | Neutral grouped rows | Subtle selected navigation and focus states |
| Channels | Neutral cards/forms | Small channel identity icons; semantic connection state |
| Detail viewers | Content-native when needed | Neutral viewer chrome |
| Modals and dialogs | Neutral elevated surfaces | One neutral inverted primary action |
| Setup / onboarding | Neutral product surface | Restrained brand accent is allowed |
| Feature guides | Neutral card or modal surface | The media band may contain its own colors |

### Catalog pages

- The Plugins catalog uses one shared top band for the Plugins, Skills, and Channels tabs.
  The Channels tab uses the same two-column catalog grid for installed and installable
  channel plugins. Channel details use the shared breadcrumb and plugin actions menu for
  Manage and Uninstall. The morphing primary button shows Connect or Disconnect without
  a second connection-status badge in the detail header.
- A channel detail shows the manifest's complete localized setup steps. Its information
  section lists the plugin version, developer, and website when provided, followed by
  the package name, source, transports, and declared capabilities.
- Catalog browse, manage, and detail surfaces share one 48px top control band:
  navigation (tabs or breadcrumb) left, page-level management actions right, on
  one vertical center. Item-scoped actions on a detail page may sit beside the
  title block.
- Every full-page catalog surface shares one browse frame below that band: a
  pinned header (`28px 64px 16px`) carrying the hero title and search row, then a
  scrolling body (`28px 64px 48px`), both centered on one 760px column.
- A group is a `16px`/`700` title over one grid of `58px` rows: two columns at
  `34px`/`18px` gaps for catalog cards, one column at `4px` for management rows.
  Every row is a borderless `8px` box with a `40px` leading
  mark, a `--type-ui` title and one truncating `--type-secondary` line, and fills
  with `--bg-hover` on hover.
- Owned records compared by several attributes use aligned columns under one
  quiet `--type-secondary` header line with no rules. The name column comes first
  and takes the remaining width; trailing row actions sit in a reserved slot and
  appear on hover or focus without shifting columns. As the page narrows, the
  least important columns hide first.
- Group titles name scope; the band and the hero never carry workspace scope.
  Everything usable in the foreground workspace, whether installed for the user
  or for the workspace, forms one group that names the workspace as a
  [switchable name](#headings-that-name-a-selection), in the Chat workspace too.
- An item from a user-added source carries a small origin mark after its name, in
  secondary text, centered on the name's cap height, with a tooltip naming the
  source. Host-provided and user-owned items carry no mark.
- Controls and groups separate with space and heading weight, not rules.
- Top bars prefer icon-only actions with tooltips for repeated management
  commands such as Refresh and Manage, keeping the labelled action for the one
  principal command.

## Surfaces and elevation

Use depth instead of color variety.

- Main content: `--bg-primary`.
- Panels, cards, secondary controls, and repeated items:
  `--bg-secondary`.
- Nested or active surfaces: `--bg-tertiary` / `--bg-active`.
- State fills on frameless controls: `--bg-hover` / `--bg-hover-strong`.
- Elevated overlays use an opaque surface and a shadow. Menus use
  `--menu-surface` and other overlays use `--glass-surface-strong` so their
  colors stay consistent over different backdrops.
- Ordinary menu overlays are borderless and separated by surface plus shadow.
  When an overlay overlaps another elevated overlay (a submenu over its parent),
  add a single `1px` `--glass-border` hairline on the overlapping edge only. This
  is the only border an ordinary overlay carries.
- Larger dialogs, inspectors, viewers, and non-menu popovers may use subtle
  neutral boundaries when contrast requires it.
- Every hairline, whether a divider, a separator, or a rule, is drawn as a `1px`
  border on a zero-height (or zero-width) element, never a filled `1px` box. A
  border width snaps to whole device pixels, while a filled box at fractional
  display scaling can land between pixels and render two pixels thick.
- The main surface beside the docked sidebar has no drop shadow. It is ringed by
  one half-pixel `--main-surface-border` line (8% ink) that follows its rounded
  start corner. The ring's start edge is the rest state of the sidebar resize
  divider.
- Other workspace resize dividers rest as a `1px` hairline. All of them answer
  hover and drag with one shared `1.5px` neutral vertical gradient
  (`--main-surface-edge-glow`), brightest at centre. It is a functional
  affordance, so the rule below does not reach it.

Do not use glow rings, highlighted borders, accent borders, or decorative
gradients to make ordinary controls "stand out." Use placement, hierarchy,
weight, spacing, and neutral inversion first.

## Shape

Ordinary controls and cards use 8px radius or less unless an established
component family uses another token.

- Text buttons: the `--button-text-radius` pill at every size (see Buttons).
- Icon buttons, fields, and selects: `8px` (`--button-radius`) on the standard
  band, `10px` on the compact bands (settings, catalog top bars, browser
  toolbar).
- Small transcript icon actions and the small icon-button size: `6px`.
- Cards and repeated items: 8px.
- Dialogs and elevated popovers: 8px to 10px. The Settings dialog frame, the
  one window-scale dialog, uses 12px.
- Pills, badges, and toggles: `999px` when the shape is semantically pill-like.

Large rounded rectangles are not decoration.

### Identity marks

Product, plugin, skill, channel, provider, and connected-app artwork uses one
identity-mark family. Avatars, status dots, thumbnails, favicons, action glyphs,
and illustrations keep their own shape rules. Choose a role instead of deriving
corner geometry from an arbitrary size:

| Role | Standard size / radius | Use |
| --- | --- | --- |
| Compact | `24px / 6px` | Dense metadata, prompt prefixes, and connection rows. Inline marks may reduce to `18px` while retaining the compact radius. |
| List | `40px / 8px` | Catalog, management, dialog-header, and repeated identity rows. Local layouts may use `30–40px` without creating another radius tier. |
| Hero | `60px / 16px` | One prominent identity at the start of a detail or setup surface. Rare. |

Artwork is contained, never cropped; cropping belongs to thumbnails. Shells are
transparent, and each asset owns any background it needs for contrast. Hero
shells carry only a near-invisible `1px` `--identity-mark-hero-border` hairline;
compact and list shells are unframed unless interaction requires a boundary.
Apply optical padding to the artwork, not the shell. Reserve circles for people,
presence/status, toggles, and circular actions.

An item without artwork gets the shared neutral fallback mark, never a generated
initial: one shape per kind (a cube for a Skill, a plug for a Plugin, a message
bubble for a Channel), shaded from `--text-primary` over the neutral fallback
ground at 68% of the shell. Each mark is one connected silhouette; only the cube
carries more than one tone. One kind, one shape, at every size: a Skill is a cube
wherever it appears, filled at identity sizes and drawn as line art inline.
`Puzzle` belongs to Plugins and Extensions only. Overlapping marks separate with a
ring in the page colour.

Identity marks use a squircle: on engines that support
`corner-shape: superellipse(1.5)`, the radius is scaled by `1.25` to keep the
perceived corner equivalent. Never apply the scaled radius without the corner
shape.

Hero-led detail headers place the identity row `16px` below the mark. The subject
uses `--type-detail-title` (weight `500`); the subtitle uses `--type-body` in
`--text-secondary`, `6px` below. Actions align to the row's top.

### Agent avatars

Agent avatars take their complete visual identity and interaction rendering from
the shared avatar package. Hosts pass name, state, expression, gesture, and
hand/work-prop intent without copying or overriding its artwork. At `20px` and
below, keep the head, back, and arms but hide face, hand, overlay-skin, and effect
layers. Item effects animate only at `44px` and above with motion enabled. A
left-side hold owns the left hand. Native work props take priority over
decorative hand poses. Rarity is catalog and settings chrome; it never paints onto
an avatar in product lists.

## Motion

Ordinary controls remain geometrically stable through hover, focus, open, and
pressed states. Use color, surface, border, or shadow changes for feedback; do
not translate, scale, rotate, bounce, or spring a control on press. Transform
motion is allowed only in the documented cases below, and always honors the
shared reduced-motion preference.

Spinners, the thinking glyph, and live tool icons keep moving while the window
is visible, even when another window has focus. They pause while hidden or
minimized and resume as soon as the window is visible again. Text shimmer and
cursor blink pause on focus loss.

### Disclosure

Every expand/collapse toggle uses the shared disclosure chevron (`14px`, stroke
`1.8`) and rotates it on `--duration-expand` rather than swapping glyphs: inline
for a row or section that opens in place (points right, turns `90deg`), reveal
for content that opens below the control (points down, turns `180deg`). A chevron
that is its own target sits in an icon button that exposes its expanded state.
A labelled toggle that reveals more fields below it ("Advanced options") is the
shared disclosure button: plain secondary text with a reveal chevron, no padding
or fill, aligned with the field labels. Settings and setup forms do not use it
for optional fields ([Settings groups](#settings-groups)). Dropdown, menu,
select, and combobox triggers are not disclosures: their downward chevron stays
pointing down when open and signals the open state through surface and ink
only.

### Rail magnification

The turn navigation rail is the one growing mark. The target marker extends to
full length and its neighbours to 70%, 40%, and 20% of the difference, like a
dock. Markers grow horizontally from their leading end over `160ms` on a slightly
overshooting curve; the bookmark dot travels with the line end. While scrubbing,
markers follow the pointer without a transition. Reduced motion removes the
transition, not the state.

The Pet colour dial grows only its target: the segment at the pointer's angle
grows 12px inward and 3px outward over `--duration-fast` on `--ease-standard`,
and hands the swell to the next segment as the pointer moves around the ring.
Its thirteen wide segments need no neighbour falloff, which would blur which one
is targeted. Reduced motion removes the transition, not the state.

### Mode toggles

A mode toggle may reveal its label when it turns on. The control keeps its height
and icon position and grows only in width (over `--duration-expand` on
`--ease-expand`, the label fading in), taking the space from the row's flexible
neighbor. The in-browser Annotate control is the reference case. Ordinary toggles
stay icon-only and show their pressed state with the neutral `active` tone.

### Panel reveal

A shell panel opens and closes by animating its width only. Its content is laid
out once at the panel's final width, anchored to the panel's inner edge and
clipped by the moving shell, so it reads as one card sliding in and its text never
re-wraps mid-animation. Closing keeps the content mounted and inert until the
shell has closed. Drag-resizing follows the pointer with no transition, and
reduced motion snaps.

### Live readouts

A number that keeps updating while work runs, such as the Token HUD generation
speed, counts to each new value over about half a second, easing out, instead of
swapping. The Token HUD compares the latest model request's generation speed with
the previous request's, so one slower request shows even when the turn average
barely moves. A move of 8% or more points a small chevron at the number's leading
edge up or down, then fades after `3s`. Smaller moves show none. The last valid
request carries across turns and gaps without timing within the same thread.
Untimed requests do not show a chevron. Switching threads restores only that
thread's readout without animating the number or replaying the chevron. The next
valid reading compares against that thread's own last valid request.
The chevron uses the readout's own ink, never a status colour, and sits outside
the layout so the unit and neighbouring readouts never shift. Reduced motion
swaps the number and shows the chevron without travel or fade.

The performance readout is the exception: its numbers swap without counting, and
the CDP indicator beside it holds still, because motion there would add the frames
the readout measures.

### Sidebar header

The expanded sidebar opens with one header row: the DotCraft mark and wordmark on
the leading edge and a search icon button on the trailing edge. The wordmark is
brand, not a control: it takes no focus, cursor, or hover state. Search is a sidebar
icon button whose tooltip names `Mod+K`, and the shortcut opens the same dialog.
The peeking sidebar shows the same header.

Pressing the mark or wordmark plays a hidden beat, escalating with presses less
than 0.9s apart: a hop with the antenna bulb lit (1–2), the bulb popping up (3–4),
the bulb glowing with sparks while the prompt cursor blinks and the wordmark
ripples (5–9), and one spin (10, which restarts the count). The brand never moves
on its own, sets the wordmark at `--type-heading-weight` (`600`), keeps the mark and
wordmark in `--text-primary` on dark surfaces and an optically softened opaque mix of
`--text-primary` on light surfaces so the solid mark and semibold wordmark balance
with the navigation rows below, and uses the bulb's yellow as its only colour. Reduced
motion keeps only the bulb.

When the conversation, or the workspace default, runs on a plugin model backend or a
subscription sign-in, hovering or focusing the brand reveals that backend after a `14px`
rule one device pixel wide in 28% `--text-primary`: the backend's icon fitted by its
visible shape to the mark's `18px x 14px` ink, with its name in a tooltip. At rest only
the DotCraft mark and wordmark show so the header never dilutes brand identity. API-key
providers show nothing, the mark moves only when pressed, and below `150px` of header the
pairing hides.

### Sidebar selection

The current sidebar destination takes `--sidebar-control-active` behind it and
`--text-primary` on its icon and label. Accent never marks the current
destination.

A thread row takes `--sidebar-control-active` on click, without a transition, so
opening a thread in another project never dims and relights the row. A project
title uses `--text-primary` while its workspace is started and `--text-secondary`
only while it is stopped. Local and remote project icons use `--text-primary`
while started, matching the project title, and `--text-tertiary` while stopped.
A local project may replace its folder with an emoji, or with an icon and color
from a fixed set. The folder keeps its open and closed shapes. A colored icon or
an emoji keeps its color while stopped, at reduced opacity, and the stopped and
error badges sit on it as on the folder.
Connecting and healthy projects show no status badge. Foreground and background
project folders share one presentation, without a selected background, brighter
icon, or accent ring. Loading details remain available in the sidebar's hover
card. Error and stopped indicators
remain visible; thread activity and selection keep their own feedback.

### Navigation icon motion

Sidebar destinations answer hover and keyboard focus with one short glyph motion.
The row and its hit target never move; one part of the glyph does, for 340–720ms:

| Destination | Motion |
| --- | --- |
| New chat | The pen scribbles one small loop about its nib |
| Search | The lens turns edge-on about its handle and back |
| Channels | Typing dots appear one after another inside the bubble, hold, and leave together |
| Agents | The eyes glance toward the label and back |
| Automations | The minute hand sweeps one hour |
| Plugins | The lid rises straight off the box and drops back with one settle |
| Settings | The gear advances one tooth |
| Conductor | The baton dips into one downbeat about its ring and rebounds |
| Board (Oratorio plugin) | The columns dip one after another and settle |

Settings destinations with one freely moving part follow the same contract. The
others stay still:

| Settings destination | Motion |
| --- | --- |
| General | The gear advances one tooth |
| Import | The arrow lifts and drops into the tray |
| Appearance | The paints blink one after another |
| Personalization | The handles slide apart and return |
| Pet | The paw's toes lift one after another |
| Hooks | The anchor swings from its ring |

- Every motion starts and ends on the static drawing, so leaving mid-motion
  returns the glyph to rest and reduced motion leaves it still.
- A glyph plays once per hover or focus; sweeping across the sidebar moves only
  the glyph under the pointer.
- Disabled rows stay still; the current destination still answers. Content rows
  (projects, threads, chats) keep static icons.
- A plugin destination may join under the same contract. The Host marks every
  destination row, including a space's `SidebarRow`s, with
  `data-nav-icon-host`, and the plugin's stylesheet keys its motion off that
  ancestor's hover and focus-visible states.
- Motion moves parts; it does not reshape them. Judge it at 16px: a part that
  appears arrives on opacity rather than hopping pixel rows and is at least 2.5
  units wide, and two strokes a unit or two apart are never drawn together.

### Welcome backdrop

The welcome composer may sit on a field of small monospace characters that light
up as gusts of wind pass over them. The field is decoration, never content: hidden
from assistive technology, never focusable or blocking the pointer, and nearly
empty behind the heading, composer, and suggestions, so it moves in the margins.

- The wind keeps no time: it surges and slackens, gusts change shape and arrive
  off the beat, and nothing repeats on a fixed rhythm. A gust lights first on the
  side it is heading for.
- Characters use the tertiary-text ink. Strength is set by contrast, not opacity:
  a fully lit character reaches about 1.45:1 against the background in dark
  themes and 1.32:1 in light ones. Only a click brings in `--accent`, up to three
  times the plain light.
- The field fades in over a few seconds, runs at about 25 frames a second, settles
  after three minutes without input, and stops while the window is hidden or
  unfocused. Opening a conversation or switching to another main view hides
  the field and pauses drawing and pointer interaction. Returning to Welcome
  reuses the same canvas and WebGL context while the conversation view is
  retained. Release the field's resources when that view is discarded or the
  backdrop preference changes, without forcing the WebGL context to be lost.
- The pointer lights the characters beneath it. A click off any control sends a
  front outward from that point that pushes the wind, carries the accent briefly,
  and leaves a faint afterlight; the front is never a drawn circle.
- Reduced motion draws one still frame. Without hardware WebGL2, with increased
  contrast, or with forced colors, nothing is drawn.

## Controls

### Action hierarchy

Decide the hierarchy before choosing a treatment. Each immediate decision area
has at most one primary action.

Primary actions use neutral inversion: a `--text-primary` fill and `1px` border,
`--bg-primary` text, weight 600.

Secondary actions use a neutral frameless fill: a subtle `--text-primary` tint
(~6%, hover ~11%), a transparent border reserved in the box model, and
`--text-primary` text. Ordinary management actions (Manage, Configure, Refresh,
repeated row controls) are secondary unless they are the one immediate
submit/continue action. They never use decorative gradients, accent-tinted
borders, glow rings, or provider colors.

Tertiary actions are transparent text/icon controls with neutral hover feedback,
for inline affordances, low-frequency commands, and compact toolbars.

Destructive actions use explicit copy such as Delete, Remove, Discard, or Stop.
The danger affordance is a frameless `--error` fill (~10% tint, hover ~18%) with
`--error` text, not a bordered outline. Keep surrounding chrome neutral and
require confirmation where appropriate. An icon-only delete uses the icon-button
danger tone; a reversible remove (a blocked domain, a download record) stays
neutral.

The hierarchy follows the surface, not the verb:

- A dialog footer sits on the standard band and carries at most one `primary`;
  Close is `primary` only when it is the footer's sole action.
- Retry is `secondary`; it becomes `primary` only as the sole action of an error
  state.
- A decision inside a card or review footer makes the accepting choice `primary`
  and the others `outline`, matching the approval composer.
- An app banner pairs an `outline` principal action with a `ghost` dismissal.
- A settings page or segment has one principal action (see Settings groups).
- A small mutually exclusive choice is the shared segmented control, never a row
  of hand-styled toggles. Its selected segment is a raised neutral surface, not an
  accent fill.

Quiet actions are the one control with no hover feedback. Reserve them for text
that is primarily a label and only secondarily a target (an agent name, a
provenance line). A quiet action inherits the surrounding size, weight, and line
height rather than moving the text onto the button band. Focus must stay visible,
and the affordance lives elsewhere: a chevron beside it, or a tooltip naming the
action. A row keeps at most one quiet action.

Inline references and subagent names are not quiet actions. They answer hover by
lifting their text to `--text-primary` (see Inline reference chips), the one hover
treatment a text-only target may carry; never a fill, border, or pill around the
words.

### Buttons

Labelled actions use the shared button; icon-only actions use the shared icon
button (see Icon buttons). A button has a variant (hierarchy) and a size
(footprint):

- Variants: `primary` (neutral inversion, the one immediate action), `secondary`
  (frameless neutral fill, the common action), `ghost` (transparent tertiary),
  `danger` (frameless semantic fill, with explicit Delete/Remove/Stop copy),
  `accent` (restrained brand, never the default create/save/manage), `outline`
  (bordered on a `--bg-secondary` fill), `outlineGhost` (the same frame without a
  fill).
- Sizes: `default`, `sm`, `toolbar`, `prominent`, `icon`, `iconSm`.

Buttons are frameless by default. Every variant reserves a `1px` border but only
`outline` and `outlineGhost` paint it, so switching between fills and frames never
shifts height or alignment. A visible frame is reserved for special or important
framed actions:

- `outline` for open-target controls in the file viewer (even when icon-only) and
  for the non-accepting choices of a card or review decision.
- `outlineGhost` for a framed action inside a card that already has its own
  surface, such as a transcript card's open, preview, and review actions at the
  `toolbar` size. Undo beside them stays `ghost`.

Buttons that share a row share one control band. A surface picks its band once,
by size or by rescoping the band tokens (`--button-height`, `--button-height-sm`,
`--button-radius`, `--button-padding-x`); nothing opts in per control.

| Band | Text buttons | Icon buttons, fields, selects | Where it applies |
| --- | --- | --- | --- |
| Standard (`default`) | `32px`, pill, `13px`, `12px` inline padding | `32px` / `8px` | every surface not named below, including dialogs |
| Compact (`sm`) | `28px`, pill, `12px`, `10px` padding | — | a denser row inside a standard-band surface; the plugin Install action across browse, manage, and detail |
| Catalog top bar (`toolbar`) | `28px` / `10px` / `13px`, `8px` padding | `28px` / `10px` | every control in a catalog or Builder top bar, including compound triggers |
| Settings surface (token scope) | `28px`, pill; `default` and `sm` share the height | `28px` / `10px` | everything inside the settings surface |
| In-app browser toolbar (token scope) | — | `28px` / `10px`, including the address field | the browser toolbar |
| Prominent (`prominent`) | `38px`, pill, `13px`, `18px` padding | — | one standalone high-emphasis call to action |
| Viewer chrome | — | `16px`, `24px`, or `28px` | a viewer tab slot or toolbar that already reserves that footprint |
| Transcript row actions | — | `24px` / `6px` | copy, fork, and edit on transcript rows and blocks |

Text buttons use the `--button-text-radius` pill at every size; only `toolbar`
keeps the `10px` band radius. The `icon` size is a `--button-height` square on
`--button-radius`; `iconSm` is a fixed `28px / 6px` square. Icon+label controls
keep a `6px` gap. Compact bands are shorter because they run a strip of many small
controls rather than one decision, which also lets a settings group's header
action fit inside its header. Dialogs open outside the settings surface and keep
the standard band.

The prominent size is a deliberate exception: the single primary button in a
focused setup or install dialog, or a lone full-width confirm. When one shares a
row with other buttons, raise the others to its height. A warning that explains
that decision sits above the button and carries no action of its own.

Action labels trim to cap height so text centres optically; icons sit outside
the label. Loading overlays the spinner without changing the control's footprint
or accessible name.

Settings and catalog header actions carry their glyph when the verb has one (Plus
for create, trash for Delete, refresh for Refresh) at `15px` with the `6px` gap.
In the Builder toolbar, Create is `primary` and Preview/Edit is `secondary`.

### Icon buttons

Icon-only controls use the shared icon button, frameless by default:

- the footprint and radius of the band it sits in (see Buttons), overridden only
  where the band table names another footprint;
- transparent surface with a reserved `1px` transparent border;
- `--text-secondary` icon, with a neutral hover fill (`--bg-hover` +
  `--text-primary`);
- a pressed toggle (code-block wrap, file-review wrap, the catalog filter, an
  explorer toggle) uses the neutral active tone; the accent tone is kept for live
  states such as a running screen view and never becomes an accent border;
- an open menu or popover trigger shows a neutral fill; opening ordinary chrome is
  not a selected accent state;
- the neutral hover, open, and pressed fills are translucent ink (`--bg-hover`,
  and `--bg-hover-strong` for a pressed toggle under the pointer), never an opaque
  surface step;
- destructive icon-only actions use the danger tone rather than a painted red
  border.

The shared hover, focus, disabled, open, and danger treatments apply at every
footprint. A visible neutral frame (`--bg-secondary` + `1px` `--border-default`)
is opt-in and reserved for special or important icon controls.

Thread List icon actions answer on the foreground alone. The thread or project
row already owns the hover and current-state surface, so its compact actions and
section-header actions stay transparent through every state, moving their icon
from the quiet foreground to the primary one; a second rounded surface inside a
highlighted row reads as a box on a box. Focus-visible keeps the shared outline.
Pin may use its filled icon instead of an active background. Archive stays
neutral because archived threads are recoverable. These rows carry a details card,
so their tooltips take the block axis (see Hover annotations).

### Shared icon actions

Recurring icon actions are single shared components, so every surface draws them
the same way:

- **Copy** is frameless on every surface, including error blocks and diagram
  toolbars. It confirms in place by swapping to a neutral check that lifts to
  `--text-primary` and relabelling its tooltip, with no toast and no status hue. A labelled copy action (Copy link in a
  dialog) is an ordinary button.
- **Dialog close** is a `30px` borderless button with a `16px` X and neutral hover
  feedback, top-right, aligned with the header badge row. A dialog may place it
  but never recolor or fill it.
- **More actions** is the horizontal ellipsis at `16px`, announced as a menu
  trigger with its expanded state and a tooltip repeating its label. It takes the
  footprint of its band and opens the shared context menu; a feature does not draw
  its own bordered popover.

### Compound triggers

Compound triggers combine a principal action with a menu of related commands. Both
segments share one intent and one size and meet flush: the group clips the outer
corners while each segment drops the radius and border on the shared edge, so the
pair reads as one control without a doubled seam. The outline variant reads as one
neutral outer frame. Hover changes only the hovered segment. The menu glyph sits at
reduced opacity so the chevron reads as an affordance rather than a second action.

Emphasis is carried by intent: `primary` for the principal action of a surface
(the catalog create control is the reference), `secondary` for quiet compound
triggers among other chrome.

Use the shared split button rather than composing a pair, chevron, and menu per
feature, so geometry, keyboard navigation, outside-click dismissal, and focus
restoration stay identical. A compound trigger takes the height of its band.

### Status menu buttons

A compact status menu button combines a current-state label with an overflow menu
when a repeated row would otherwise expose several competing actions. It is a
state affordance, not a second primary action:

- the trigger takes its surface's band and carries the shared status indicator, a
  concise neutral label, a trailing chevron, and a persistent `1px`
  `--border-default` outline;
- hover and open may strengthen the neutral fill and border together, never into
  an accent border;
- it opens the ordinary shared menu; destructive commands remain explicit danger
  items and require confirmation when they revoke durable authority or delete
  data;
- a required next step such as Install, Connect, Add, or Review stays a direct
  button instead of hiding in the menu;
- loading disables the control and shows one in-control progress signal;
- keyboard open/close works and focus returns to the trigger after the menu
  closes.

The visible frame is a deliberate exception to the frameless rule because the
trigger combines status and menu. Workspace-level app connection rows are the
reference: `Connected` combines status with Reconnect and Disconnect. A
reversible on/off choice uses a pill switch instead.

### Scrollbars

A scrollbar is a control, sized by what the pointer must catch rather than by how
much ink it spends. `--scrollbar-size` is the grab target and
`--scrollbar-thumb-inset` insets the painted slider inside it, so the bar reads
quiet while staying easy to grab. This matters most at a window edge, where a
frameless window reserves a resize border; a target no wider than that strip is
caught by the window, not the thumb. The thumb carries a minimum length so it
stays grabbable on long documents.

Three neutral states: `--scrollbar-thumb` at rest, `--scrollbar-thumb-hover`
under the pointer, `--scrollbar-thumb-active` while dragging. Tracks and corners
stay transparent.

Features do not set `scrollbar-width`: Chromium treats it as overriding the shared
geometry entirely. Use it only to hide a scrollbar deliberately (`none`); a region
that needs to reserve the gutter uses the shared stable-gutter treatment.

## Status and loading

### Status indicators

A status indicator is one glyph that says what state something is in, read with
the label beside it. Every surface uses the same one.

The shape never varies: an 8px non-shrinking circle centred in a fixed 14px box.
The box does the alignment, so indicators in adjacent rows line up without
per-use nudging, and a spinner or icon can take the indicator's place without
moving the text.

The indicator precedes and belongs to the label it describes. Colour lives in the
indicator alone: the label stays `--text-secondary`, and a failure reason follows
as ordinary neutral text.

Five fills carry every state:

- `--success` for the state worth noticing: running, in use, connected where being
  connected is the point;
- `--warning` for degraded but recoverable, and for work waiting on a decision
  the reader has to make;
- `--error` for failed or blocked;
- `--info` for a step the reader confirms rather than judges;
- `--text-dimmed` for every quiet state (ready, idle, offline, unknown), which the
  label distinguishes in words.

There is no hollow, dashed, or translucent variant. A transitional state
(connecting, testing, restarting, a turn still running) shows the shared spinner
in the indicator's box rather than a colour, because a colour would claim a result
that does not exist yet; the spinner reads at the row's own text colour, the same
in a background project's rows as in the foreground's, never the dimmed tone of a
row's timestamp. When the
label does not already name the state, the indicator carries its own accessible
name.

### Badges

When the state is the whole content rather than an attribute of a row, use a
badge: the tinted surface tokens (`--success-bg` and siblings) with the reading
ink (`--success-text` and siblings), and no indicator inside. A badge and an
indicator never appear together for the same fact.

The tint is the whole badge; it carries no border, because a frame makes a state
look pressable. In a dense list the badge takes the compact size (the row's
secondary type at ordinary weight in an `18px` pill), sits inside the row's
height, and truncates rather than pushing the title. A selected row keeps the
badge's hue. A state's hue comes from the fixed status tokens, with one exception:
the sidebar's Needs input pill uses `--accent-text`.

### Reporting only trouble

A settings surface says nothing when everything is fine. An all-clear badge, a
Status section that only ever reports health, or a confirmation the reader never
acts on does not earn its room. Show trouble instead: a notice at the top of the
page, before the settings it explains, naming what is wrong and the way out.
Merely quiet states stay in their row, as an indicator or plain secondary text.

Words that classify rather than report (default, custom, customized, a tier name)
are labels, not status: no pill, border, or fill. Set them in the hint size on
`--text-dimmed` beside the title they qualify, and drop the ones a section heading
already says.

### Loading and progress

Loading is communicated by a placeholder shaped like the content that will
arrive, not by a generic spinner or a "Loading…" label. The shared skeleton is a
`--bg-tertiary` block on a pulse; the pulse is the running signal.

- Known-shape content (a plan, a list, a card grid) gets a shape-matched skeleton.
  Reserve the spinner for shapeless, indeterminate waits inside a control: a busy
  button, an inline refresh, a connection check, a running turn in a list row.
- There is one spinner: a track ring carrying a three-quarter arc, both in the
  current text colour at a twelfth of its diameter, turning once per
  `--animate-spinner`. It borrows the ink of whatever it sits in, so no wait claims
  the accent. Size it to its box; never give it a hue, a thicker ring, or a second
  animation.
- Partial content renders as it arrives. Keep pulsing skeleton rows only for what
  is still streaming; never hold arrived content behind a spinner.
- One running signal per surface. If a surface already shows it is working (a
  shimmering label, growing diff text, a streaming caret), do not add a spinner or
  an elapsed-time counter beside it. The running tool row keeps only its shimmering
  label and, for file edits, its diff stats; elapsed time belongs to the turn
  activity line. Its label ends without an ellipsis ("Reading notes.md", "Running
  npm test"), on Desktop and mobile alike.
- A shimmering label dims to `--shimmer-base` and, every four seconds, carries one
  highlight that reaches `--shimmer-peak` only at its centre. The band is half the
  label's width up to 80px and crosses at a steady 450px per second, taking at least
  one second. Under reduced motion the label stays dimmed and still.
- Loading regions are marked busy; content-free skeletons announce the loading
  state, and the skeleton blocks themselves are hidden from assistive technology.
- Reduced motion stops the pulse but never the meaning: the skeleton still reads as
  a placeholder.
- A page load in the in-app browser runs a 2px accent bar along the toolbar's
  bottom edge, pulsing on opacity and hidden from assistive technology; the
  Reload/Stop control carries the state. Under reduced motion it is a static rule.
- Opening a thread before its record arrives shows only a centred 20px spinner in
  `--text-secondary`, hidden for its first `400ms` so a quick switch paints
  nothing. It has no caption.
- An unloaded stretch of transcript history is a `144px` blank gap with no skeleton
  or spinner. It loads well before it reaches the viewport, and a skeleton of turns
  not yet read would promise a shape it cannot keep.

The workspace launch transition has no caption: the brand mark alone is the
running signal. Light rises up its body gradient as one wave every 3.6 seconds,
leaving the face colours alone; the mark never changes size or moves. The wave
animates opacity only, and the loop rests on the plain mark at its ends, so the
handoff from the Welcome logo never pops and reduced motion leaves the mark still.

## Overlays

Every overlay sits on the opaque elevated surface and follows the border rules in
Surfaces and elevation, tooltips included.

### Menus, popovers, and pickers

Floating menus, context menus, select dropdowns, compact popovers, and command
palettes share one overlay language:

- one solid, opaque elevated surface with no gradient or translucency, so every
  menu looks identical regardless of backdrop;
- menus and popovers share one stacking layer (`--z-popover`); whichever opened
  last sits on top, and only tooltips (`--z-tooltip`) rise above it;
- a popover anchored near a panel edge opens toward the panel's interior so it is
  never clipped;
- a context menu opens below the pointer and, when its measured height does not
  fit there, above it, so it never runs past the window edge;
- frames are borderless and separated by shadow; a submenu, flyout, or stacked
  overlay carries one hairline on the overlapping edge only;
- a submenu opens beside its row on whichever side fits, stays inside the window,
  and stays open while the pointer travels toward it through the triangle between
  the pointer and the submenu's near corners;
- action menus and dropdowns use `--menu-surface` and a compact outer
  `--menu-shadow`. The surface follows the theme's neutral colors and contrast.
  Rows are borderless at rest. Hover, keyboard highlight and open submenu
  rows use `--bg-hover`.
- focus-visible rings remain available for keyboard accessibility.

The thread sidebar and thread-header overflow menus are the reference treatment.
Active channel bindings show as a quiet pill beside the thread title (channel icon
and chat name).

Field selects keep their trigger width fixed when opened, and the popup menu
opens immediately at its own readable width, capped to the viewport. A select at
the trailing edge of an inline settings row sizes its trigger to the selected
label (bounded with an ellipsis for very long labels) using compact spacing
between any leading icon, label, and chevron. Form-fill selects in stacked
fields, dialogs, or multi-column rows fill their container. Trailing settings-row
select menus right-align to the trigger's trailing edge and use preset minimum
widths (220px for standard single-line options, 300px for options with
descriptions) independent of the trigger width.

### Tooltips

A tooltip is the one overlay that is pure annotation: it takes no pointer events,
disappears on the next pointer move, and is never a place the user travels to.

- The surface is the current theme's elevated overlay (`--tooltip-bg` /
  `--tooltip-text`), the same as menus.
- A `1px` `--tooltip-border` frame mixes the tooltip text color at 5% with
  transparency in both themes. A compact `0 8px 18px #0f172a33` shadow carries the
  lift, with `20px` superellipse (`1.5`) corners and `5px 12px` padding for ordinary
  tooltips.
- Type is `--type-secondary` (12/16); the keycap chip is sized to its 16px line.
- Copy stays short. The single-line form clamps at 320px with an ellipsis; only a
  genuine explanation takes the multiline form, which wraps to 32rem.
- A tooltip inside a row that carries a details card takes the block axis (see
  Hover annotations).
- A control's tooltip is always this shared tooltip, never a native `title`. A
  native `title` is kept only to reveal the full value of truncated text, a
  truncated control label included.

The Token HUD usage card shares the tooltip frame, surface, and shadow to remain
distinct where it overlaps the composer card. It keeps the compact card's `10px`
corners and `10px 12px` padding. Figures are never joined into one line of text.
Tokens, turns, and cost lead the card as three equal columns, each a `--type-ui`
medium value over an 11px `--text-secondary` label. Models and followed chats are
rows whose figures sit in shared right-aligned tabular columns: tokens in
`--text-primary`, share and cost in `--text-secondary`. Totals across followed chats
close the list as a row above a `--border-subtle` hairline. A chat that used one
model names it beside the title and shows no bar.

### Keyboard shortcuts

Shortcuts, in tooltips and everywhere else, use one continuous chip:

- one chip per shortcut, keys joined by `+` (`Ctrl+Shift+M`), matching menu rows;
- alternate shortcuts stay separate chips divided by `/`, so "Enter or Shift+A"
  never reads as one chord;
- the chip is a flat 16px box in the UI face at `--type-hint`, with no keycap
  emboss or per-key frames;
- each key remains its own keyboard element for assistive technology; the joins
  are drawn, not typed.

### Hover annotations

A tooltip names the control the pointer is on. A details card describes the row's
subject: its project, its branch, when it last ran. Metadata that only identifies
a row lives in the card instead of in a column the list must reserve (see
Selection rows). Both are true at the same moment, so they coexist: closing the
card when the pointer reaches the row's actions would blank out the context the
reader is acting on.

A details card names its subject in full, since the row it describes may cut the
name: a long title wraps, and only past three lines ends in an ellipsis. A mark or
time beside the title stays level with its first line. The card's title carries no
native tooltip.

Details cards and hover cards enter by fading in place and close at once. They never
slide or scale, because moving text jumps by a pixel as the entrance ends at
fractional display scales.

Each annotation owns one axis:

- a row's details card owns the **inline** axis: `right`, mirroring to `left`
  when the card would leave the viewport;
- every hover-revealed control inside that row owns the **block** axis: `top`,
  mirroring to `bottom`.

Mirroring happens inside an axis, never across it. A row's action rail sets the
axis once for all its actions. Menus and popovers opened by those controls are
places the pointer travels to and keep their own positioning. Any menu, including
a row's context menu, is a layer above the row: opening it closes the row's
details card and tooltips, and they stay closed until the menu does. A picker
opened from inside a details card, such as a project's icon picker, belongs to the
card instead: the card stays open while the pointer is on it, and Escape closes
the picker before the card.

A tooltip opens after a 300ms hover, or at once on keyboard focus. Entering a
control while another tooltip is open or within 400ms of one closing skips the
delay, so scanning a toolbar does not wait at every control.

A tooltip is placed against the control's drawn box. An out-of-flow rail action
must still anchor to what is drawn (or reserve its footprint), not to a collapsed
wrapper that would place the label at the row's centre.

The card shares the tooltip's elevated surface but, unlike a tooltip, the
pointer can travel to it. It tucks under the row's trailing edge with the single
hairline on that overlapping edge, opens on a delay, and closes after a short
grace period. Groups inside the card are split by a `--border-default` hairline
inset by the row padding.

### Toasts

Toasts are transient cards in one stack centred on the window, 48 px from the
top of the viewport. A toast is either present or gone: there is no remaining-time
bar, hovering or focusing the stack holds every card, and a repeated identical
notice replaces its twin. A card drops in from above and leaves upward.

- Levels are `info`, `success`, `warning`, and `error`. Errors auto-dismiss like
  everything else; a toast that must persist says so explicitly.
- `info` is the neutral card. The other three tint the whole card (surface,
  border, title, icon, close, action), so an outcome read in passing does not
  depend on a small glyph. The tint is mixed into the elevated surface, keeping
  the toast opaque. Readable content uses the level's `-text` colour.
- A toast reporting the outcome of something that already showed an in-flight
  toast replaces that notice.
- An arrival is not an outcome. A toast offering something newly possible (a
  plugin just installed, offering Try now) stays the neutral card with that
  thing's identity mark in the leading slot. Tinted levels report a finished
  outcome and keep the level glyph. Either way the title names the subject.
- A card is as wide as its content, centred, and capped at the conversation
  reading width. Until the stack is hovered only the cards take the pointer, so
  the empty width around a narrow card never blocks the header.
- The title is one medium-weight line in a 24px box, matching the icon, action,
  and close, so a one-line toast is a 42px card. A description adds a quieter
  second line, and the actions then move to their own row below.
- The action is a filled `secondary` pill, tinted to the level on a tinted card;
  it is the one thing on the card that may carry a fill. Close stays a frameless
  icon button.
- Offer inline Undo only when a compensating server call exists (archive and
  unarchive). Perform the change immediately and let Undo reverse it; never defer
  it until the toast expires. Permanent deletes keep their confirmation dialog and
  offer no Undo.
- Offer a forward action such as Try now only when the notice itself made that
  destination reachable in one press.
- The stack is one polite live region; individual cards do not raise alerts.

### Dialog headers

Dialogs with an identity icon share one header treatment:

- The icon sits in a neutral rounded badge: a ~36px square, `8–9px` radius,
  `--bg-tertiary`, glyph at `18px` in `--text-secondary`. A bare icon is not used.
  When the subject has its own artwork (a skill or plugin avatar), that artwork
  takes the badge's footprint instead of nesting inside it.
- The title sits below in `--type-heading` (weight `600`, `--text-primary`); never
  hero-scale type.
- An optional one- or two-line description follows in `--text-secondary`.
- Close is the shared dialog close (see Shared icon actions). A dialog-level
  overflow menu sits to its left, not beside the title.
- A dialog previews its subject; it does not double as a place to change its
  state. Enable/disable switches stay in the manage surface that owns them.

The badge stays neutral unless the dialog's whole purpose is a semantic state.

### Dialog layout

Modal dialogs share one frame: the scrim, a neutral elevated frame, and a `24px`
inset on every side. The header and footer stay fixed; only the body between them
scrolls. The body reserves a stable gutter on both edges so its content keeps the
same `24px` inset as the header and footer while the scrollbar sits in the frame's
right inset, never against the content. A bounded list inside a dialog may scroll
on its own while the text above it stays put. Without a box of its own, it runs the
full frame width so its scrollbar sits in that same inset, and it is cut through a
row to show there is more. The frame itself never scrolls. Command palettes and media
viewers are not dialogs and keep their own shells.

### Dialog actions

A dialog footer follows the Action hierarchy.

Transient choice dialogs (short-lived destination and branch/changelist choices)
may omit a visible Cancel when backdrop click and Escape both dismiss safely and
no operation is running. Destructive confirmations, long forms, edit modes, and
running/error recovery flows keep an explicit Cancel or Close.

Workspace onboarding keeps its circular step navigation and selection cards,
which express progress or choice; only its regular actions use the shared button
variants.

### Reply selection overlays

Reply text selection actions form a content-sized horizontal strip with a subtle
internal separator and no reserved action slots, on the opaque elevated surface
with neutral hover and compact controls. Its comment editor is a separate width
mode. One active overlay per window follows the selected range and stays inside
the viewport. Reply and composer text context menus use native platform chrome
and editing commands.

## Inputs

Text inputs, textareas, selects, search boxes, and picker triggers stay neutral:

- use `--bg-primary`, `--bg-secondary`, or dedicated input tokens such as
  `--composer-input-background`;
- use `--border-default` for a bordered field's rest state;
- use `--border-active` for a bordered field's focus border, never `--accent`;
- use `--text-primary` for values and secondary/dimmed tokens for placeholders;
- do not use brand or semantic fills for ordinary input backgrounds.

### Focus and hover

A bordered field's focus indicator is its own border, and nothing else. Focus
moves the border to the neutral `--border-active`; it never turns accent and never
adds an outline, ring, or glow, which would read as a second frame. Typing is not
an accent moment. A field with no border at rest gains none on focus: the caret
marks it. The global focus-visible outline remains only for elements with no focus
treatment of their own. This holds for every field shape below and for composed
fields.

Fields carry no hover state. The pointer usually rests inside the field it just
focused, so a hover border would hide the focus border exactly when it matters.

### Field shapes

Three shapes exist, the first two `--bg-primary` with an `8–10px` radius:

- bordered at rest with `--border-default`, moving to `--border-active` on focus.
  This is the default, and dense multi-field forms use it.
- frameless: no border in any state. A simple action dialog's single message or
  objective input (commit message, thread goal) is the reference.
- bare: no frame, fill, or sizing of its own, for the inner field of a composed
  control (a search row, a combo box, an input with a trailing action). The shell
  paints the frame and owns the focus state. A bare field never appears alone.

Validation combines copy, border/icon treatment, and semantic tokens without
taking over the form.

### Shared field components

Desktop-owned text fields, textareas, selects, checkboxes, and editable
suggestion fields use the shared field components, so height, radius,
placeholder, focus, invalid, disabled, menu, and keyboard treatments stay
identical. A field owns its height; callers place it and pass only genuine
deltas. A native control remains only when it is visually hidden and supplies
semantics, or is an inline editor in a canvas surface that already follows the
focus rule. Third-party content in sandboxed views is outside this rule.

A secret field in Settings shows only what was typed into it. A saved secret never
comes back to the client, so the field stays empty and fills its placeholder with
dots, which change to "Leave blank to keep it" on focus. The eye that shows the
value is disabled while the field is empty. Where the saved value is optional, a
clear button beside the eye removes it, and is there only while the field is empty.

Shared number fields hide native spin buttons without replacing them. They keep
numeric semantics, keyboard stepping, and the range and step set by the caller.

Desktop-owned colour choices use the shared colour picker dialog, never the native
colour input. It contains a Hex field, a saturation/value plane, a Hue control,
and explicit Done/Reset actions: edits preview, Done commits, Reset clears the
override, and every other close path cancels. Opened from a control, it anchors
beside that control, previews live in it, and restores the original value on
cancel (including on scroll or resize). The system file chooser stays native.

### Search and filters

Search is one composed control: a pill-radius shell with the search glyph and a
bare field. The shell looks the same at rest and on focus. When filters exist,
one compact filter icon sits beside the shell at its height and opens filter
dimensions as submenus; pages do not put a row of selects beside search. While any filter applies, the icon shows the neutral
active tone. Filter dimensions use leading icons only when every peer has one;
the selected option uses a trailing check.

### Editable titles

An always-editable page or detail title reads as text rather than a form box. It
stays frameless while focused; the caret and selection communicate editing.

### Headings that name a selection

An entry heading or a group title may name the place the next action runs, or
the place a group belongs to, and let that name be changed in place, rather than
repeating the choice in a control beside it:

- the name keeps the heading's family, size, weight, colour, and spacing, and
  gains no pill, chevron, border, or background;
- a `1px` dotted underline in `--text-tertiary` at a `4px` offset is the only
  resting affordance; hover and open move text and underline to
  `--text-secondary`;
- punctuation stays outside the underline in every locale;
- the heading and any control offering the same choice open the same menu;
- an entry heading's menu opens above it, away from the input below; a group
  title's menu opens below it. Either flips only when there is no room;
- changing a workspace from a group title keeps the current view;
- with nothing to name, the heading drops the clause and the control beside the
  input asks for the choice. The heading never names a place that does not exist.

An entry heading carries no second line repeating what the input's placeholder
and state already say.

## Composer

- On the welcome screen the input card sits where it sits in a conversation: at
  the bottom of the conversation column with the same insets, so sending the
  first message does not move it. The heading sits in the upper half of the
  column, bottom-aligned with 96px to spare; in a window too short for both, the
  heading keeps 24px from the top and the card follows it.
- At narrow widths, the input card keeps one action row. It first reduces
  secondary labels and model details to icons, then removes optional context,
  model, goal, and mode controls as space requires. Command, permission,
  microphone, and send or stop stay available. The context row below the card
  stays on one line the same way, dropping secondary labels and status before
  project and location, with accessible names kept for icon-only controls.
- Queued messages show image thumbnails to the left of the one-line message.
  Hovering or clicking truncated or multiline text opens a scrollable preview
  of the full text alone. Its bottom edge meets the top edge of the queue
  without a gap or overlap, including when the queue has multiple rows.
  Thumbnails stay in the row. A message with only attachments has no text preview.
- The primary composer uses `--composer-input-rest-border`, so the light theme
  has a subtle frame while the dark theme can stay effectively frameless. Focus and
  hover leave that frame unchanged; the caret is the focus cue.
- Approval, question, and plan-confirmation composers take the composer's place
  with the same frame.
- The `@` and `/` menus share one row shape: a small leading icon, a bold name,
  and dimmed secondary text (folder path, description, or origin) that follows
  the name on the same line and truncates at the row's end. The name keeps at most
  60% of the row.
- The action row holds model, context-window, and send. The context row below the
  card holds project, Run on, work location, branch or changelist, and provider
  usage (right after the branch). When subagent providers also report usage, their
  bare 13px marks follow the active provider's reading after a quiet hairline inside
  the same transparent pill, up to three before a plain `+N` count, with only a
  blocked provider's mark tinted in `--error`. Context-row chips share one 28px
  footer pill in `--composer-footer-text`, and menu-backed chips open upward.
  Action-row selectors (permission and model) and below-card controls (Run on,
  work location, environment, branch, and changelist) omit trailing chevrons;
  only the Welcome project picker keeps a quiet static downward chevron
  (`13px`, `--composer-footer-muted`). The work location pill (`Local` /
  `Worktree`, or `Work locally` / `New worktree` on Welcome) is a direct
  toggle. At rest it shows the local laptop
  glyph or the sidebar's worktree glyph. On hover or keyboard focus when
  switching is available, it crossfades its leading glyph on opacity in one
  15px cell to a bidirectional swap glyph without moving or scaling, and its
  tooltip names the current state and target action. When switching is
  unavailable (while a turn runs, inputs are queued, or worktrees are
  unavailable), the label keeps its colour without a hover fill or glyph swap
  and the tooltip explains why. The context
  row is centred between the card and the bottom of its panel, 10px above and
  below, in every composer that has one; a composer without it keeps 14px below
  the card. The row keeps its 28px height while it is empty, so provider usage or a
  plugin readout that arrives late never moves the composer.
- Every capsule in either row is transparent at rest, takes
  `--sidebar-control-hover` on hover and keeps it while its menu is open, so
  opening a menu does not change the fill, and shows an accent outline only for
  keyboard focus. The label keeps its
  colour; there is no pressed fill and no opaque fill.
- Send is one 32px button whose glyph follows the turn: Send at rest or with a
  draft to steer or queue, Stop while a turn runs with an empty draft, a spinner
  while stopping. The glyphs crossfade on opacity in one cell, so the control
  never moves or scales.
- The `+` trigger and microphone are round, frameless icon controls with the
  composer hover fill and a neutral fill while open or recording, at the height of
  their neighbours.
- Voice duration and its microphone/stop button form one non-shrinking, centred
  group with an 8px gap. The duration keeps a 32px minimum width, tabular
  numerals, right alignment, and no wrapping, independent of toolbar gaps. The
  primary action stays outside the group. Voice buttons are 32px standard and
  28px compact.
- A streaming dictation writes its live transcript into the editor at the caret.
  New words fade in from `--accent-text` at 20% opacity to the text color over
  500 ms, staggered 30 ms per word up to 120 ms. Reduced motion shows them at once.
- A hidden live transcript collapses the editor to zero height over 220 ms
  (`cubic-bezier(0.2, 0, 0, 1)`) and fades it over 150 ms, leaving the footer.
  Showing it reverses the motion, with the fade 40 ms behind. Reduced motion
  switches at once.
- The streaming recording's waveform area spans the remaining toolbar width as
  one frameless, pressable toggle. With Plain effects it holds the bar waveform
  and takes the composer hover fill. With Colorful effects it stays empty and
  unfilled over the ribbon, with a tooltip and the configured interaction cursor. Its
  first-use hint is a feature guide control hint.
- Appearance › Composer effects controls typing and voice input feedback on
  conversation and welcome Composers regardless of Agent, Plan, or Creator mode.
  Colorful is the default. While recording, the microphone level drives a low, theme-aware
  particle ribbon inside the bottom edge of the card instead of a toolbar
  waveform.
- When the user sends or stops an active recording, the ribbon breaks into
  sparse colored trails. They sweep along the card's bottom edge, then rise to
  the center of the Send or Stop control and disappear. Cancellation fades
  without a sweep. Transcription, deletion, and sending without an active
  recording do not trigger effects. Effects do not change layout, take focus,
  or intercept input. Reduced motion keeps the feedback still.
- With Colorful effects, Appearance › Typing effects answers committed typing
  with the ribbon's square dots and colors, drawn inside the card under the
  text so a new character always reads. Each keystroke steps the color along
  the palette. Rhythm is the default and layers by key, word, and sentence: a
  keystroke raises a short crest in a dot wake under the line, a finished word
  blooms in dots beneath it, and a sentence ends with a small spray of square
  sparks above the caret. Bloom, Sparks, Resolve (dots settle under each new
  character), and Wake each play one layer alone, and Off turns typing effects
  off. With an input method, each composing keystroke answers with a fainter,
  sparser pulse at the caret, and committed text plays the effect across each
  committed character in turn, with Rhythm blooming beneath the whole phrase.
  Paste and typing while recording do not trigger them.
- With Colorful effects, the Composer mascot listens while recording: it leans
  toward the input with the voice level and sound arcs pulse beside its face.
  When the trails reach Send or Stop, a short stream of the ribbon's colors
  rises from that control into the mascot, which gulps it with a squash and a
  ring that closes on its screen.
- Plain disables the particle ribbon and shows the neutral bar waveform across
  the remaining toolbar width while recording. Both choices keep the same
  timer, stop, send, and transcription controls and behavior.
- Footer mode pills (Plan, Creator, Goal, a custom agent) are frameless 24px pills with an
  8px inset on both sides. At rest they show their mode icon; on hover or focus
  they take the hover fill and the icon becomes a circled clear mark. The
  current-goal status pill shares the inset and radius. Creator uses the hammer
  glyph and sits after Plan or the custom agent and before Goal.
- A Creator thread's mascot holds the plugin core and wears the HUD visor over
  the person's own appearance, and works by crafting the core instead of typing.
  Both items are drawn as a few large planes so they read at composer size.
- Turning Creator on or off by hand plays a suit-up in place: the mascot
  crouches and spins edge-on under a light beam, the outfit swaps at that
  edge-on moment, and a hex ring and sparks burst as the core's pieces fly
  together and the visor drops (or fly apart and lift off). Loading a thread or
  switching threads swaps the outfit without it.
- Line comments and annotations each ride one attachment pill above the input:
  hairline border on the elevated surface, tertiary icon, and the count as a medium
  label, with a remove control revealed on hover or focus. Hovering or clicking
  opens its list above, start-aligned, 384px wide and at most 320px tall, with
  hairline-divided rows. A comment row shows its file reference, side, and line on
  one secondary line above the text; annotation rows lead with a tertiary ordinal.
  Row actions appear on hover or focus.
- Activity docks use the opaque `--background-activity-dock-background` surface.
  The transcript fades toward the composer behind the dock. The attached
  composer uses `--composer-attached-background` and draws the shared edge
  with a single `--composer-top-accessory-separator` hairline.

## Conversation

System notices (context compaction, forked threads, remote route changes, stream retries, and
usage limits) sit as quiet left-aligned process rows matching tool rows: a 16px icon at 1.6
stroke weight, 6px before the label, in `--text-dimmed`, with no horizontal hairlines, and a
shimmer on the label while active. An applied background summary uses that same compaction row
with one short label and no secondary text, metrics, hover content, or disclosure. Preparing a
summary has no visible state in the transcript.

The transcript uses the Conversation type scale. Icon actions on its rows take the
transcript row footprint, and framed actions on its cards use `outlineGhost` (see
Buttons). The inline to-do card keeps a thin neutral outline and no fill, so it
shows the same background as the surrounding transcript.

### Server preview cards

The server preview fills the column up to 480px wide. Its 180px picture area
above the title and address shows the top of the page, scaled proportionally
to cover the area without side gutters. A centered globe sits over a pulsing
background until the first picture arrives. The pulse stops if capture fails.
With neither a picture nor an open live page, the card shows only its action row.

### Floating transcript controls

Main and side chats keep the same gap between the latest status and the composer
or its queue. As visible rows enter or leave the queue, the transcript and the
jump-to-latest button make room for them without pulling readers away from history.

Controls that float over the transcript bottom, the jump-to-latest button and the
running changes indicator, share one quiet surface: `--bg-primary` at 70% over a
soft blur with a `--border-default` hairline and no drop shadow, so they read as
the conversation's own background rather than raised chips.

### Context handoff

A handoff is a single neutral transcript divider before the first user bubble of
the affected turn, or at the head of the turn when it has no bubble. It centers
a bidirectional switch glyph and the localized `Context handoff` label, the
previous provider mark and model name, an arrow, and the new provider mark and
model name between two hairlines. The title, switch glyph, and model names use
`--text-secondary`.
Both ends keep their marks even when they represent the same provider. A provider
without a known mark uses the generic provider icon. Hover or keyboard focus on
either end reveals the provider name without adding text to the row. At narrow
widths the divider uses compact type and ellipsizes long model names rather than
wrapping.

Here and wherever else a provider shows a mark, it is the product mark people know
beside a model: ChatGPT's for OpenAI, Claude's for Anthropic, and Gemini's for
Google. Marks are single-colour and take the surrounding text colour.

### Message markers

A user bubble holds only what the person wrote. Everything the client knows
*about* the message lives outside it.

In both light and dark themes, `--user-message-bg` overlays the conversation
with `--text-primary` at 5% opacity.

Origin goes above the bubble: a right-aligned line of small icon plus label in
`--text-tertiary`, with no pill, border, or fill, naming where the turn came from
(another thread, an automation). A message that steered a running turn carries
no origin line; its place in the turn already says so. When the origin has a
destination the line is a quiet action that lifts to `--text-secondary` on hover;
otherwise it stays inert.

Ordinary running turns keep intermediate work inline with no top `Working for` header, leaving live progress to the bottom working line, and reveal the collapsible `Worked for` header once the final answer begins or the turn completes (while interrupted turns reveal their stopped header inline without folding).

A turn with no bubble, started because a background task ended or a subagent sent a message, keeps the top
activity header hidden while running just like an ordinary turn and opens its process with the wake line
described below: a 16px icon of the task's kind (terminal for a command, the workflow glyph) or a subagent's
own avatar, 6px before one ellipsized line naming the task and how it ended (or only the subagent when it sent
a message), with tool-row spacing. On a clickable line, the icon and label lift to `--text-primary` on
hover or keyboard focus. A static line stays dimmed. A woken turn with nothing to fold keeps that line
above its reply. Once the process folds, or the turn is stopped, the timing header appears on the activity
boundary with the 16px origin icon 6px before the timing label, folding
the wake line with the rest of the process so it stays readable when expanded. On hover the icon and timing
name the origin. The icon still opens the task, while the timing toggles the disclosure. The boundary keeps
its single row, so a woken turn reads as a peer of the turn above it.

A woken turn continues the previous completed response when that turn has not
replied, or when the wake comes from background work that held the response open
(a subagent, workflow, or custom background task). A background command or
linked-chat report does not count as background work, so when the turn before it
already replied and settled, it opens a peer response with its origin on the
activity boundary instead of reopening the folded response above it. A woken turn
that continues a response adds no boundary. A subagent ending takes the subagent
ending row. A background command or workflow ending becomes a line inside the
response's process: the same icon and the hover wording as visible text. A subagent's message adds no line there: subagents report often while
the response is still working, so its work reads as part of the same process. The line is set as a tool row, with the same size, colour, icon size, and
spacing.

Special state goes into the message action row below the bubble, after the
actions, as the same small icon plus label. State is information, so it stays
visible at rest while the timestamp and copy controls stay hover-revealed.

The assistant answer's action row and completion cards appear below its final
reply once the response settles: its last turn has completed and the thread has no
background work that will continue it. An unanswered response, or an answered one
still waiting on background work, has no action row or completion cards and reserves
no footer space, with the running tasks entry below it. A Wrap Up next-step box
still shows. A continued response presents
the completion cards of every turn after its final reply, and an earlier turn's reply
reads as part of the process, without an action row or completion cards.

The Wrap Up next-step card uses the same 8px separation and 12px content inset
as the adjacent document and file-change cards. Its close icon sits at the top
right, remains visible at rest, and has its own text-free hit target. Recap and
question text wrap without running beneath it. Reply buttons wrap at narrow widths.

Tooltips on these markers carry only what the visible line does not already say,
so the part that matters (the originating thread, the job name) is not pushed past
the clamp. A marker with no extra detail has no tooltip. Accessible names keep the
full sentence.

### Block labels

The label above a transcript block (`Plan` on a plan card, `Created` on a
scheduled task, `Loaded` on a skill) names what the block is; it is not a status
chip, so it carries no pill, border, or fill. A label above a title stays below it
in weight. While the block runs, the label shimmers on its own text rather than
gaining a badge.

A label that shares its row with the block's controls forms one header row: label
left, actions right, on one vertical centre, rather than controls floating over
the card.

### Tool rows

Each tool row leads with a 16px activity icon, 6px before its summary, flush with
the reply's text edge. A group row takes the icon of the first kind it names, and
its expanded rows sit flush beneath it. The icon takes the row's text colour,
resting dimmed and lifting with the row on hover; only a declined command tints it,
in `--warning`. A failed call's row stays neutral; the failure reads in the
expanded output. Rows that already lead with an identity mark (subagents) and
cards with their own surface take none. The summary stays one line and ellipsizes.

A tool search reads as loading tools, not searching: `Loading tools` while it runs,
then `Loaded tools` followed by the loaded tools' names in dimmed monospace, or
`Found no tools`. A group row counts it as `Loaded tools`. Expanding it lists only
those names, never their descriptions, and a search that named its tools and loaded
every one of them does not expand.

A Thought row takes the same slot with a line icon at the tool icons' stroke
weight: three drops on an orbit around the core. It stays static while the
reasoning streams, because the turn's working line already shows that the turn is
thinking.

The working line leads with the thinking glyph, drawn in the row's text colour:
while the turn works, three separate drops gather, fuse into a core that swells,
and burst apart on a 3s loop; reduced motion shows one still round dot. When the
turn stops, the glyph fades out at once. Its liquid edge softens with the rendered pixel size so a 16px glyph
keeps an antialiased outline.

A running-task count on the working line reads as a quiet action in the line's
colour, lifting to `--text-primary` on hover. It
leads the label with a `·` between them so the two never read as one phrase; the
label ellipsizes and the count never does. On a stopped turn the count stands
alone behind a 6px dot that pulses in the glyph's slot and holds still under
reduced motion.

| Activity | Icon |
|---|---|
| Command run | terminal |
| Interrupted command | stop |
| Stopped background task | stop |
| Declined command | shield, `--warning` |
| File or skill read | open book |
| Text search | magnifying glass |
| File listing | folder |
| File or skill edit | pencil |
| Memory update | brain |
| Viewed image | image |
| Web search or fetch | globe |
| Discussion board read or change | speech bubbles |
| Remote machine tools | satellite dish |
| Worktree enter or exit | split branch |
| Question to the user | speech bubble with question mark |
| Any other tool | wrench |

The terminal icon is DotCraft's own drawing, shared by every surface that names a
terminal on Desktop and mobile: an 18px rounded square (4.5px radius on the 24 grid)
whose prompt chevron and cursor sit as one group on the square's optical centre.

While a row is live, four activity icons move; every other icon, and every row once
it settles, stays still. Each motion starts and ends on the still drawing.

| Live activity | Motion |
|---|---|
| Command run | the cursor blinks, the prompt rises out of the square as three output lines rise in, then the prompt returns (1.8s) |
| File or skill read | a page turns from the right leaf to the left (1.4s) |
| Text search | the magnifying glass circles a small scan path (1.6s) |
| Web search or fetch | two meridians turn across the globe (2.4s) |

When a live group row moves to its next tool, the row hands off rather than swapping:
the new label wipes in from its leading edge behind a 1em soft mask over one second,
the old label fades out beneath it, and the icon fades in. A label that only grows
for the same tool updates in place. When the row settles, the final label and icon
fade in instead of wiping. Rows that were never live do not animate. Reduced motion
shows the still icon and swaps labels at once.

A plugin-contributed MCP or native tool row, including an MCP App's leading row, leads with its owning plugin's 16px unframed icon (`composerIcon` preferred over `logo`, 2px radius) and falls back to the row's default glyph when the plugin has no icon or the image fails to load.

A message a subagent sends is activity, not an event: a successful send joins the
tool group around it, named last as `Sent a message` / `Sent messages`, so a subagent
that reports as it works keeps one group. A failed send, and a side chat's message to
its main thread, keep their own row.

The `Viewed an image` / `Viewed N images` disclosure shows one horizontal strip
aligned with the leading edge of the row icon. Thumbnails
keep their aspect ratio, up to 80px high and 320px wide within the column, with
8px corners and 4px gaps. Each thumbnail keeps its 1px border on hover, click
and blur. Keyboard focus adds a 2px inset accent outline. The strip itself has
no border. A soft mask extends up to 16px inward at each edge with more
content. The trailing edge stays clear while following new images.

While following live output, each new thumbnail fades in from its top left
over 580ms. The strip scrolls smoothly to the end.
Restored images appear still. Reduced motion shows the final state immediately.

A web search row is one two-tone line: the action in tertiary text at 90% (under
the running shimmer while it runs), then the query, URL, or pattern in tertiary at
80%, both lifting to `--text-primary` on hover. A completed search with results
expands to a quiet source list, one line per source with the domain in
`--text-secondary` before the title in `--text-dimmed`, with no table, header, or
borders. A search without results does not expand; a failed one expands to its
error.

### Inline reference chips

File, command, skill, link, scheduled-task, and profile references (in the
composer, sent bubbles, markdown, and tool rows) are quiet inline content: a type
icon and a tinted label, with no border, fill, or pill at rest or on hover. An
interactive reference lifts to `--text-primary` on hover, and one that navigates
adds a 1px dashed underline offset 2px. A composer pill instead reveals its
neutral remove affordance in the same fixed icon slot, swapping on opacity, so
hover never changes chip width, baseline, caret, or surrounding text. Inert
references do not react to hover. Use vector icons, not font-dependent Unicode
glyphs. A web link is the one exception: its icon slot shows the site's 12px icon,
with the globe until it loads and whenever it is unavailable, and a mail link uses
the envelope.

The tint is not a per-type code. Everything that goes somewhere carries one
reference colour (`--ref-base`) and lets the icon name the type; skills, a
capability rather than a destination, take `--ref-skill`; an inert value carries
no tint. Both sit near the text lightness and clear 4.5:1 on their surface.

Prose links flow inline across lines with their surrounding sentence, keeping the leading
icon bound to the first word rather than clamping the chip to a fixed-width box. A click
leaves nothing behind. Keyboard focus is the only state that draws a ring, through the
shared focus-visible outline; a mouse click never paints one.

### Forge references

A link to a GitHub pull request or issue, or a GitLab merge request or issue, is a
reference like any other link, with two differences. GitHub and GitLab share one
vocabulary; only the number sigil differs, `!N` for a merge request and `#N`
otherwise. The icon names the item's state (open, draft, approved, changes
requested, merge conflicts, merged, or closed for a pull or merge request; open,
closed, or not planned for an issue) and is the one part drawn in that state's
colour. The label is `#N · title` (`!N · title`) for the workspace's own repository
and `path#N · title` (`path!N · title`) otherwise, with the title cut at a word
boundary near 32 characters at regular weight. Author-written link text is kept and gains only the state icon.
Until the state is known the chip shows a neutral icon and the number.

State colours reuse the status reading tokens: open and approved
`--success-text`, closed and changes requested `--error-text`, merge conflicts
`--warning-text`, draft and not planned `--text-dimmed`, merged `--git-merged`.
They never spread past the icon and the card's state badge.

Resting on the chip opens a hover card below it (mirroring above when needed),
with the details card's open delay and close grace: an ordinary borderless 360px
elevated overlay the pointer can enter. Its header carries a state badge (icon and
label on a 16% mix of the state colour; draft and not planned on `--bg-tertiary`),
`path #N` (`path !N`), and the item's compact age. The title follows at body size,
semibold, clamped to two lines; the footer names the author with a 16px avatar and,
for a pull or merge request, the diff stats the forge provides and file count.
Loading draws the card's shape in skeletons; any failure (missing or signed-out
CLI, unknown host, rate limit) collapses the card to one muted line saying what to
do.

A branch's pull or merge request uses the same vocabulary away from prose: a pill of
the state glyph and `#N` (`!N`) after the composer's branch control, the glyph alone
in a sidebar thread row's status slot, and a `#N · title` (`!N · title`) action row
in the thread's details card. Checks ride on the glyph as a dot cut into its lower
trailing corner (`--success-text` passed, `--error-text` failing, `--warning-text`
running, none when there are no checks or the request is merged or closed), kept
inside the glyph's own box. The card adds one line naming the checks' state, with
`passed/total` dimmed at the trailing edge when the forge reports per-check counts
(a GitLab pipeline reports only its status), led by the shared spinner while checks
run.

### Link previews

A web link in prose keeps its ordinary reference chip. Resting on it opens the same
card as a forge reference (same delays, placement, surface, and 360px width,
never wider than the window less 8px a side), so a reader learns where the link goes
without leaving the conversation. The card replaces the link's URL tooltip.

The header is one 12px `--text-secondary` row: the site's 16px favicon (a globe
when there is none), the host without `www.`, and at the trailing edge a quiet
`Open ↗` action and an icon-only More action that opens the link's context menu.
A preview image follows full-bleed at 1.91:1, cropped to fill; a page without one
draws no image area rather than a placeholder. The title closes
the card at body size, semibold, clamped to two lines. While loading, the header is
already real (the host comes from the URL) and the image and title are skeletons. A
failed or refused lookup keeps the header and adds one muted line saying why; a
resource with no title shows its URL in that muted style.

Keyboard focus opens the card at once. Its tab stops are Open and More: Tab from
the link enters them, Tab past the last continues after the link, and Shift+Tab or
Escape return to the link. The pointer may cross another link on its way into the card; the card
switches only when the pointer rests there.

### Markdown tables

A markdown table is frameless: a rule under the header and hairlines between rows.
Each column takes a minimum width from its longest cell (4, 6, 8, or 14
twenty-fourths of the reading width for up to 40, 100, 160, or more characters),
and a table wider than its column scrolls sideways rather than breaking short
words. A quiet expand icon appears at the table's top trailing edge on hover or
keyboard focus, and stays visible on coarse-pointer devices. The action has no
resting fill or separate toolbar surface, and uses the shared icon button's
neutral hover fill in both themes. It stays outside the horizontal scroller so
wide tables do not scroll the action away.

Expanded tables sit in a centred, rounded panel over the image viewer's dark
scrim, with the shared Close control at the viewport's top trailing edge. The
panel uses up to 80% of the viewport width on desktop and fills the available
width on narrow windows. It has no visible title bar. The real table keeps its
inline typography and scrolls in both directions. There is no second expand
action inside the expanded view.

### Math

Formulas use KaTeX typesetting in the surrounding text colour. A display formula
is centred on its own line and scrolls sideways when wider than the column, never
wrapping or shrinking.

### Visualization

Assistant visualizations are conversation-native media, not tool cards. Their host
is transparent and unframed, with no header or attribution row. Host actions (Copy
as image, Open fullscreen, and Design controls when the view registers any) are
borderless tertiary 24px icon buttons stacked 4px apart in a narrow rail just
outside the content edge, never covering the media and never behind an overflow
menu. They appear on hover, keyboard focus, coarse-pointer devices, or while the
design controls are open, and are excluded from the copied image.

A wide visualization (a full application shell or side-by-side small multiples)
breaks out of the reading column up to 1024px of content plus its rail, centred
where there is room. It never covers the conversation's side gutters, the turn
navigation rail, or an occupied aside; with no free room it fills the column.
Everything else keeps the reading width.

Visualizations load lazily near the viewport. Before that, reserve the expected
shape without animation; from the first runtime request until the view is ready,
show one animated, shape-matched skeleton and no spinner.

Desktop gives the visualization document the active surface, text, border, focus,
accent, font, control-band, and state tokens, so every sandboxed control mirrors
the shared Desktop control it stands for (button, field, select, checkbox and
radio, pill switch, slider, status badge, data table, tooltip) and follows theme
and appearance changes. Selects and colour inputs open the shared Desktop menu and
colour picker beside them, not platform popups. Scrollbars follow
[Scrollbars](#scrollbars); a view that scrolls in the fullscreen viewer reserves
the gutter on both edges. Feature colors remain available for charts and diagrams,
not ordinary controls: the named hues follow the chart series order, so a series
color never disagrees with its named hue. A visualization popover is an annotation
and uses the tooltip surface.

- Tooltips follow [Tooltips](#tooltips), sit 6px from the trigger, prefer the
  author's side, flip when there is no room, and stay 4px inside the view.
- Tabs are quiet pills with the ghost button's geometry: muted at rest, neutral
  hover fill, the selected tab in the active neutral at weight 500, no track.
- A color input is a 24px swatch with a 6px radius and a hairline border.
- A selected tile keeps its fill and gains a 2px accent ring inside its edge,
  never a solid inversion.
- A progress bar is a 6px rounded neutral track with an accent fill.
- The day calendar is one card surface. Events are flat soft fills of their tone,
  with no side bar, border, or gradient, `8px` radius, `8px` between lanes, `2px`
  between stacked events; finished events halve their tint. The now marker is a
  2px red line with a dot at the time gutter.
- A contained mockup may sit on a quiet dot grid; full-page mockups, charts, and
  explainers stay on the plain surface.
- A variant carousel's controls sit centred below the designs in reserved space:
  borderless 28px icon buttons, a frameless picker of design names, and a muted
  tabular "n / total" count.
- A runtime error is reported below the view, never over it: one meta-size line in
  `--text-secondary` with a 14px `--error-text` alert icon and a ghost fix action.
  One notice per view.

Design controls follow [Menus, popovers, and pickers](#menus-popovers-and-pickers):
an opaque borderless elevated panel with a 10px radius. Inline, it docks below the
view at the view's width and never covers content; in the fullscreen viewer it
floats top-right, 288px wide, scrolling past 440px. Rows are borderless 32px rows
with the label in secondary text and the control trailing. The footer carries
Show original (a pressed toggle), Reset, and a primary action that adds the
changes to the message; all stay disabled until something changes. Added changes
ride the composer as one attachment pill per visualization. The panel never opens
on its own.

The fullscreen viewer follows [Image preview](#image-preview) for scrim, paging,
and closing. The view sits centred on a `--bg-primary` panel (12px radius, 16px
padding, up to 1024px of content) and scrolls inside past the stage height. The
top-right toolbar pill holds the title, Design controls when registered, Copy as
image, and Exit fullscreen. The viewer sits below dialogs and toasts.

### Generative UI

Generative UI answers render natively in the reading column with Desktop's own
components, never in a visible frame, with no header, attribution, or host chrome.
The answer sits 8px from the surrounding Markdown and spans the column width.

- **Surfaces.** A card is one `--bg-secondary` surface with an 8px radius, no
  border or shadow, 16px padding (12px compact, 20px roomy, or none), and 12px
  between children. A box may take `--bg-secondary` or `--bg-tertiary` and a 6px
  or 8px radius; nothing else adds fills.
- **Layout.** Rows and columns default to an 8px gap, up to 64px. Column children
  stretch, except buttons, badges, icons, and images. Rows of buttons or badges
  wrap rather than leave the card; a button never outgrows its container and
  truncates instead. Text wraps at word boundaries.
- **Type.** Body uses the conversation scale; captions and table text use the meta
  and secondary sizes on `--text-secondary`. Large figures use the detail-title and
  title sizes with tabular numerals. Tones map only to `--text-*` and the semantic
  `-text` inks.
- **Controls.** Every control is the shared production control (button, field,
  select, checkbox and radio, segmented control, slider, status badge). Field
  labels sit 6px above the control in secondary medium type; hints follow in
  `--text-dimmed`, errors in `--error-text`.
- **Data.** Tables are frameless: secondary-size rows divided by `--border-subtle`,
  a medium `--text-secondary` header, right-aligned tabular numbers, and
  horizontal scrolling instead of squeezing.
- **Charts.** Series follow the chart palette in order. Grid lines are horizontal
  `--border-subtle`; axes have no lines and use 11px `--text-dimmed` ticks thinned
  to avoid collisions. Strokes are 2px, bars have a 4px top radius, donut slices
  have a 1° gap, the tooltip follows [Tooltips](#tooltips), and a legend appears below
  when there is more than one series.
- **Icons.** 16px with a 1.75 stroke in the current text color or a `-text` tone;
  the box is reserved while an icon loads.
- **Images.** Only embedded images render, 8px radius by default; a failed image
  becomes a `--bg-tertiary` placeholder with its alt text.
- **Loading.** Until the first snapshot (or while the block waits to scroll near,
  or its closing fence has not arrived), one card-shaped skeleton holds the place.
  No spinner.
- **Failed.** One quiet notice in the Turn errors form, with the stage, position,
  and message as a dimmed meta line clamped to two lines and a secondary Retry.
- **Locked.** While the message streams or the turn runs, controls show their
  disabled state at full opacity; the block is never dimmed.
- **Inert.** A block that fails after rendering keeps its last frame at 60%
  opacity with every control disabled, the failure notice 12px below.
- **Invalid nodes.** A component that fails validation is replaced in place by one
  meta-size line (a `--error-text` alert icon, the component name and reason in
  `--text-secondary`, truncated, full reason in the tooltip). The rest renders
  normally.

### Image preview

Generated, attached, tool output, and assistant Markdown images open in one
fullscreen preview over a dark scrim. It pages through every image in the
conversation with previous/next buttons in side gutters and arrow keys, and opens
at Zoom to fit. The scrim, controls, and image fade in together without moving.

- **Header.** One row of separate `32px` pills on `--bg-elevated`, level with the
  Windows caption buttons and ending before them. The leading pill names the image
  (or reads Image) and opens the shared image menu. The trailing group is the zoom
  pill, Open with its app menu, View in side panel, Download, and Close. Open
  appears only for an image saved on this machine. View in side panel appears for
  every image beside a chat composer, except an attachment that is not sent yet.
- **Zoom.** The zoom pill reads Fit or the current percent and opens the preset
  menu. Ctrl/⌘ + wheel and pinch zoom between 10% and 400% around the pointer,
  dragging pans a large image, and `+`, `-`, `0` zoom in, out, and to fit.
  Switching images returns to Zoom to fit.
- **Composer.** The chat's own composer moves to the bottom of the preview with its
  draft, attachments, and settings, and returns when the preview closes. The status
  row under it stays behind. Sending closes the preview. Its menus open above the
  preview. A preview without a chat composer, such as on Welcome or in a subagent
  transcript, has none, and the image takes the space.
- **Comment.** A single Comment pill sits centred `8px` above the composer and is
  the only image tool. While pressed, clicking the image comments on a point and
  dragging comments on an area, with the same card, outline, and marker as an image
  in the side panel. The pressed pill takes a neutral fill, never the accent. Over
  the image the pointer becomes the dot a click would leave. Saved
  markers stay visible when it is off.
- **View in side panel.** One continuous move.
  The image travels and scales from the preview to its place in the side panel and
  the composer returns to the chat over `280ms` while the scrim fades over `180ms`.
  The panel is already in place underneath. The preview stays when the file cannot
  be opened. With reduced motion, the panel simply replaces the preview.
- **Closing.** `Esc` or a scrim click first leaves commenting, then closes. `Esc`
  belongs to an open menu, comment card, or composer popover before the preview. A
  press that moves more than 5px is a drag, not a close.

An image's context menu offers open, add to chat, copy, copy image address (only
for a web image), reveal on disk (only when saved on this machine), and download a
copy. An image in an assistant reply keeps its Markdown size and alt text and shows
only a pointer cursor until clicked; it gains no frame, hover chrome, or caption.

### Turn errors

A turn error is one quiet notice, not a red card: `--bg-secondary`, 8px radius, a
14px alert icon in `--error-text`, and the message in `--text-secondary` as
selectable text. Its top trailing edge holds one action: a secondary Retry whose
countdown fills the button when the turn can be retried in place, otherwise the
frameless copy button. A capacity or throttling failure shows a short localized
sentence instead of the raw message. Reaching a usage limit is a neutral system notice
row instead.

### Run outcomes

A background run's detail view states how the run ended with at most one quiet
notice under its header, in the Turn errors form: a stopped run is neutral (stopped
glyph in `--text-tertiary`, elapsed time in `--text-secondary`); a failed run uses
the `--error-text` alert icon and the reason; a completed run shows nothing. A stop
is never presented as an error.

### Task cards

An offer to start a task in its own chat, and tasks the agent suggests, are one
card in the transcript at the position of the calls that raised them, in place of
their tool rows.

- The card is the created-chat surface (`--bg-primary`, `--border-default`, 8px
  radius) with a quiet header band: the new-chat glyph, the question or the
  suggested-task count, and at most one ghost action on its trailing edge (Don't
  ask again, Start all). Each task is a row below a hairline.
- A row is the task title in medium weight, then its actions: a ghost Options on
  the leading edge, a ghost Do it here and a primary Start or New chat on the
  trailing edge. An offer shows Esc and the platform Enter chord on those two
  buttons. Only settings that differ from this chat appear beside Options.
- Options opens a glass popover holding the Welcome composer's own permission,
  model, and location controls, so a new chat is configured exactly as from the
  Welcome screen. Clicking a suggested task's title opens its brief in the same
  popover surface.
- An answered task collapses into one line, its title and a secondary status
  word. A started task becomes a row with an Open chat button. Status is words,
  never sidebar marks.
- The created-chat card is one button that opens the chat: a 16px chat glyph in
  `--text-secondary`, the chat's title, then a subtitle. While the chat runs or
  waits for the person, the subtitle reads Working with the running shimmer.
  Otherwise it names the chat's project. The card carries no status badge and no
  separate Open chat button: the sidebar row is where a waiting chat asks for the
  person.

### Feedback prompt

After sustained use, DotCraft occasionally asks how the session is going. The
question is one outlined row inside the latest settled turn, below its final reply
and completion cards (in the same turn-end slot as the Wrap Up next-step card, above
the hover-revealed message action row and working-line space), so it stays attached
to the response it asks about and well clear of the composer, bottom transcript fade,
and floating transcript controls.

- The row sits in a transparent box with a 1px `--border-default` outline, 8px
  radius, and 8px top separation, carrying plain body text, Bad, Fine, and Good as
  ghost buttons, and a frameless dismiss on its trailing edge. It has no fill,
  shadow, icon, or entrance motion, stays at least 44px tall on one line, and
  right-aligns its action group if narrow widths wrap it onto a second line.
- Cadence is governed by a persisted cooldown timestamp rather than a one-time flag.
  Once a prompt actually enters view (at least half visible in the transcript
  viewport while the window is visible), it records a 2-day cooldown so an unseen
  prompt is not spent and an ignored prompt stays quiet briefly without disappearing
  forever. Rating Bad or Fine, or dismissing the question, extends the cooldown to
  14 days; rating Good extends it to 30 days.
- Eligibility is checked at most once per completed turn in an ordinary Desktop chat
  after at least three turns started and five minutes passed since that chat was
  opened, using a 25% sampling rate and showing at most once per opened chat.
  Sub-agent, channel, hidden, failed, stopped, background-work, and next-step-card
  turns do not qualify.
- The row hides while a turn runs, while background work holds the response open,
  after a failed or stopped turn, or when a next-step card occupies the end of the
  turn, and leaves with the chat when the user switches away.
- A rating replaces the row with one thanks line and one ghost action: Star on GitHub
  after Good, Tell us more after Bad or Fine, which opens a prefilled new issue the
  user reviews before posting. Dismissing the thanks line keeps the rating's
  cooldown intact. The line leaves when that action is pressed, when it is dismissed,
  or when the next turn starts.
- Nothing is sent anywhere. The rating only chooses the follow-up and cooldown.

### Feature guides

A feature guide introduces one signature feature when it becomes useful
([Desktop §6.9](../clients/desktop-client.md#69-feature-guides)). It shows the
feature instead of describing it, so a guide without media is not built, except
the control hint below.

- Four forms. A **coachmark** is a 300px card beside the control it explains, in that
  control's layer, never covering it. Using the card does not dismiss the control.
  A **spotlight** is a 440px modal dialog, used when the person turns a mode on or
  the feature has no control to stand beside. A **release spotlight** announces a
  release's feature in What's new and is described below. A **control hint** is
  one line on the tooltip surface above a control whose state is easy to miss,
  with a close button. The line itself is the action. It carries no media,
  because the control it labels is already in view.
- Media fills the top of the card edge to edge: real product UI, captured or
  mounted inert, on the brand gradient field in the theme's light or dark variant.
  Coachmark media is 120 to 188px tall, spotlight media about 208px. This band is
  the one exception to the 24px dialog inset and to neutral dialog color.
- Close sits on the media as a 30px round translucent button. Escape closes too.
- Below the media: a `--type-heading` title, one sentence in `--text-secondary`,
  and, in a spotlight only, up to three short icon points. Coachmark text uses a
  16px inset, spotlight text the dialog's 24px.
- One primary action that does the thing the guide teaches. A coachmark may add a
  ghost Not now. A guide never asks a question or carries a form.
- Entrance is a 160ms fade from 0.97 scale. Reduced motion shows it in place.

The release spotlight is a 760px modal in two columns, like a product's own
What's new, so the feature reads as the release's headline rather than a tip.

- The left column, at a 32/28/28px inset, holds a "New" pill badge in the accent
  tint, a `--type-title` title naming the feature, and one icon point: the
  feature's promise in `--text-primary` emphasis over one sentence in
  `--text-secondary`. The Feature tips note sits at the column's foot in
  `--text-tertiary`, above a full-width primary action and a full-width ghost
  Release notes.
- The 380px right column is media at full height: the feature's real UI on the
  gradient field, cropped by the column's edges so it reads as a window into the
  app. It is mounted inert with sample content where the UI can stand alone, so it
  follows the person's theme and language and plays its own entrance once. Otherwise
  it is a capture rendered at each screen density at the size it shows, so its text
  is never resampled on screen.
- The memory journal's letter drops into its envelope and is sealed above a sheet
  of the journal. The conductor's capture has the person's mascot mounted live in its
  place and held with the baton raised.
- Close sits on the media, as in the other forms.
- In a window too narrow for both columns, the dialog stacks into one 440px column
  with the media as a 240px band on top that keeps the feature's signature element
  in view.

### Interactive tool UI

MCP tools may render an interactive UI in a sandboxed frame, following MCP Apps.
The app owns the inner UI; Desktop owns only the host frame.

- The card answers to the transcript's own [tool row](#tool-rows): the row says
  what happened to the app (Opening, Opened, or Couldn't open, then the app's
  name), carries fullscreen as its accessory, and collapses the app like any tool
  result. The raw tool name never appears. When the app cannot open, the frame
  shows only the reason, because the row already says it failed.
- Below the row, the host frame is one neutral surface (`--bg-secondary`,
  `--border-default`, 8–10px radius) with no header of its own. When an app sets
  `prefersBorder: false`, drop the border and background. Fullscreen keeps a
  single exit control in the corner. No decorative chrome.
- Desktop does not restyle the app's content. Host context carries the theme and
  the MCP Apps style variables resolved from the active Desktop tokens (surfaces,
  text, borders, type, radii, shadows), so an app's fields, buttons and choices
  can mirror the Desktop controls they stand for.
- Keep the frame compact by default; honor display-mode requests to expand.
- Non-Desktop clients show the tool result's text instead, so flows must not
  require the interactive UI.

### Turn navigation rail

The turn navigation rail is a map of the thread, not a control strip, so at rest
it is barely there.

- Each entry is a `36×10px` hit row holding a `2px`-tall marker on a `26px` track.
  The marker rests at `6px` in `--text-tertiary` at 40% opacity, with no fill,
  frame, or label.
- Active entries lift to `--text-primary` at 60%. The target (hovered, focused, or
  scrubbed) is full-strength `--text-primary` at full length; that marker is the
  keyboard focus indicator.
- A bookmarked marker keeps full opacity and carries a `2px` dot just past its end.
- The rail sits `16px` from the conversation's leading edge, vertically centred;
  when it scrolls, its ends fade over `2.5rem` instead of showing a scrollbar.
- The preview card is an ordinary elevated overlay, `320px` wide, `12px` radius,
  `8px` padding, in `--type-ui`: a medium truncated label, the reply in
  `--text-secondary` clamped to three lines, and outputs as a `--text-tertiary`
  icon-plus-label row. Bookmarking is an inline ghost icon action. Loading is a
  shape-matched skeleton.
- The jump flash pulses the user bubble from `--text-primary` at 14% back to its
  own fill over `1400ms`, ease-out.

## Lists and pages

### Selection rows

Compact selectors, menu items, picker options, sidebar thread rows, plugin/skill
rows, popover command rows, and compact breadcrumb controls share one interaction
language:

- rest state is borderless unless the control belongs to a framed toolbar family;
- hover/open/highlighted/selected states use neutral background elevation and text
  colour, never visible borders, inset rings, or outlines, and never a change of
  font weight, which reflows the label and shifts the layout;
- stronger outlines are reserved for inputs, drag/drop targets, validation,
  destructive confirmation, and focus-visible accessibility.

A row or group header may keep secondary metadata and management actions hidden
at rest and reveal them on hover, so a long list stays quiet. Such a control must
also reveal on keyboard focus, and reveals by opacity rather than mounting, so the
row never shifts. A project row places More actions on the left and New chat on
the right. While the project is collapsed, a waiting pill or running spinner
takes the New chat slot at rest and yields to New chat in place on hover, focus,
or an open menu. Metadata that only identifies the row (a path, a source URL, an
origin channel) may live in a hover annotation instead of layout: a tooltip for
one line, a details card for several. Metadata only some rows carry belongs there
by default, so the list stays one shape.

Sidebar section labels, project icon slots, and section-level empty states share
an origin 16px from the rail edge. Project names, top-level chat titles,
project-level empty states, loading skeleton titles, and Show more/Show less
labels share the 42px text origin: 16px plus an 18px leading slot and an 8px gap.
Loading and empty states keep that slot even when they have no icon. A chat
nested under the chat that started it keeps its pin slot in the leading column
and indents its title by one leading slot plus its gap per level. Nesting adds
no connector line or glyph. The parent carries the family's one mark: a 14px
chevron in `--text-dimmed`, 2px after its title text rather than with the
trailing marks, pointing down while unfolded and to the inline end while folded.

A sidebar thread title that does not fit fades out over its last 16px instead of
ending in an ellipsis; a title that fits is never masked. Resting on the row
scrolls the title once, after 350ms at 2em per second, until its end is fully
visible, then holds; leaving the row returns it. Reduced motion keeps the fade
and drops the scroll. Marks about the thread sit at the trailing end of the title
area, 6px before the status slot, so they line up down the list: a thread running
in a worktree carries the 14px worktree glyph in `--text-dimmed`. The
status slot holds one item, in priority order: a Needs input pill (compact badge,
`--accent-text` on a 15% tint of it), a Needs approval pill (compact `success`
badge), the running spinner, the unread dot (`--accent`), the 14px scheduled-task
clock in `--text-dimmed`, then the branch's pull request glyph. A plan waiting for
confirmation has no pill: its turn has ended, so the row shows the unread dot
until the plan is read. Hovering the row gives the slot to its archive action.
While a project is collapsed, its New chat slot shows the same pill for its
threads (Needs input before Needs approval), and otherwise the running spinner. The Conductor destination with unread updates uses a
compact neutral count pill (`12%` `--text-primary` tint, `--text-primary` label,
`99+` cap) and never roll badges onto the `More` row.

### Settings dialog

Settings opens as a dialog over the window instead of replacing the main view, so
the place the user came from stays beneath it and closing returns there
unchanged. The scrim is `--overlay-scrim` at 45% strength with a `3px` backdrop
blur: it quiets the window without hiding it, so an Appearance or theme change
still previews against the real app.

The frame is centred, `min(92vw, 1200px)` wide and `min(85vh, 784px)` tall,
with 12px corners, a `1px` `--glass-border` hairline, and
`--glass-shadow-soft`. Its leading column holds the Settings navigation on the
opaque chrome tone (`--shell-chrome-tone`), one third of the frame up to
`260px`, divided from the page by a hairline. The page area is `--bg-primary`
and keeps the settings content column. The page title, its description, and the
segmented control that switches the whole page stay fixed at its top while the
content below them scrolls, so the scrollbar starts under the control. The shared Dialog
close sits at the frame's top trailing corner. The close button, Escape, and a
scrim click dismiss the dialog. A dialog, menu, or field opened inside Settings
takes Escape first.

### Settings navigation

The navigation column opens with the Settings title in `--type-heading`.
The Settings sidebar groups pages by subject: Personal, Integrations, and Coding.
Model Providers belongs under Personal because it configures models used across
Desktop, not just for coding.
Space settings groups Conductor model and Worker model in one Models card.
Both rows use the Subagent model field’s Inherit / Custom switch and provider
and model fields. Inherit keeps the main selection visible with editing disabled.
The Conductor model coachmark previews the Custom switch beside the baton on its media band.
Every setting applies to every workspace, so the sidebar names no workspace and
has no workspace picker. Data that only makes sense for one project, such as a
local environment or a Perforce checkout, stays with its project, and the page
names the project it edits.

General holds how the app and the agent behave by default: an Agent group carries
the default approval policy, Code Mode, and shared skills, and prompt suggestions
sit with the Composer rows. Personalization holds only what the agent learns about
the user, Memory; the page is hidden when Memory is unavailable.

Search sits directly below the title. It is the composed search control without a
frame: `36px` tall, pill radius, and a `--bg-hover` fill. The field does not take
focus when Settings opens, and Ctrl/Cmd+F focuses it. Results replace the navigation
until the query is cleared; each result names its page. Choosing a result that names
a setting opens its page, scrolls the setting to the middle, and marks it once: a
wavy `--warning` underline draws under its label, left to right, while its row takes
a soft `--warning` wash. Both hold briefly and fade within two seconds. With reduced
motion the mark appears without movement for the same time.

A page's title and description describe the whole page, so switching a segmented
control under them changes neither. The control sits `20px` below the description,
and choosing a segment shows its content from the top. A subpage hides the control. Text
about one segment belongs to a group in that segment.

### Settings groups

A settings group is a heading over a card, not a card with a heading in it. The
title, optional description, and group actions sit above the card as a frameless
header: the title in `--type-heading`, the description one `--text-secondary` line
4px beneath, actions right-aligned on the title line. A header with an action is
never shorter than the settings control band (`28px`). A header whose action is
conditionally visible keeps that control-band height and title alignment while
the action is hidden, so toggling it does not move the title or card. Other
title-only headers keep their text height. The card follows 8px below and holds
rows only: `--bg-secondary`, `1px` `--border-default`, radius 12, hairline dividers between rows inset by the
row's own 16px padding at both ends, never edge to edge, and none above the first.
A divider is a `1px` border, never a filled `1px` box, so it rounds to the same
device-pixel width at every interface zoom.
Groups stand 20px apart.

Explanatory text belongs to the row it explains: label, hint (in `--type-hint`
under the label), control on the right. A group description is reserved for list
groups whose rows are items (paired PCs, servers, people) and for a group whose
rows together configure one feature; it defines the feature in one sentence. A row
never repeats its group's title.

A form that creates an item starts with the choice the other fields depend on,
then what the item cannot work without, then what has a default. A field with a
default stays empty and shows that default as its placeholder. Values the product
can derive, such as ids, are not shown. Short fields of one form share a right-hand
column so their edges align.

Creating asks only for what the item needs to work. Settings that tune a working
item appear when it is edited, as ordinary rows or a titled group, never behind an
Advanced toggle.

A step that waits on something outside the app, such as a browser sign-in, replaces
the form until it ends, with one primary action at a time.

An empty, loading, or failed list inside a group is one row as tall as a row
with a label and hint (`66px`), not as tall as its own text: one centred line of
`--type-secondary` in `--text-dimmed` (`--error` for a failure), optionally
followed by one small button that creates the first item or retries. An empty
state that names what to set up uses an ordinary row with a label and hint
instead. Every settings page uses the same row, so switching pages or adding the
first item never changes the card's height. Skeletons that mirror the loaded
rows and charts that keep their plot height are exempt.

On Control this PC, configured relay rows use the same trailing overflow control
as paired-device rows. An unconfigured relay keeps Set up in the group header.

A setting that works only while another is on keeps its row when the prerequisite
is off: the control is disabled with its stored value unchanged, and a tooltip
names the prerequisite. The hint keeps defining the setting, and turning the
prerequisite back on restores it as stored.

A select over items that do not all qualify lists every item and disables the
ones that cannot serve, with the reason as the option's description; an option
that follows another setting names what it currently resolves to. When the
effective choice cannot serve, a one-line warning notice under the rows says so
and links to the fix.

Each page or segment has one principal action, in primary neutral inversion;
refresh and other quiet actions beside it stay frameless icon buttons.

A choice among options is a row whose control is a select. Each option may carry a
one-line description in the menu, and the chosen one shows a check. Two or three
short label-only options may use a segmented control instead. Settings never use
bordered radio cards; framed tiles are reserved for visual previews such as theme
thumbnails. Workspace onboarding keeps its own selection cards. An inline
notice uses the shared banner geometry (14px padding, 12px gap, a 20px glyph, a
13px/600 title with an optional secondary line) in the level's colour, with no
dismiss control; the header's refresh is the retry.

### Detail sections

A detail page stacks several frameless groups: what an item contributes, its
metadata, its settings. A section is marked by a `--border-subtle` rule under its
heading, not a border around its rows, and its rows carry no dividers. Boxing each
group turns one column into competing cards, and a bordered table inside a
bordered section doubles the frame.

A detail page presents its subject; standing state controls stay in the manage
surface that owns them (see Dialog headers). A detail page uses one task-oriented
primary action slot rather than a standing management switch: install or enable
show in-control progress, then the same slot offers the next step.

A long list of contributed items previews the first few and hides the rest behind
one disclosure row of the same height that names the next hidden items and counts
the remainder over a stack of their marks, so it says what expanding reveals; the
heading keeps the full count. The disclosure row carries no hover fill, lightening
its text instead.

### Plugin surfaces

Bundled plugin artwork keeps a distinct identifying palette rather than copying another plugin's colors. Satellite catalog branding uses a rounded teal tile, a white satellite-dish silhouette, and one yellow signal accent. Its logo and compact composer asset share that palette and silhouette, while in-app actions retain the neutral satellite-dish glyph.

A plugin settings page uses the built-in settings grammar: a group heading over a
card of rows, with wide visual choices in a block row rather than a card inside a
card. Plugin artwork may carry its own colours; the controls around it stay on the
shared neutral borders, radii, spacing, focus, and selection states.

#### Backdrop glass

Over a plugin backdrop the menu bar, the shell panel body, and the welcome
surface share one glass layer. Its color is the requested tint, or
`--bg-primary`, mixed with transparency at the requested opacity, and it blurs
the backdrop behind it by the requested radius. The glass never drops below 30%
coverage. The readability floors are 88% for a tint that does not suit the
applied appearance, 70% without GPU compositing, and 100% under reduced
transparency, increased contrast, forced colors, and print. Main views and
full-panel empty-conversation surfaces stay transparent inside the shell main
frame so both its inset frame border and the shared backdrop glass show through.
Elevated overlays stay on their solid surface as everywhere else.

#### Conversation side surfaces

Content beside the conversation stays quieter than the conversation itself.

- **Header toggle.** A side panel's header toggle is a standard toolbar icon
  button with the header's size, gap, and pressed treatment. Its glyph never
  echoes the panel toggles or the overflow menu.
- **Summary card.** One self-contained, borderless card on `--bg-elevated` with a
  16px radius and 20px horizontal padding, lifted by surface and shadow:
  `--shadow-md` pinned, where it aligns to the stream's trailing edge 16px in, and
  `--shadow-lg` as a popover. A section title is secondary-size muted text with no
  count while expanded. Sections separate by space alone, with no rule between
  them, and the card's header carries no rule either. Content sections are
  collapsible from their title row, keeping the muted title colour: the inline
  chevron follows the title, shows while collapsed, and while expanded appears
  only on hover or keyboard focus of the title row. A collapsed section may show
  its item count (`· N`, dimmed, tabular) before the chevron and an optional
  dimmed summary on the trailing edge. When a collapsed section carries both a
  trailing summary and header actions, the actions swap in over the summary slot
  on hover, keyboard focus, or while a menu is open so collapsed summaries stay
  right-aligned. Expansion state persists per section key. A section with a
  title and actions but no rows is a plain heading: no chevron, toggle, or body,
  with its actions always visible. It becomes collapsible when its first row
  arrives.
  Rows are single-line at UI size with a 16px leading glyph and no trailing meta
  (except line totals, `+N` in `--success` and `-M` in `--error`, tabular, zero
  side omitted); a trailing row action stays hidden until hover or focus and is a
  sibling of the row's own button, never inside it. Like a thread row's actions, it
  has no fill of its own inside the hovered row, which keeps its hover fill while
  the action is hovered: the icon rests at `--text-dimmed` and lifts to
  `--text-primary` on hover, focus, or while its menu is open. Inline overflow controls such
  as **View all** and **Show all / Show less** carry no hover fill, lifting their
  icon and label to `--text-primary` instead.
  The card is its own scroll container, so its radius stays whole while it
  scrolls; it scrolls by wheel or trackpad with no visible scrollbar.
- **Summary sources.** The card previews up to three source rows and ends the
  nonempty section with **View all**. **View all** carries no hover fill,
  lifting its icon and label to `--text-primary` instead. A source row's shared
  tooltip carries its full name, with the path or address as detail when it
  differs from the name. **View all** opens the
  standard detail tab surface, using its full-width layout when the dock does
  not fit. There each
  source is an entry rather than a single-line row: its Summary icon, a
  medium-weight name that wraps, a secondary-size dimmed path or address that
  breaks anywhere, and its activity below in secondary text aligned with the
  name. An openable entry is one button across icon, name, and path. Tool uses,
  searches, and opened pages use the same disclosure treatment as transcript
  activity, collapsed by default.
- **Summary side chats.** The Side chats section sits after the plan and before
  subagents. Each row carries the side chat glyph, the tab title, and the same
  trailing status as a sidebar thread row: a spinner while running, the
  needs-response badge, or the unread dot. Archive is the trailing row action,
  hidden until hover or focus like other row actions.
- **Summary folder sections.** A multi-folder project's Summary sections are
  titled with the folder name and use the same collapsible section toggle as
  other sections, with the primary folder expanded by default and secondary
  folders collapsed by default. The primary folder without changes stays as a
  plain heading for its environment actions. A secondary folder without changes
  is left out.
- **Summary context.** The Context section is one row with no leading glyph (the
  composer ring already shows usage): "n% used" followed by an inline chevron
  (shown while collapsed, and appearing on hover or keyboard focus while expanded,
  matching Summary section titles), with used / window tokens flush right as meta.
  Open, it shows an 8px segmented bar, an "Auto-compact at"
  row with a frameless size menu and one secondary hint line, and one flat legend at
  secondary size, largest first, with swatches on the section's left edge: the four
  largest categories take
  `--chart-series-1` to `-4` and the rest share `--chart-series-other`; tokens added
  since the breakdown was measured are a hatched neutral; the auto-compact reserve
  and free space are neutral tints. Tools loaded only when needed close the list as
  ordinary rows marked "(deferred)" with "—" for share. The always-loaded built-in
  tools are "System tools". The size menu offers "Auto (window)" first, the
  model's catalog window under the Settings limit, then 1M, 500K, 400K and 300K
  and any custom size, largest first. 400K is marked "Recommended" when Auto is
  above it and at most 1M, and 400K is not too small. Sizes may exceed Auto, for a backend
  whose real window differs from the catalog. Explicit sizes within 50K of the current usage
  are disabled with a muted "Too small"; Auto stays selectable. While a turn runs the menu is disabled with
  "Available when this turn finishes". The row is absent when the server offers no
  per-thread size. Only a row with parts (MCP
  servers, instruction and memory files) opens, from a chevron after its name; a
  file path keeps its head and file name around a middle ellipsis. A footer gives the room left before auto-compaction and a
  secondary Compact button.
- **Tabs and Summary motion.** Showing or hiding the right-hand tabs places
  the conversation, its controls, and the pinned Summary in their final positions
  in the same frame. Pinning or unpinning Summary on its own keeps the slide and
  fade. The popover slides and fades the same way over 300ms, cut off at the chat's
  trailing edge so it never crosses the tabs. The card is non-interactive during
  exit. Reduced motion completes it at once.
- **Revealed item.** A transcript item revealed from a side surface is centred and
  flashed once with a `--text-primary` 10% fill that fades over 1.4s on
  `--ease-expand`.
- **Avatar stacks.** Overlapping agent avatars carry a 1.5px ring of the card
  surface. A muted row also mutes its avatars.

## Viewers and editors

- A browser page that failed to load, crashed or lost its dev server is replaced by
  a centred state on `--bg-primary`: a 32px dimmed icon, a title, one sentence with
  the reason and what to try, the error code in mono, then the actions.
- A browser tab marks sound with a `14px` speaker after its title in
  `--text-secondary`, and a crossed speaker while muted. It takes no hover state,
  because muting lives in the tab's menu. The tab keeps room for the close button
  beside it, so the button's cross never lands on the speaker.
- An empty detail panel is a new-tab page whose column starts a quarter of the way
  down: a pill search field that finds workspace files or opens an address in a
  browser tab, then an "Open" heading over four tiles. Tiles are icon over label
  on a neutral fill, two per row, four once the panel is wide enough. The search
  field and tiles use neutral alpha fills so they read on both themes. The
  heading's overflow menu shares the context menu's surface. Each row ends
  in a pin toggle that shows on hover and stays filled while pinned. Customize
  swaps the heading for "Customize" and the overflow button for a quiet Done, and
  turns every entry into a tile with an accent check circle for pinned, an empty
  circle otherwise, and a drag handle in the top corner. With nothing available,
  a bordered note replaces the search field and tiles.
- File viewers and docked file lists inherit the main surface rather than a
  secondary panel fill; secondary and tertiary surfaces are for controls, hover,
  and selected rows within them.
- The Changes panel's docked file list is a folder tree in the explorer's row
  geometry: 24px rows, 14px indent per level, a disclosure chevron and folder icon
  for folders, the file-type icon and the file's line counts for files. Folders sort
  before files, each by name. A chain of folders holding only one folder collapses
  into one row named by the joined path (`src/ui/forms`). Every folder starts
  open, and a collapsed one stays collapsed while the panel shows the same source.
  Filtering keeps the tree, showing only matching files and opening the folders
  that hold them. The diff column lists files in the tree's order.
- Editable and read-only file views share one neutral chrome and one code
  presentation: grammars, paired theme colours, code font, size, line height,
  gutter, indentation, and wrapping. Editing adds no second syntax palette; focus
  adds only caret, selection, and current-line feedback. Highlighting updates never
  replace newer content or reset selection and scroll.
- Markdown opens as an editable semantic document in document typography, with
  shared code typography inside code. Syntax markers stay hidden except where the
  focused selection touches them; lists keep their markers; tables keep their cell
  layout; closed code fences keep their rendered boundary and language label. The
  header switches between source and preview with one icon button that shows the
  mode it switches to (code for source, eye for preview) rather than a pressed
  state, and each mode keeps its own selection and scroll. HTML files use the same
  button, and their preview is the page itself, filling the panel under the header.
- A file viewer header is one row of separate `28px` pills on `--bg-elevated`, the
  same layout as the [image preview](#image-preview) header: the path leads and
  the actions trail. The actions run overflow menu, view-mode toggle, Open,
  explorer toggle: the view-mode toggle sits beside Open as the file's own
  control, and the explorer toggle closes the row as the panel control. A narrow
  path keeps the filename in view. A path segment only brightens its text on hover
  or while its folder menu is open, with no fill inside the pill. Before a file is
  chosen the path pill holds only the root: the workspace's drive, such as `F:`, or
  `/` where there are no drives.
- An image that has no file opens in the panel with its content. Its header leads
  with the image's name, which opens the shared image menu, and has Download where
  a file has Open.
- Images and PDFs share one layout. The [image preview](#image-preview)'s zoom
  pill leads the header actions, and its Comment pill sits centred at the bottom,
  starts off in every tab, and `Esc` leaves it. An image sits directly on the
  panel surface with the Comment pill below it. Zoom keeps the point at the
  centre of the image viewport in place. When the image overflows, the pointer
  becomes a grab hand. Dragging with the primary button pans the image and closes
  the hand until release. In Comment mode, dragging selects an area instead.
  PDF pages scroll on `--bg-tertiary` under the Comment pill, and the last page
  scrolls clear of it.
- PDF text selects like any document text. The selection's floating Comment action
  opens the shared comment card, and the commented lines keep a 16% accent tint
  while it is open. Find uses the shared find bar and match colours. A locked PDF
  shows one centred column in place of the pages: a lock glyph, its title, a label
  over a `240px` password field, the error beneath it, and Unlock (`primary`).
- A PDF with several pages has a page rail on its leading edge: one `12×2px` marker
  per page in `--text-tertiary` at 40%, the current page's `16px` in `--text-primary`.
  Resting the pointer on it for `120ms`, or focusing it, slides an elevated `166px`
  panel in over the pages with the page count, a dock button, and numbered page
  thumbnails. The current page's row takes the accent at 10% and an accent number. The
  panel closes once the pointer and focus have left it, and docking keeps it open and
  moves the pages beside it.
- File-link navigation marks the target with a restrained full-line background and
  gutter marker from `--bg-navigation` and `--border-navigation`, distinct from
  selection, the active line, and search matches, preserving syntax colours. It
  persists through reading and focus and is dismissed by editing or deliberate
  selection movement; it is not a timed flash.
- The floating editor toolbar sits 16px from the bottom and right with compact
  undo/redo controls, a neutral border, 8px corners, and a 90% elevated surface
  with backdrop blur, a local exception to the opaque-overlay rule. Save state
  appears only when useful; hide the toolbar when it has none.
- Focused file editors own their Find shortcut: a top floating find bar with query,
  result count, previous/next, and close, without replacement.
- Large files stay read-only with a neutral outlined notice in the body, not a
  yellow warning strip.
- Spreadsheets (`xlsx`, `xlsm`, `csv`, `tsv`) open as a read-only grid on the main
  surface: column letters and row numbers in secondary text on a pinned header row
  and column, hairline cell rules, tabular figures, and long cells cut to one line
  with the full value in a tooltip; links open in the browser. A read-only formula
  bar above the grid shows the selection's address (`3R x 2C` while dragging) and
  the active cell's formula or value. A workbook with several sheets lists them as
  neutral tabs below the grid. Copy puts the selection on the clipboard as tab
  separated text and an HTML table. A table header row offers Filter & sort (value
  checkboxes, Select all, Sort A→Z and Z→A). A truncated grid says which rows and columns it shows in the neutral notice.
- Presentations (`pptx`) show one slide at a time, fitted to the panel, with a
  left rail of numbered thumbnails that the header can hide (Show/Hide slide
  sidebar). The rail dims hidden slides and counts each slide's comments; arrow
  keys, Page Up/Down, Home, and End move between slides, and a narrow panel swaps
  the rail for an "n of m" stepper. Grid view shows every slide at once. Speaker
  notes sit in a collapsible strip under the slide ("No speaker notes" when empty).
  Present opens a fullscreen slideshow ("n of m", arrows, Esc to exit). A slide
  that cannot be drawn keeps its frame and says so.
- Spreadsheet and presentation zoom offers 25, 50, 100, 150, and 200% and Zoom to
  fit (Fit on slides), with wheel and pinch zoom clamped to 10–400%. Their find
  bar (the platform Find shortcut) searches cell values or slide text and shows
  "n / m" with previous, next, and close.
- Spreadsheets and presentations take comments the way text files do. Dragging
  across cells selects a range (a 16% accent tint inside a `1.5px` accent
  outline); clicking a slide element (title, text, image, chart, table) outlines it,
  and clicking the slide's background selects the whole slide. The selection's
  floating Comment action opens the shared comment card just below it, labelled
  with the target (`Revenue!B6:D8`, `Revenue · Chart`, `Slide 3 · Chart`,
  `Slide 3`). A commented
  target keeps an `18px` inverted marker (`--text-primary` fill, comment glyph) on
  its top-right corner that reopens its card.
- Video (`mp4`, `webm`, `mov`, `m4v`) plays in a contained frame on black, centred
  and scaled to fit. Its controls are the shared neutral player:
  play/pause, seek, elapsed / total time, mute with volume, fullscreen, and an
  options menu with Playback speed (0.25–2×), Picture in picture, and Save video
  as…. Space toggles playback and the arrow keys seek.
- Audio shows one card, up to `32rem` wide, centred on the main surface: a `40px`
  waveform tile tinted 14% accent, the file name over its format, a round play
  button, and an options menu with Playback speed and Save audio as…. The seek bar
  and elapsed / total time sit below a hairline, and the keys match video.
- The Refresh for latest offer after a file changes on disk and the notice for a
  preview that is unavailable (type, size, or load failure) are neutral notices,
  never an error tone.
- External-change review is a single-column diff with a fixed footer ordered wrap
  toggle (neutral pressed tone), Edit and Reject (`outline`), and Accept
  (`primary`). An over-limit diff shows an unavailable-preview message without
  removing the decisions.

### Line comments

A comment on code lines is one shared card, placed under the line it ends on in a
diff or file preview. Drafts, saved comments, and model review comments use the
same card.

- The card starts at the code column with a `6px` inset, spans the visible column
  up to `48rem`, and stays pinned while the code scrolls sideways. It is
  `--bg-secondary` with a `10px` radius, a `1px` `--border-default` ring, and the
  level-1 shadow.
- The header names the author left and the line right, both `--type-secondary` in
  `--text-secondary`; lines read as `L` (old side) or `R` (new side) plus the
  number. A `24px` circle leads the author: the user's avatar (falling back to
  initials, then a person glyph), or the DotCraft mark for a model review comment,
  which adds a bold title and no footer.
- The body is a bare field at `--type-ui`. Footer actions sit on the `sm` band: a
  draft shows Cancel (`ghost`), dictation, and Comment (`primary`, disabled while
  empty); a saved comment shows only a `ghost` Delete at rest, and while editing
  moves Delete left as `danger` beside Cancel, dictation, and Save.
- The diff's start control is an `18px` inverted square (`--text-primary` fill,
  `--bg-primary` plus glyph, `4px` radius) over the line-number edge, answering row
  hover and keyboard focus. Selected lines take a `16%` accent tint.

## Feature surfaces

### Pet

The Pet settings tab dresses the default companion, keeping the neutral posture
while letting the collection's own colour show.

- Show pet is the first row, Pet customization sits beneath it, and Automatic
  pickup comes last. With the pet hidden, Show pet is the only row on the page.
  With customization off, Automatic pickup is hidden too.

- The dial is a 232px open ring around the 120px companion: thirteen colour
  segments over 300° with the gap at the bottom, Original first at the lower left
  and the twelve role palettes clockwise, each in its mid body tone at 72%
  opacity. The whole band between the companion and 14px beyond the ring, gaps
  included, targets the segment at the pointer's angle, so choosing a colour needs
  only the direction, not precise aim. The target grows toward the companion
  ([Rail magnification](#rail-magnification)) and previews on the companion and
  in the gap label, with no native tooltip. Target, focus, and the selected
  segment go to full opacity, and the selected segment pops 5px outward with a
  3px white dot. The current colour's name sits in the gap in `--type-secondary`.
  With customization off the group is hidden.
- Rarity is chrome, never paint on the companion. On a bag tile it is a radial glow
  behind the art in the rarity colour, growing with the tier (uncommon 22%, rare
  30%, epic 38%, legendary 46%; common none), plus from rare up a 1px inset frame at
  55%. No rarity badges, dots, or pills; a named rarity is one word in its colour at
  weight 500.
- Bag tiles are `--bg-tertiary`, radius 8, at least 92px wide, art centred with
  the name in `--type-hint` beneath and a `×n` count top right. A worn tile carries
  a 1.5px inset `--text-primary` ring and a check. The bag is a fixed five-column,
  two-row grid whose empty slots stay visible as dashed `--border-default`
  outlines, so an empty or filtered bag never collapses or moves the dial; longer
  collections scroll with a reserved gutter.
- The exchange never repeats the bag. A bag tile's context menu adds one spare to
  the tray, and the tile's `×n` count drops by what the tray holds; a tile with
  every copy in the tray dims. The exchange is a single row: the tray's slots
  with the bag's dashed empty outlines on the left, ten of them, up to 44px and
  shrinking to 34px before the row wraps.
  On the right sit Clear and Fill as icon buttons with tooltips, then the
  primary Exchange button. The icon buttons keep their place while the tray is
  empty and show once it holds an item, so the row never shifts, and Fill
  completes the tray from that item's rarity with no further choice. A filled
  slot shows the item over its rarity glow and removes it when selected. The
  group description is one sentence on how to add items, and the trade's result is the find
  toast, so the row never grows.
- An item's details card opens on hover or focus after the details-card delay:
  an ordinary elevated surface 240px wide above the item (mirroring below), with
  the full name at weight 600, the rarity word, then the slot and feature in
  `--type-secondary`. Items carry no native title.
- The find toast is the neutral toast card with 36px art over a stronger glow
  (uncommon 40% to legendary 66%) and no frame, the rarity word as its
  description, so a legendary never reads as a warning.
- The tab icon is the companion's head at the icon set's weight, matching the logo
  mark.

### Automations

Automations uses one list and one directly editable detail surface: editable
title, prompt, labelled detail rows, frequency rows, and collapsed advanced
settings. The agent profile choice shows the profile avatar and description. The
save row relies on spacing, with no rule above it. List and editor share the
resizable divider.

Previous runs are compact selection rows, not result cards: the whole row opens
the run, status is a small leading marker, identity in the middle, relative time at
the trailing edge. An "open run" action is not repeated per row. Archived rows keep
their place and fade their title.

Task rows reserve one trailing action slot: an unread-run marker at rest, exchanged
for More actions on hover, focus, or an open menu without moving the title or
timing; coarse-pointer surfaces keep the trigger visible. A task status control
reveals Pause over an idle circle on hover or focus and shows Play when paused;
running shows activity before every other marker.

### Subagents

The Subagents tab lists a thread's subagents under counted Running, Finished, and
Closed headings, each count set apart by a 6px gap; Finished and Closed start
folded. A row puts a 32px avatar beside two lines: the name in `--text-primary` at
the UI emphasis weight with its role in `--text-dimmed`, then the model and the
token count in `--text-secondary` with the word tokens in `--text-dimmed`,
separated by an 8px gap rather than a divider character. The name line's trailing
edge holds the running or relative time in tabular figures, or Failed or Cancelled
in `--text-secondary`; a running row ends with a ghost
Stop icon button that shows a spinner while stopping. Subagent names carry no hue;
the avatar is the identity.

An opened subagent shows inside the tab under a header row of Back, a 24px avatar,
name and role, and model with reasoning effort trailing. Its transcript reuses the
conversation's blocks, read-only and without a composer. The first load is a
transcript-shaped skeleton, and a read failure is stated under the header so Back
stays in reach.

### Performance readout

With CDP on, the window's bottom-right corner shows frame rate and total memory
before the CDP indicator, in the Token HUD's readout type: 11px, tabular, values in
`--text-primary` at medium weight and units in `--text-secondary`. Each value keeps
a fixed width so the row never shifts. The numbers are click-through, and only
the indicator takes the pointer. The row is 20px tall and sits 14px above the window's
bottom edge, so it lines up with the status row below the composer card.
When the numbers would cover that row's content, only the indicator remains until
there is room again.

- The frame rate turns `--warning-text` when the longest frame of the last second
  passed 50ms. Memory never takes a status colour, since no fixed amount is wrong.
- Clicking the indicator opens a 240px panel above it, aligned to the corner. Two
  groups, frame rate and memory, each lead with their total, and their parts
  sit indented below in `--text-secondary`. A reading that is not available leaves its
  row out.
- The panel stays open while the person works elsewhere in the window, so they can
  watch it as they reproduce a problem. The indicator closes it, and so does Escape
  while focus is inside.
- The panel ends with the switch that shows or hides the readout. Hidden, only the
  indicator remains and the panel still opens from it.

### Memory journal

Settings › Personalization opens with a card that leads to the memory journal: the
newest day as the opening entry, then what memory holds, then memory day by day. The
journal is an ordinary Settings page with a breadcrumb, never a side sheet or a view
of its own.

- The card is one button in the Settings group's `12px` box: the entry's date in
  serif, its text clamped to two lines, and 124px artwork at the trailing edge.
  It carries no link text, since all of it is the way in. Hovering anywhere on it
  moves the artwork.
- The journal and its memory dialog are the only surfaces with a serif face, used
  only for dates, figures, the opening line, and a memory's headline. Everything
  else stays in `--font-ui`. The opening date is `28px`, and all are weight 400. The
  stack names a Chinese, Japanese, or Korean face by the interface language, so a
  date never mixes two weights.
- The scope picker sits at the trailing edge of the breadcrumb row: the bordered
  settings select, as wide as its value up to `220px`, whose menu opens from its right
  edge. Each option leads with its marker, a project's own icon and color among them.
- The opening holds the entry's date ("Today" and "Yesterday" before a dimmed
  date), its text clamped to three lines, and one button. A tidying summary shown over
  several projects is followed by its project as an owner line, here and on the card.
  The artwork sits at the trailing edge, 176px wide.
- **Tidy now** is a 30px outlined pill led by the moon in the wax seal's amber, the
  same mark a tidying carries in the timeline. The moon tips on hover as the seal
  does. **Turn on tidying**, shown while Dreams is off, is the page's one primary
  button, with one dimmed `--type-secondary` line beside it.
- The search field is a 36px `--bg-hover` pill whose look does not change on focus.
  The caret shows it.
- The artwork follows the day, and is the one place on the page with its own palette.
  By day it is an open page: a cream ruled sheet over a second one, dated, with an
  amber sun and the names of up to five memories. Lines not yet written stay empty,
  and a journal without memories shows the page blank. Once the day is tidied, the
  page is folded into an envelope: a night-blue lining with a few stars, translucent
  vellum in front, the names of up to three changed memories, and an amber wax seal
  stamped with the Dreams moon. An envelope always holds a letter. Neither is a
  control.
- On hover or keyboard focus the page lifts and turns slightly and its sun turns by
  one ray. The letter rises 14px out of the pocket with a slight turn, the seal tips,
  and the stars blink once. Both take 420ms on `--ease-expand`, and the envelope
  itself never moves. While a run is in progress the envelope has no seal and the
  letter rises and sinks slowly. The seal is stamped on when the run finishes. When
  the journal opens, the page or the letter drops into place once.
- The activity band is one borderless `12px` `--bg-secondary` card: up to three
  `26px` serif figures over `--type-secondary` labels, and an 18-week
  grid in the Profile heatmap's accent steps. The grid names a day in the line
  beneath it, not in a tooltip, and that line keeps its height.
- Each day is a `76px` date column, a serif day numeral over a dimmed month and
  weekday, beside a 1px rule that threads every entry in the journal. The rule runs
  unbroken across days, from the first dot to the last. A `7px` dot marks each entry
  on it: amber, matching the wax seal, for a Dreams run and neutral for a
  memory. A memory is a line rather than a card: its description in `--type-body`
  with the time at the end, then its owner line, with `--bg-hover` in an `8px` box
  on hover. A run has the same owner line under its title and lists its changed
  memories as small pills, with deleted ones struck through.
- The owner line is `--type-secondary` and leads with whose memory it is, in
  `--text-secondary`: a `14px` marker and a name. A project uses its own icon and
  color, personal memory a person, an agent's or automation's store a robot, and a
  shared store a library. The `#type` and the memory's name follow, dimmed and `12px`
  apart, with no separators.
- A memory opens in a 600px dialog laid out as a page, without the identity badge and
  title of [Dialog headers](#dialog-headers). The serif date shares the first row with
  Close. The description follows at `24px` serif, weight 400, then the owner line,
  a 1px rule, and the text directly on the dialog's surface at `--type-body`, with no
  inner box. The footer stays quiet, since the dialog is for reading: a neutral trash
  icon and a secondary **Edit**.
- The ask bar is the single-row [Composer](#composer) with the microphone and Send,
  16px above the bottom of the page, however little the journal holds. Entries fade
  out behind it, and none show below it.
- Below 600px of column width the artwork and the grid are hidden, leaving the
  text and the figures at full width.
- Reduced motion shows every resting state in place.

### Discussion board

Board calls read as what happened on the board, never as the tool name or JSON. A
post leads with its sentence, quotes its first line under a 2px `--border-default`
rule in `--text-secondary`, and names the agents it notified with their avatars; a
longer post expands. The author is not named, since it is always the transcript's
own agent. Consecutive reads fold into one group row like explored files, and each
expands into the posts (author avatar, name, time, text), replies indented under a
rule, search matches on `--find-match-bg`. Channel names are plain inert text
introduced by the word "channel", not a `#` sigil. Agent names open their subagent.
A board error is an error row carrying the board's message.

### Documentation site

The documentation site is a Desktop window, not a marketing skin. It reuses this
file's tokens in both themes, the neutral-first posture, and the primary action
rule, with no palette of its own; a token change here is mirrored there. Two
exceptions serve reading in a browser: the dark theme re-seeds the surface deeper,
and the home page's hero and closing call to action sit on a fully defocused
colour-field image (light and dark variants) that drifts slowly without changing
colour. Reduced motion or missing WebGL leaves it still. The hero field fills edge
to edge from the top of the window; the closing field fades in on an eased ramp and
runs to the bottom of the page under the footer, with no rule or surface change.
Copy over it uses frosted or near-primary text.

The [Welcome backdrop](#welcome-backdrop) character field lies over both colour
fields with its own rules, except that characters take the other theme's field tone
(deep blue in light, pale blue in dark), reach about 2.2:1 (dark) and 1.8:1 (light)
against the field's mean tone, and a click glows in the logo gold. It clears under
the top band and above the footer.

- A chrome-tone band runs across every page. On the home page it carries only the
  lockup, language, appearance, and GitHub, transparent over the hero until hover,
  focus, or scroll. Content pages add the Desktop sidebar grammar and set the page
  on the main surface, with a sticky top band following the catalog top-bar rules.
- The home page runs hero, story, Harness, product cards, latest updates, then the
  closing call to action; each section says something the others do not.
- The story follows one task through three steps. With room to pin, the stage stays
  in place while the page scroll moves the steps. Elsewhere they advance by
  themselves, pause under the pointer, and stop once one is chosen. The title meets
  the top of the stage and the steps meet its bottom. Agents and Plugins follow as
  two small cards.
- The Changelog page is a dated timeline of the features worth showing, not a list of
  releases. Each entry has a short description and a real product capture on the
  colour field. The home page lists its latest entries as plain rows.
- Every product visual on the home page sits on the same colour field, each showing
  a different slice. Captures come in light and dark, in English for every locale.
  Product cards crop real product UI at the card edge and show the core clients only.
  The Desktop card starts from the app window's title bar and sidebar, so it reads as
  an app. The Harness code window is a static figure.
- Page text uses the conversation type rules retuned for reading; tables, inline
  code, links, and code blocks follow their Desktop counterparts. The page foot is a
  small last-updated line and plain Previous/Next text links, with no boxed pager
  cards.
- Sora is the brand display face, used only for home-page display type; everything
  else stays on the system stack, and Chinese falls back to the system CJK face.
- The navigation bar and favicon use the app icon.
- The icon and wordmark align by visual weight (the antenna carries weight), not by
  box centres.
- A perched mascot stands on its surface over a soft contact shadow, inset from the
  corner radius, never overlapping a title bar; it changes pose in place.
- Mascots stay few. Each has a part to play, such as conducting the story's first
  step, showing the Agents card's range, or heading the Changelog. Rows in a list and
  entries in the timeline carry none.
- The live Desktop demo renders at its real resolution, never transform-scaled.
  The home page shows an empty window surface until the embedded demo reports that
  its initial conversation and workspace resources are ready.

## Do's and don'ts

Do:

- Use tokens and shared components before adding new local styles.
- Decide the action hierarchy before choosing a button treatment.
- Route text and icon actions through the shared button, icon button, and shared
  icon-action components.
- Keep action and icon buttons frameless by default; reserve a visible border for
  the `outline` / `outlineGhost` variants and framed icon buttons in special or
  important cases.
- Keep every view's main visual language neutral unless this file assigns a
  stronger role.
- Add or remove a reusable token in the token stylesheet and this file together.
  A token with no readers is removed from both theme blocks and the front-matter
  `colors:` map in one change.

Don't:

- Add raw colors in component styles unless they are media, charts, generated
  previews, provider logos, or imported assets.
- Use brand blue, accent borders, decorative gradients, or glow rings for
  ordinary actions.
- Add page-specific palettes to feature views.
- Put cards inside decorative cards.
- Add visible borders to ordinary menu rows, picker options, or sidebar rows.
- Use semantic colors as decoration.
- Use oversized type in compact panels, cards, sidebars, dashboards, menus, or
  dialogs.
- Wrap an inline reference in a pill, border, or fill, at rest or on hover; hover
  lifts the text instead.
- Chain interface metadata with glyph separators such as `·`, `•`, or `|`; give
  each fact its own element separated by spacing. Reference labels inside
  conversation content keep their own format.
