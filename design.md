# Greenhaven design

Calm and airy: soft greys, white surfaces, low-contrast borders. Forest green for important text, one green accent for actions. Status colors only for status. Values live in `web/theme.css`; change both together.

## Names for the parts of the screen
- **Menu**: the sidebar (bottom bar on phones). **Logo**: top-left.
- **View**: the main area. **Page title** on the left, **Action Button** on the right.
- **Tabs**: the row of pill buttons at the top of the View that filter or switch it.
- **Blocks**: cards and tables in the View.
- **Side Panel**: every form opens here. Slides in from the right on desktop (440px, wide 760px), full screen on phones. Never pushes the View.

## Rules
- Colors: never hard-code; add a token to `theme.css` first.
- Buttons: `.btn`, `.btn.primary` (one main action), `.btn.danger`, `.btn.sm`, `.link`.
- Fields: label above (`<Field>`); money uses `<MoneyInput>` with the $ inside the field. Choices of 2–4 options are `<Segmented>` inside `<Field group>`.
- Status is always a `<Pill>`, never bare colored text.
- Numbers use tabular figures.
- Phones (390px): no sideways page scrolling; tables scroll inside their card; the Menu is a bottom bar.
- Motion: 200–400 ms, ease-out, transform and opacity only.
