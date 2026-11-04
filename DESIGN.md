---
name: Dropped
description: A restrained cycling workspace with room to ride.
colors:
  paper: '#f6f7f3'
  white: '#ffffff'
  ink: '#243c36'
  muted: '#68746d'
  line: '#e1e6dc'
  forest: '#183e35'
  green: '#39694f'
  lime: '#d2e49e'
  endurance: '#93b59c'
  tempo: '#cf9b55'
  recovery: '#c3d0bc'
  muted-contrast: '#596a53'
  chart-endurance: '#91b39a'
  chart-tempo: '#c79a59'
  primary-hover: '#2c5847'
  secondary-hover: '#edf1e8'
  destructive: '#953f35'
  destructive-hover: '#7b342c'
  navigation-active: '#d5e5b1'
  navigation-ink: '#193d30'
  endurance-surface: '#edf3e9'
  tempo-surface: '#faf0df'
  recovery-surface: '#f1f2eb'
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
    backgroundColor: '{colors.forest}'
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
    textColor: '#476443'
  library-card:
    backgroundColor: '{colors.white}'
    textColor: '{colors.ink}'
    rounded: '{rounded.panel}'
    padding: '22px'
  workout-tile:
    backgroundColor: '{colors.endurance-surface}'
    textColor: '#37583e'
    rounded: '{rounded.tile}'
    padding: '12px 10px 9px'
---

# Design System: Dropped

## Overview

**Creative North Star: "Room to ride"**

A restrained, task-first cycling workspace: a forest sidebar anchors a light neutral working canvas. Compact information, quiet separators, and readable workout structure support weekly planning rather than performance spectacle.

Manrope headings and DM Sans body text pair with subdued endurance green and tempo amber. Brand expression lives in the slanted three-bar mark, lime period, and onboarding road illustration; working screens stay practical.

**Key Characteristics:**

- Forest navigation, pale working canvas, white task surfaces.
- Compact type and explicit workout labels.
- Flat containers with restrained state feedback.

Source authority: `src/styles.css`, `src/components.tsx`, `src/App.tsx`, and font imports in `src/main.tsx`; product constraints are in `PRODUCT.md`. The token catalog is representative; the source stylesheet includes additional contextual colors and size variants. Frontmatter names without matching CSS variables are documentation aliases for observed literals. Spacing entries are recurring measurements, not an enforced scale.

## Colors

### Primary

- **Forest** anchors the sidebar, onboarding aside, and primary buttons; **green** accents native form controls.
- **Lime** appears in the brand mark and period. Active navigation uses the separate **navigation-active** and **navigation-ink** pair.

### Secondary

- **Endurance**, **tempo**, and **recovery** identify workout categories in legends. Their pale **surface** counterparts tint calendar tiles; amber denotes tempo, not general urgency.
- Workout bars use **chart-endurance** and **chart-tempo**, not the corresponding legend tokens. Recovery bars match the recovery token. Preserve this actual distinction when reproducing existing charts.
- **Destructive** supplies the filled removal-button treatment; errors also use red-tinted text and surfaces.

### Neutral

- **Paper** is the working canvas; **white** is for cards, fields, and the calendar. **Ink** carries primary text; **line** supplies recurring separators.
- **Muted** remains the root secondary-text token, including page descriptions, week summaries, and calendar legends.
- **Muted-contrast** is the final, darker override for many small labels. The late stylesheet block covers titlebar/status, calendar dates/rest/add controls, library copy, chart axes/captions, detail metadata/footnotes, profile facts/availability, form hints/units, and onboarding progress/privacy text. Read the full cascade for every muted-text use; earlier pale literals in those selectors are not the final colors.
- Sidebar text stays light, while semantic category text and selected states retain their own colors. Placeholders use muted-contrast, approximately **5.40:1** on paper and **5.82:1** on white. These color-pair calculations cover the named foreground and background combinations.

The sidecar's eight-step tonal ramps are synthesized preview metadata, not additional application colors or approved UI states.

## Typography

- **Manrope, sans-serif:** brand and headings. Base hierarchy is in the frontmatter. Observed variants include week title (20px), detail title (38px), onboarding form title (33px), and onboarding aside heading (41px). These are contextual sizes, not a modular scale.
- **DM Sans, sans-serif:** body, controls, and metadata. The body token describes common explanatory paragraphs; CSS does not set a global body font size. Small supporting text is usually 9–12px, with some 8px tile footers at narrower widths.
- Paragraphs default to line-height 1.6; descriptive blocks sometimes use 1.7–1.9. Existing copy widths vary by context (60–66ch); there is no universal text measure.
- Local font imports supply DM Sans weights 400–700 and Manrope 500–800. Preserve these offline assets rather than introducing network font dependencies.

## Layout

- Desktop shell: full viewport height, minimum height (520px), sidebar (220px), titlebar (58px), and independently scrolling main content. Default main padding is (34px 34px 40px).
- Calendar: seven equal columns; supporting sections use a (1.1fr / 1fr) split. Library: three columns with (20px) gaps. Detail: flexible content plus a (260px) aside. Profile: (275px / 1fr), capped at (1000px).
- At **1500px and above**, main padding becomes (40px 46px); calendar cells and tiles become roomier.
- At **1190px and below**, sidebar narrows to (192px), main padding to (27px 24px), and detail/profile asides to (215px).
- At **1020px and below**, sidebar is (172px), library becomes two columns, and detail/supporting calendar sections stack. The calendar preserves seven columns of at least (92px), with horizontal scrolling and (644px) toolbar/legend minimum widths.
- At **760px and below**, navigation becomes a (63px) icon rail; library/profile/detail-aside become single-column. Onboarding changes from its (40% / 60%) split to a compact brand header above the form. It is not a bottom-navigation design.
- Dialog width is `min(500px, calc(100vw - 40px))`, with a maximum height of `calc(100vh - 60px)`.

## Elevation & Depth

Depth is mostly tonal: white panels, pale green context surfaces, fine borders. Library cards gain a small hover shadow (`0 5px 16px #243c3608`). Dialogs use a substantial overlay shadow (`0 20px 70px #142c3540`) and tinted backdrop (`#122a2459`). Save notifications use a small fixed-layer shadow (`0 6px 25px #1e382420`). There is no general raised-card treatment.

## Shapes

Controls and selection rows have gently rounded corners; tiles are slightly tighter, panels softer, and dialogs roundest. Use the observed radii in the frontmatter rather than introducing a universal pill shape. Avatars and category dots are circular. Containers and fields generally have one-pixel borders. The three descending brand bars are skewed (-19deg); workout charts remain rectangular interval blocks.

## Components

- **Buttons:** compact, direct, sentence-case labels. Primary/secondary/destructive buttons share a minimum height (42px), one-pixel border, and the frontmatter padding. Small buttons use (34px) minimum height and (6px 12px) padding. Secondary borders change from `#d9e0d6` to `#b3c3b3` on hover. Icon buttons use a pale hover surface; text/back buttons underline on hover.
- **Fields:** white, outlined, full-width controls. Form fields use (13px) text; the library search is a compact variant with (12px) text and (10px 12px) padding. Optional FTP, units, and helper text are visible copy, not placeholder-only instructions. Goal choices preserve native radio inputs and surface the focus ring on the whole row.
- **Navigation:** icon plus label, (12px / 500), becoming (700) when active. Active state uses the lime-toned pair and `aria-current`; hover uses `#244a3f`. The forest rail remains at narrow widths while visible labels disappear. Desktop shortcuts are Command/Ctrl+1–3.
- **Categories and filters:** category labels are small text plus a colored dot, not filled pills. Endurance, tempo, and recovery remain named. Library filters use bordered selected surfaces and `aria-pressed`; the informational starter badge is separate.
- **Library cards:** whole-card buttons with category, duration, heading, compact interval chart, description, and footer action. White at rest; border and shadow change on hover.
- **Workout tiles and charts:** whole-tile buttons, category-tinted backgrounds, duration, name, category, interval bars, and source label. Tempo has an amber hover treatment; recovery currently shares the general green hover treatment. Bar width encodes duration; height encodes intensity. Intensity below 50% FTP is recovery, 50–under 78% endurance, and 78% or more tempo. SVGs have descriptive accessible labels; full charts add axes, captions, and effort context.
- **Dialogs and feedback:** native `dialog.showModal()`, Escape/close control, accessible title, and focus restoration. Save feedback is a `role="status"` notification, visible for five seconds. Errors and loading states use explicit text rather than fabricated ride outcomes.
- **Shared interaction:** focus-visible uses a (3px) `#779e42` outline with (3px) offset; buttons press down (1px). Background, border, and shadow transitions use (160ms ease); toast entry uses (180ms ease-out). Reduced-motion disables animation and transitions, but the instantaneous press transform remains. Disabled buttons have opacity (0.55) and a wait cursor. Electron drag regions exclude interactive controls.

## Do's and Don'ts

### Do:

- **Do** preserve the forest shell, light canvas, and locally bundled font pairing.
- **Do** retain text labels and effort cues alongside intensity colors.
- **Do** check the final CSS cascade for every muted label, including contrast overrides.
- **Do** preserve keyboard focus, native dialog behavior, and calendar scrolling when resizing.

### Don't:

- **Don't** present planned workouts as completed rides or measured outcomes.
- **Don't** silently equate chart fills with legend colors; they currently differ.
- **Don't** turn synthesized sidecar ramps into new production tokens.
- **Don't** infer a universal spacing scale, dark theme, or raised-card system from this implementation.
