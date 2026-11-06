---
name: Dropped
description: A restrained cycling workspace with room to ride.
colors:
  paper: '#f7f8fa'
  white: '#ffffff'
  ink: '#242831'
  muted: '#5d6572'
  line: '#dce1e8'
  sidebar: '#24272d'
  accent: '#315fbd'
  brand: '#a9c5ff'
  endurance: '#657fad'
  tempo: '#a56d2c'
  recovery: '#738196'
  sweet-spot: '#397d78'
  threshold: '#8062a6'
  vo2: '#b24e4b'
  sweet-spot-ink: '#28605b'
  threshold-ink: '#634483'
  vo2-ink: '#873b40'
  sweet-spot-surface: '#eaf4f1'
  threshold-surface: '#f1edf7'
  vo2-surface: '#f9eeed'
  muted-contrast: '#5d6572'
  chart-endurance: '#657fad'
  chart-tempo: '#a56d2c'
  primary-hover: '#264e9e'
  secondary-hover: '#e5eaf2'
  destructive: '#953f35'
  destructive-hover: '#7b342c'
  navigation-active: '#d7e5ff'
  navigation-ink: '#243f72'
  endurance-surface: '#eef2f8'
  tempo-surface: '#faf0df'
  recovery-surface: '#f0f2f5'
typography:
  brand:
    fontFamily: 'Manrope, sans-serif'
    fontSize: '29px'
    fontWeight: 800
    letterSpacing: '-1.7px'
  headline:
    fontFamily: 'Manrope, sans-serif'
    fontSize: '29px'
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: '-1px'
  title:
    fontFamily: 'Manrope, sans-serif'
    fontSize: '17px'
    fontWeight: 700
    letterSpacing: '-0.4px'
  subtitle:
    fontFamily: 'Manrope, sans-serif'
    fontSize: '15px'
    fontWeight: 700
  body:
    fontFamily: 'DM Sans, sans-serif'
    fontSize: '13px'
    fontWeight: 400
    lineHeight: 1.6
  button:
    fontFamily: 'DM Sans, sans-serif'
    fontSize: '13px'
    fontWeight: 600
rounded:
  icon: '5px'
  tile: '6px'
  control: '7px'
  panel: '9px'
  dialog: '12px'
spacing:
  '8': '8px'
  '12': '12px'
  '16': '16px'
  '20': '20px'
  '24': '24px'
  '32': '32px'
components:
  button-primary:
    backgroundColor: '{colors.accent}'
    textColor: '{colors.white}'
    typography: '{typography.button}'
    rounded: '{rounded.control}'
    padding: '10px 16px'
  button-primary-hover:
    backgroundColor: '{colors.primary-hover}'
  button-secondary:
    backgroundColor: '{colors.white}'
    textColor: '{colors.ink}'
    typography: '{typography.button}'
    rounded: '{rounded.control}'
    padding: '10px 16px'
  button-secondary-hover:
    backgroundColor: '{colors.secondary-hover}'
  button-destructive:
    backgroundColor: '{colors.destructive}'
    textColor: '{colors.white}'
    typography: '{typography.button}'
    rounded: '{rounded.control}'
    padding: '10px 16px'
  button-destructive-hover:
    backgroundColor: '{colors.destructive-hover}'
  button-icon:
    backgroundColor: 'transparent'
    textColor: '{colors.ink}'
    rounded: '{rounded.icon}'
    padding: '8px'
  button-text:
    backgroundColor: 'transparent'
    textColor: '{colors.ink}'
    padding: '7px 0'
  input:
    backgroundColor: '{colors.white}'
    textColor: '{colors.ink}'
    rounded: '{rounded.control}'
    padding: '12px 13px'
  navigation-active:
    backgroundColor: '{colors.navigation-active}'
    textColor: '{colors.navigation-ink}'
    rounded: '{rounded.control}'
    padding: '13px 11px'
  category-endurance:
    textColor: '#3f5578'
  library-card:
    backgroundColor: '{colors.white}'
    textColor: '{colors.ink}'
    rounded: '{rounded.panel}'
    padding: '22px'
  workout-tile:
    backgroundColor: '{colors.endurance-surface}'
    textColor: '#3f5578'
    rounded: '{rounded.tile}'
    padding: '12px 10px 9px'
---

# Design System: Dropped

## Overview

**Creative North Star: "Room to ride"**

A restrained cycling workspace with a charcoal sidebar and a clean off-white working canvas. Compact information and readable workout structure support weekly planning.

Manrope headings and DM Sans body text pair with blue endurance bars and amber tempo efforts. The slanted mark carries a pale blue accent that also appears in the onboarding road illustration.

**Key Characteristics:**

- Charcoal navigation, off-white working canvas, white task surfaces.
- Compact type and explicit workout labels.
- Flat containers with restrained state feedback.

Source authority: `src/styles.css`, `src/components.tsx`, `src/App.tsx`, and font imports in `src/main.tsx`; product constraints are in `PRODUCT.md`. The token catalog is representative. The stylesheet defines semantic color roles centrally and retains contextual size variants. Frontmatter names without matching CSS variables are documentation aliases. Spacing entries describe recurring measurements.

## Colors

### Primary

- **Sidebar** supplies the charcoal shell and onboarding aside. **Accent** supplies blue actions and native form controls.
- **Brand** supplies the pale blue mark and period. Active navigation uses the separate **navigation-active** and **navigation-ink** pair.

### Secondary

- Zone colors identify the six workout categories in legends. Their pale **surface** counterparts tint calendar tiles. Endurance uses blue and Tempo uses amber; Sweet Spot adds muted teal, Threshold violet and VO2 Max coral. Recovery retains slate.
- Workout bars and legends share these colors, with text labels alongside each category. Zone colors describe training intensity; action and feedback colors retain their separate roles.
- **Destructive** supplies the filled removal-button treatment; errors also use red-tinted text and surfaces.
- Save notifications and the local-storage indicator use restrained green success colors with a check icon or an explicit text label.

### Neutral

- **Paper** is the working canvas; **white** is for cards, fields, and the calendar. **Ink** carries primary text; **line** supplies recurring separators.
- **Muted** remains the root secondary-text token, including page descriptions, week summaries, and calendar legends.
- **Muted-contrast** is an alias for the shared secondary text color. The late stylesheet block keeps small metadata, form hints and chart captions on this role.
- Sidebar text stays light. Semantic category text and selected states retain their own colors. Electron tests read computed foregrounds and backgrounds, checking text at **4.5:1** and chart fills, control borders, selection borders and focus outlines at **3:1**.

The sidecar's eight-step tonal ramps are synthesized preview metadata, not additional application colors or approved UI states.

## Typography

- **Manrope, sans-serif:** brand and headings. Base hierarchy is in the frontmatter. Observed variants include week title (20px), detail title (38px), onboarding form title (33px), and onboarding aside heading (41px). These are contextual sizes, not a modular scale.
- **DM Sans, sans-serif:** body, controls, and metadata. The body token describes common explanatory paragraphs; CSS does not set a global body font size. Small supporting text is usually 9–12px, with some 8px tile footers at narrower widths.
- Paragraphs default to line-height 1.6; descriptive blocks sometimes use 1.7–1.9. Existing copy widths vary by context (60–66ch); there is no universal text measure.
- Local font imports supply DM Sans weights 400–700 and Manrope 500–800. Preserve these offline assets rather than introducing network font dependencies.

## Layout

- Desktop shell: full viewport height, minimum height (520px), sidebar (220px), titlebar (58px), and independently scrolling main content. The sidebar scrolls vertically when its content exceeds the window height; keyboard focus scrolls its controls into view. Default main padding is (34px 34px 40px).
- Calendar: seven equal columns; supporting sections use a (1.1fr / 1fr) split. Library: three columns with (20px) gaps. Detail: flexible content plus a (260px) aside. Profile: (275px / 1fr), capped at (1000px).
- At **1500px and above**, main padding becomes (40px 46px); calendar cells and tiles become roomier.
- At **1190px and below**, sidebar narrows to (192px), main padding to (27px 24px), and detail/profile asides to (215px).
- At **1020px and below**, sidebar is (172px), library becomes two columns, and detail/supporting calendar sections stack. The calendar preserves seven columns of at least (92px), with horizontal scrolling and (644px) toolbar/legend minimum widths.
- At **760px and below**, navigation becomes a (63px) icon rail; library/profile/detail-aside become single-column. Onboarding changes from its (40% / 60%) split to a compact brand header above the form. It is not a bottom-navigation design.
- Dialog width is `min(500px, calc(100vw - 40px))`, with a maximum height of `calc(100vh - 60px)`.

## Elevation & Depth

Depth comes from white panels over cool neutral surfaces with fine borders. Library cards gain a small hover shadow (`0 5px 16px #24283108`). Dialogs use an overlay shadow (`0 20px 70px #161b2540`) and tinted backdrop (`#161b2559`). Save notifications use a small fixed-layer shadow (`0 6px 25px #161b2520`).

## Shapes

Controls and selection rows have gently rounded corners; tiles are slightly tighter, panels softer, and dialogs roundest. Use the observed radii in the frontmatter rather than introducing a universal pill shape. Avatars and category dots are circular. Containers and fields generally have one-pixel borders. The three descending brand bars are skewed (-19deg); workout charts remain rectangular interval blocks.

## Components

- **Buttons:** compact, direct, sentence-case labels. Primary/secondary/destructive buttons share a minimum height (42px), one-pixel border, and the frontmatter padding. Small buttons use (34px) minimum height and (6px 12px) padding. Secondary borders change from `#dce1e8` to `#5e7db4` on hover. Icon buttons use a pale hover surface; text/back buttons underline on hover.
- **Fields:** white, outlined, full-width controls. Form fields and the library search use (13px) text; the search has (10px 12px) padding. Optional FTP, units, and helper text are visible copy, not placeholder-only instructions. Goal choices preserve native radio inputs and surface the focus ring on the whole row.
- **Navigation:** icon plus label, (12px / 500), becoming (700) when active. Active state uses the pale blue pair and `aria-current`; hover uses `#30353d`. The charcoal rail remains at narrow widths while visible labels disappear. Desktop shortcuts are Command/Ctrl+1–3.
- **Categories and filters:** category labels pair text with a colored dot. `src/workouts.ts` supplies labels and guidance for all six zones. Library filters wrap across rows, use bordered selected surfaces with `aria-pressed`, and show counts. Search and duration controls occupy a separate row. A guidance panel explains the selected zone; the result count announces changes. Filters remain selected on return from details. Scheduling groups workouts by zone and sorts each group by duration.
- **Library cards:** whole-card buttons with category, duration, heading, compact interval chart, description, and footer action. White at rest; border and shadow change on hover.
- **Workout tiles and charts:** whole-tile buttons show category-tinted backgrounds with explicit names and source labels. Tempo retains its amber hover treatment; other categories use the cool-neutral hover treatment. Bar width encodes duration and height encodes intensity. Shared zone definitions classify the target of each block, with separate colors for Sweet Spot, Threshold and VO2 Max. All current profiles share a 130% FTP scale so a 120% interval fits with headroom; the full chart labels 50%, 75%, 100% and 120%. SVG labels and individual bar titles expose numeric targets. The weekly summary labels work at 76% FTP and above as "Tempo & above."
- **Dialogs and feedback:** native `dialog.showModal()`, Escape/close control, accessible title, and focus restoration. Save feedback is a `role="status"` notification, visible for five seconds. Errors and loading states use explicit text rather than fabricated ride outcomes.
- **Shared interaction:** focus-visible uses a (3px) `#5283d9` outline with (3px) offset; buttons press down (1px). Background, border, and shadow transitions use (160ms ease); toast entry uses (180ms ease-out). Reduced-motion disables animation and transitions, but the instantaneous press transform remains. Disabled buttons have opacity (0.55) and a wait cursor. Electron drag regions exclude interactive controls.

## Do's and Don'ts

### Do:

- **Do** preserve the charcoal shell, light canvas, and locally bundled font pairing.
- **Do** retain text labels and effort cues alongside intensity colors.
- **Do** check the final CSS cascade for every muted label, including contrast overrides.
- **Do** preserve keyboard focus, native dialog behavior, and calendar scrolling when resizing.

### Don't:

- **Don't** present planned workouts as completed rides or measured outcomes.
- **Don't** use color as the only category or selection cue.
- **Don't** turn synthesized sidecar ramps into new production tokens.
- **Don't** infer a universal spacing scale, dark theme, or raised-card system from this implementation.
