# Configured dish modifiers (CAT-01)

This additive flow retains the free-form per-portion preparation note from R13.
No existing dish receives options merely by upgrading. The owner enters
dish-specific groups in **Manage restaurant → Products → Edit product** and
reviews the reason and changes before saving.

- Each group configures its minimum and maximum permitted choices. Minimum 0
  is optional. Max 1 makes the options mutually exclusive. Options carry a
  nonnegative whole-kip add-on price per portion.
- Staff choose the options when adding the dish (the add-on total is visible).
  Identical option selections may group; different selections cannot silently
  combine. Split an existing line into a separate portion before changing that
  single portion's options or note.
- Only configured option identifiers are accepted from Staff. The server
  resolves all names and prices from the current product version, rejects
  invalid choices, and freezes their exact labels/prices together with the
  original unit price and preparation note. Existing bills, splits, and
  settlement math operate on the full unit price.
- In a queued/offline order, the original option IDs and priced snapshot are
  retained. Changing a menu pauses the queued order. A withdrawn option must be
  reviewed and removed or replaced explicitly. The station receives immutable
  preparation labels, without add-on prices. There is no live-menu look-up to
  rewrite an already submitted dish.
- Owner-entered group and option labels are displayed verbatim in each locale;
  automatic translation or separate translation fields for these labels are not
  part of this release. Modifier choices do not create independent station
  work or inventory rows: they follow the parent dish's normal route.

Migration `0024_modifiers.sql` is additive; apply all migrations before serving
the revised Worker. Legacy clients that omit modifier configuration during
product edits retain existing configurations. Legacy clients can still order
unchanged dishes, but a required group cannot be bypassed by an older client.

Tests: `bun run check`; `bun run --cwd apps/api check:local-api` includes
`probes/modifiers.mjs`; for the real local web flow export the Expo web build
and run `node probes/modifiers-web.mjs` from the worker probe directory with a
local Chromium executable configured. All fixture groups/options are synthetic.
