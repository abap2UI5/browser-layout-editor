# AGENTS.md — abap2UI5 Layout Editor

A browser app that turns a drag-and-drop layout into ONE abap2UI5 app class,
after the pattern of the SAP Web IDE layout editor, in the look of the other
abap2UI5 tools (no SAP code, icons, fonts or logos in the repository).
Static files, no build step, no runtime of its own in the generated code.
English for everything: code, comments, commits, docs.

## The contract

The product is the generated class. It must:

1. **Compile against abap2UI5** and build, at runtime, exactly the view the
   preview shows, with exactly the model the preview binds.
   `npm run verify:abap` proves this on the transpiled framework.
2. **Follow the abap2UI5 app template**: one class, `z2ui5_if_app`, `main` as
   ONE `IF`/`ELSEIF` dispatcher, bound data `PUBLIC`, and `view_display` /
   `on_event` / `model_init` in call order, the last two only when needed.
   The source of truth is `docs/agents/building-apps.md` in
   abap2UI5/abap2UI5.
3. **Keep the view-chain house layout**: one call per line, four spaces per
   level, `end( )` in the column of its `ele( )`, the `v =` column aligned.
   Source: the `view-chain-layout` skill in abap2UI5/abap2UI5, checked by
   the linter's `chain-house-layout` (`npm run check:abap`) and written by
   the linter's own chain writer (`src/vendor/linter/`, see Rules).
4. **Pull cleanly with abapGit**: `.abap` without BOM, `.xml` with BOM, LF,
   one final newline, no trailing blanks, max. 255 characters per line.
5. **Run on UI5 1.71**: every control, property, enum value, aggregation
   and event in `src/catalog.js` exists in 1.71. `npm test` holds the
   catalogue to `test/ui5-1.71.json`, the metadata of a real 1.71.80.

## Rules

- A control or property added to `src/catalog.js` is checked against
  `test/ui5-1.71.json`. A new control needs `npm run ui5:metadata` (with a
  1.71 tree, see README) so its metadata is in the file; the tool refuses a
  tree of another release. Never write the metadata by hand.
- A control inserted by class name (`RUNTIME` in `src/catalog.js`) comes
  from the UI5 runtime of the canvas through `runtimeDef( )`; it is never
  written into `CONTROLS` and never checked against 1.71. Everything that
  reads the catalogue goes through `getControl( )`, which knows both.
- The chain is written by the abap2UI5 linter's chain writer
  (`@abap2ui5/linter/chain-write`), the one the playground and the VS Code
  extension write with too. `src/abap.js` hands it a tree (`viewTree( )`)
  and never lays out a line of the chain itself. The designer has no build
  step, so the writer is a copy in `src/vendor/linter/`, made by
  `node tools/vendor-linter.mjs` from the INSTALLED `@abap2ui5/linter`
  (the release `package.json` pins, after `npm ci`) and never edited here:
  a layout change goes into abap2UI5/linter, is released, and the pin moves
  (`npm test` holds the copies to `source.json` and to the pinned linter;
  a pin moved without re-vendoring fails there). `bump-linter.yaml`
  re-vendors in the bump's own PR - it used to need a linter checkout it
  did not have, so every bump whose writer changed went red and none
  landed.
- `defaultAgg` is UI5's default aggregation and nothing else, because
  children of the default aggregation are written without a wrapper tag.
  Where a drop should land somewhere else, use `dropAgg`.
- Generator changes (`src/abap.js`, `src/xml.js`, `src/clas.js`) need all
  four checks: `npm run verify` (unit, linter, runtime, browser).
- An imported class (`src/clas.js`) is patched, not regenerated: only the
  view chain is rewritten, every other line stays the author's. What the
  editor cannot represent is kept as raw ABAP on its node or listed in the
  import report - never dropped silently. Every starter's class must
  round-trip byte-identically (`test/clas.test.mjs`).
- The class comes in two releases (`design.release`): 7.40 and later, and
  7.02. A generator change keeps the 7.02 class free of what 7.02 lacks
  (inline declarations, string templates, constructor and table
  expressions); `npm test` runs abaplint at v702 on it (`abaplint-702.jsonc`,
  the rules of abap2UI5's own 7.02 check), `npm run verify:abap` runs both.
- A starter (`src/starters.js`) uses only controls and properties of
  `src/catalog.js`; every starter is a test design, rendered on 1.71 too.
- `test/builder.mjs` models `z2ui5_cl_ui5_view_builder`. When the builder's
  semantics change upstream, change the model, and let `verify:abap` decide
  who is right.
- A UI5 on another host runs with the editor's rights: `?ui5=` from a
  link takes only this server, localhost and SAP's CDNs (`isLinkableUi5( )`
  in `src/ui/store.js`, the same list in `preview.html`, which takes any
  host only inside the editor's sandboxed canvas). Any other host comes
  from the UI5 field, typed by the user. Never widen the list for a link.
  A link's `?ui5=` holds for the visit (`canvasUi5( )`) and is never
  written to the preferences.
- The canvas is started twice over, by one address: an inline script in
  `index.html` sets the frame's `src` before the modules are loaded, and
  `previewUrl( )` (`src/ui/preview-url.js`) computes the same address for
  `loadPreview( )`, which keeps the frame when the two agree and says
  `hello` - the canvas answers with the `ready` (or the boot error) it
  posted before anybody listened. The inline script takes from a link's
  `?ui5=` only a plain version or `local`, never a URL: the allow-list is
  written once, in the modules. Change how the address is made in both
  places; `test/index.test.mjs` runs the two against each other, and holds
  the `<link rel="modulepreload">` list of `index.html` to the import
  graph of `src/app.js` - a new module is a new line there.
- The canvas is scaled by a CSS transform with its own size set against
  it (`src/ui/device.js`), never by `zoom`: a device is the width the
  view gets, and the one factor `canvasScale( )` translates every point
  between the editor's page and the canvas (`src/ui/preview.js`).
- The canvas frame is `sandbox="allow-scripts"` (`index.html`): a design's
  markup (`core:HTML`, a class opened from a link) runs in an opaque
  origin, never on the origin the four tools share. Never add
  `allow-same-origin`. The editor and the canvas talk by `postMessage`
  only - the editor's page never reaches into the frame (tests ask inside
  it, `frameLocator( )`), and a drag onto the canvas lands on the editor's
  shield over it, which hands the canvas the point (`src/ui/preview.js`).
  The canvas has no storage: preview code never touches it. The canvas is
  the document of one design: a design that replaces another
  (`replaceDesign( )`, or Undo and Redo across one - `state.doc`) gets the
  frame loaded anew (`sendPreview( )`), so nothing a design's markup
  started runs on under the next design.
- An edit on the selection (delete, duplicate, move, wrap, select the
  parent) is written once, in `src/ui/actions.js`, and works on every
  selected control; the keys, the command palette, the canvas toolbar and
  the context menu (`src/ui/context.js`) call it. A question to the user goes through `choose( )` in
  `src/ui/dom.js`, never the browser's `confirm( )`.
- Try is for using the view as its user would: **nothing changes the
  design there**. Decided where the design is written, never per caller:
  `commit( )`, `replaceDesign( )`, `undo( )` and `redo( )` in
  `src/ui/store.js` start with `changesDesign( )`, which refuses in Try and
  says so in the status (`TRY_HINT`); the edits of `src/ui/actions.js`
  ask it first too (`editsSelection( )`). Who offers a change asks
  `tryMode( )` and offers it not: the inspector, the Controls panel and
  the Data tab are inert with a line at their top (`reflectMode( )` in
  `src/app.js`), the class name, description, release, undo, redo and
  the File menu's New, Open, Open class, Import and Drafts are disabled,
  the outline drags nothing, the context menu disables its edits, the
  command palette leaves them out and offers *Switch to Edit*. What only
  reads or leaves the editor - the views, device, zoom, theme, Export,
  Save, Copy - works in Try. What the app in the canvas changes (a value
  typed into a bound field) is the app's model and never reaches the
  design. A new way to change the design goes through `commit( )`
  (`test/actions.test.mjs` holds the four writers and every edit of
  `actions.js` to the guard).
- The preview module (`src/preview/init.js`) runs inside UI5 1.71: ES5
  style, `sap.ui.define`, no API newer than 1.71.

## One of four tools

The Playground, the AI App Builder and the AI Agent (abap2UI5/browser-playground)
and this editor wear one look and are used the same way: the bar on a
sunken page with the mark, "abap2UI5" and the tool's name in the accent,
the work on white cards (18px radius, hairline, soft shadow, 14px apart),
pills for everything that is pressed, Inter (`fonts/`, self-hosted).

- **`src/family.js` is the playground's `src/family/family.mjs`, byte for
  byte** - the four tools (`TOOLS`), the shared storage keys, the ABAP
  releases, the words and the Export menu's labels. Never edit it here:
  change it in the playground and copy it over. `test/family.test.mjs`
  compares the two, and the palette of `styles.css` with the playground's
  `shell.css` (`PALETTE` in the test says which token is which), from
  `PLAYGROUND_DIR` or the playground's `main` on GitHub; it skips, and says
  why, when neither can be read.
- The bar's order: brand, the tool's name (the menu of the abap2UI5 sites
  and the four tools, filled from `PROJECTS` by `src/ui/tools.js`), undo
  and redo; at the right end the command palette, *File ▾*,
  *Export ▾*, ⛶ (full screen) and the appearance switch, the last control.
- One word for one thing (`WORDS`): *Design | Split | Code* and *Edit |
  Try* on the stage, *Problems* in the drawer, *Drafts* for the copies kept
  in this browser.
- The appearance (◐ as the system, ☀, ☾) is ONE setting for all four tools,
  under `THEME_KEY` in localStorage (`src/ui/appearance.js`), never in the
  editor's preferences; a change in another tab arrives as a `storage`
  event.
- The release select has `RELEASES`' four entries, remembered under
  `RELEASE_KEY` for every tool (`src/ui/release.js`); `v702` writes the
  7.02 class, the others the 7.40+ class. A design opened from a file or a
  link keeps its own release and does not change the remembered one.
- The Export menu has `EXPORT_ENTRIES` in their order, then the editor's
  own. *Open in* hands the class to the other three tools in the
  playground's share fragment (`src/handoff.js`), at `toolUrl( )` against
  the playground's address.
- Ctrl+S keeps a draft in this browser, as in every tool - never a download.
- `?` opens the help every tool has (`helpDialog( )` in `src/ui/keys.js`):
  `HELP.title`, then `HELP.about` (what the editor does) and `HELP.keys`
  (the `SHORTCUTS` table) - one place lists the keys.
- The status is one muted line right after the class fields (`#statusText`,
  `setStatus( )` in `src/ui/dom.js`): every toast lands there too, and the
  problems are a link to their list. Never a second place that says what
  happened.
- Below 820px, and on a phone held sideways (`PHONE` in `src/ui/phone.js`,
  the same query in `styles.css`), one pane at a time behind the pills
  *Controls | Design | Code | Props* (`.workspace[data-pane]`); the bar
  drops the word "abap2UI5" there, as the other tools do, and its menus
  and fields open in one sheet (`phoneSheet( )`) - the same elements,
  moved there and back, never copies.
- The first visit gets the playground's hint strip, `FIRST_STEPS` with four
  chips that act (`src/ui/first-steps.js`), under the canvas and never
  over the view; closed once, closed for good,
  and never over a design that came by link or an opened class. The
  browser tests start with it closed (`test/e2e/fixtures.mjs`).
- The UI5 field of the canvas suggests `UI5_RELEASES` (labels by
  `ui5Label`), the releases the playground's UI5 check offers
  (`src/ui/ui5field.js`).

The canvas theme is *Auto* by default (`src/ui/canvas-theme.js`): Horizon,
light or dark as the editor - Quartz on a UI5 before 1.102 - switched in
place, without booting UI5 again. A theme picked in the select stays.
Which UI5 has which theme is written once, `themeInUi5( )` there (Quartz
from 1.65, Horizon from 1.102, Belize before 1.136): the select disables
and labels the others as soon as the version is known - from the UI5
field when it holds a version, else from the canvas's `ready`
(`onUi5Version( )` in `src/ui/preview.js`). The check after boot
(`onThemeFallback( )`) stays as the safety net for what the list gets
wrong or learns too late. A new option in the select needs its range
there.

## Commands

| Command | What |
|---|---|
| `npm run serve` | The designer on http://127.0.0.1:8080/ |
| `npm test` | Unit tests (catalogue vs. 1.71, class format, chain vs. builder model, import, the vendored chain writer, `index.html` against the modules it preloads and the canvas it starts, the tooling and the workflows, `family.js` and the palette vs. the playground - `PLAYGROUND_DIR=<checkout>` to compare with a local one) |
| `npm run check:abap` | abap2UI5 linter over the generated classes |
| `npm run check:abap702` | abaplint at v702 over the generated 7.02 classes (also part of `npm test`) |
| `npm run verify:abap` | Transpile and run the generated classes on abap2UI5 |
| `npm run test:e2e` | The designer in Chromium, UI5 current and 1.71 |
| `npm run verify` | All of the above |

## Pins and how they move

Every npm dependency is pinned **exactly** (no caret in `package.json`): the
checks run on the versions the lockfile names. Three things move the pins,
each through a pull request - never move one by hand without its gate.

| | |
|---|---|
| `bump-linter.yaml` | Weekly: pins `@abap2ui5/linter` to its latest release, re-vendors its chain writer (`tools/vendor-linter.mjs`) and opens a PR behind all four checks |
| `bump-runtime.yaml` | Weekly: pins `@abap2ui5/node-runtime` to its latest release, `@abaplint/transpiler-cli` to the version that release was built with, and names the release in the README ("verified against"), behind `npm test`, `check:abap` and `verify:abap` |
| `dependabot.yml` | Monthly: the other npm pins and the actions, majors separated |

- The linter and the runtime are not Dependabot's (ignored there): a 0.x
  minor of the linter is a "major" to it, and the runtime never moves
  without its transpiler and the README.
- `@abaplint/transpiler-cli` is the version in `abap2ui5.transpiler` of the
  runtime's `package.json`, never newer: `abap2ui5-transpile` refuses any
  other.
- A bump that turns a check red is fixed in the bump's PR - in the
  generator, the catalogue or the tool - not by an exclusion in
  `abap2ui5lint.jsonc`.
- A new workflow pins its actions to commits (`uses: owner/action@<sha> # vX.Y.Z`);
  `test/repo.test.mjs` holds every workflow to it.

## Publishing

`pages.yaml` publishes a push to `main` after its `test` run was green -
the commit tested, and only while it is main's newest. It copies the files
it names: a new file or folder the editor loads goes into its `cp` line
(`test/repo.test.mjs`).
