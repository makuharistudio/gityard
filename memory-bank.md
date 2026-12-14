# Gityard memory bank

Checklist of the required behavior. A box is checked only after the item was implemented and exercised.

The page is plain JavaScript in `js/`. There is no TypeScript build and no Node package. The scanner check is `python3 scripts/scan-repos.py --self-test`. The UI checks below were exercised in headless Chromium. Later checks used `python3 scripts/serve.py`, which reads scan output from the collection's `.assets` directory. That output is not kept in the install folder.

## Home

- [x] Contribution heatmap from commit dates across all repositories. A fixed-clock logic run of `js/heatmap.js` counted 3 contributions in the last year ending 2026-12-13, and 11 in calendar year 2025. Chromium, against the temporary collection on 2026-12-14, showed `11 contributions in 2025`.
- [x] Clickable year filter (LAST plus each year present in the index). Selecting 2025 changed the total to `11 contributions in 2025`.
- [x] CSS grid of squares colored by intensity (0, 1–2, 3–5, 6–9, 10+). The 2025-07-19 cell was level 4 (11 commits).
- [x] Hover tooltip with date and count. Pointerover on that cell showed `2025-07-19 — 11 commits`.
- [x] Clicking a heatmap square opens `#/d/YYYY-MM-DD`. The 2026-11-02 square was an anchor labeled `2026-11-02 — 2 commits`. The day page header was that date. beta was listed before alpha. Subjects linked to revision pages. File counts were `1 file` and `9 files`.
- [x] Heatmap squares, month names, and the Mon/Wed/Fri labels follow the font and the panel width. Chromium at 1400×900 and font 13 showed 13px weekday type and a heatmap 179.8px tall (20vh is 180). Font 20 raised that type to 20px and kept the month band above the squares. At 1100×900 and font 13 the grid filled the panel (1063px of 1066) and was 157px tall. At 390×844 the squares matched the font (13, then 20, then 8) and the year scrolled sideways (817px of grid in a 356px scroller at font 13). A horizontal touch drag moved the heatmap. A vertical touch drag scrolled the page.
- [x] Repository list sorted by most recently updated. Order was signal (2026-12-13T06:00:00Z), field-notes (2026-11-28T12:00:00Z), empty (no commits).
- [x] Each row shows name (link), description, language, and relative update time. The signal description was "Range signals and call logs." and the language was Python. field-notes was JavaScript. Empty shows em dashes.
- [x] Single Export All control labeled with uncompressed working-tree size. Chromium showed a label starting `EXPORT ALL ·` linking at `data/zips/export-all.zip`. HTTP GET returned 200. The archive contained `signal/` and `field-notes/` and no `.git` directory.

## Repository

- [x] Hash route for a repository (`#/r/signal`) and for a branch (`?branch=feature/hud`).
- [x] Branch button defaults to the default branch (`BRANCH main`). The menu lists the other branch (`feature/hud`). Arrow-key focus landed on that item. Opening `feature/hud` and `src/` listed `hud.txt`.
- [x] HISTORY opens the revision page for the branch tip. On alpha it showed "Extend the yard log", the changed-file tree, DELTA, and FULL. Opening `notes/` kept the tree on the page and listed `log.txt`. Selecting that file kept the tree and showed `alpha\nbeta\n`.
- [x] Relative English timestamps. A fixed clock at 2026-12-13T12:00:00Z produced `34 minutes ago`, `2 hours ago`, `2 weeks ago`, `4 months ago`, and `1 year ago`. Unparseable input falls back to the original string. The browser row used an `ago` phrase.
- [x] File listing with name, latest commit subject, date, and size. RAW download link present. Directory names `notes/` and `src/` were listed. `notes/field report.txt` (space in the name) was in the index.
- [x] Download one file raw, or the current branch tip as a zip (`ZIP ·` on signal main). `feature%252Fhud.json` returned HTTP 200. The spaced raw path returned HTTP 200. A single-encoded slash path returned 404, which is the intended server behavior.
- [x] Line diff: removed line struck through on a red background, added lines on a green background. `src/main.txt` showed the deleted `return name.toUpperCase();` and the added `name.trim()` / `return clean;` lines. Computed style was `line-through` on the deletion. The red and green backgrounds differed. That earlier pass is unchanged. This pass showed DELTA and FULL for `notes/log.txt` and for `preview/shot.png`.
- [x] FILE HISTORY row click selects the revision and does not change the hash. The older alpha row replaced FULL with `alpha\n` and left one selected row. The REV link is the control that opens the revision page. It opened "Open the yard log" by Yard Tester, with `notes/`, `preview/`, and `README.md` in the tree.
- [x] FULL sits under DELTA. Text uses a scrollable `pre`/`code`. COPY on the older log text wrote `alpha\n` to the clipboard and the status became COPIED. `preview/shot.png` rendered in FULL with no COPY button. `preview/mark.svg` rendered the image and the source, with COPY.
- [x] The download label is RAW. The page text did not contain RAW TIP.
- [x] README.md rendered under the file list at the repo root. `![Schematic](./preview/img-2026-11-schematic.gif)` and the png, svg, jpg, and webp pictures became `<img>` tags with `alt`, `loading="lazy"`, and a `data/blobs/` src. Chromium decoded each one (the svg was 40px wide, the others 1px). The identical second gif used the same blob URL. An `https://` image stayed as its alt text. A `javascript:` link was dropped. A raw `<script>` stayed text. No extra `script` element was created.
- [x] Markdown tables render as HTML tables. The separator row made `DAY 1`, `DAY 2`, and `DAY 3` into `<th>`. The money cells were body cells. `:-`, `:-:`, and `-:` computed to left, center, and right.
- [x] signal's binary `assets/noise.bin` is marked binary, offers RAW, and does not render as text. empty.git says EMPTY REPOSITORY.
- [x] Rename history: `src/util.txt` lists "Helpers report ready", "Rename helpers to util", and "Open the yard log".
- [x] Directory paging (200 rows) is covered by the logic run with 450 synthetic entries. The temporary trees fit on one page, so PREV/NEXT was not clicked in the browser.

## Chrome

- [x] Themes dark (default), light, horizon, hc-green, hc-blue, hc-orange via CSS custom properties. Chromium applied horizon, stored `gityard-theme`, and kept `data-theme="horizon"` across reload. Body background became `rgb(7, 17, 54)`.
- [x] Timezone control. LOCAL is the default and stores `gityard-tz`. The clock label included a numeric UTC offset. Switching to UTC changed the clock to a ` UTC` suffix with no numeric offset, and the choice was stored.
- [x] Monospace stack includes Courier New and Liberation Mono. Computed `font-family` matched that stack.
- [x] Top bar and status bar use `flex-wrap`. At 390px both bars were taller than `--bar` (22px). This pass measured top 88px and status 66px. No hamburger menu.
- [x] FONT sits immediately to the right of THEME. The options are 8 through 20. The default computed size is 13px. Choosing 20 changed the body size to 20px and a table row to 30px, stored `gityard-font`, and kept 20px after reload. Choosing 8 changed the body size to 8px.
- [x] The repository header says UPDATED and the relative time. The page text had no separate UPD label.
- [x] Links do not underline on hover. `a:hover` sets `text-decoration: none` and `color: var(--link-hover)`. The dark token is `#ffffff`. The light token is `#2a6fdb`. The REV link's computed decoration was `none`.
- [x] Content-Security-Policy meta tag allows only same-origin scripts, styles, and fetches. It does not allow `unsafe-inline` or `unsafe-eval`. `index.html` has no inline script. The saved theme is applied by `js/boot.js`.

## Data and docs

- [x] `scripts/scan-repos.py` writes `days.json`, then `index.json` last, plus branch JSON, history JSON, revision JSON, raw blobs, image blobs, and zips. Those files live in the collection's `.assets` directory. The page requests them as `data/...`. Self-test passed. An earlier fixture stored five image files for six picture paths under `data/blobs/`, including one shared gif blob. A later scan of `/tmp/gityard-font-yard` wrote `/tmp/gityard-font-yard/.assets/index.json` and left the install folder without a `data/` directory. `--out` pointed at the install folder exited 2 and created nothing. `publish-repo.sh` on a project named `.assets` exited 1 with the reserved-name warning and created no bare repository. `scripts/serve.py` mapped `/data/index.json` to that external index. `/data/../index.html` returned 400.
- [x] Scanner path resolution and caps are documented in README.md and implemented in `pick_collection`.
- [x] README.md documents Toolbx install (`sudo dnf install toolbox`), `toolbox create` / `toolbox enter`, installing Git inside the toolbox, creating `~/gityard`, publishing `~/Projects/mypersonalwebsite`, the scanner, the static server, the read-only rule, and timezone handling. It states that the UI needs no Node, npm, or build step.
- [x] `scripts/publish-repo.sh` creates the bare repo before pushing. This was exercised in an earlier session: a missing remote path failed with "does not appear to be a git repository"; the script then created that path, pushed `HEAD` to `main`, and a second run reported "Everything up-to-date".
- [ ] The Toolbx container was not created or entered on this machine (Toolbx is a Fedora/RHEL host tool). The Git init, push, scan, and serve steps were run directly on the host instead.

## Limits observed while testing

- File text diffs stop after `maxContentVersions` indexed blobs (default 8, plus one extra slot). Older revisions stay in the history table with reason `not-indexed`.
- Export size is the sum of blob sizes, not the zip byte size.
- The heatmap day is the author-date calendar day (`%aI`), not a converted UTC day. The TZ control changes the clock and the absolute tooltips. It does not move heatmap squares.
- Markdown images are same-origin files. On disk they are `<collection>/.assets/blobs/<oid><ext>`. The page requests `data/blobs/<oid><ext>`. It does not use `data:` URLs, because `img-src` is `'self'`. `https://` images are not requested. Raw HTML in Markdown stays text.
- Scan output is refused inside the gityard install folder. `.assets` is a reserved repository name.
- Only the repository-root README is passed through the Markdown renderer. Other `.md` files are shown as source on the file page.
- A heatmap day can list a commit that has no `data/commit/<id>/<hash>.json` when that commit is outside both `maxCommits` and the file-history window. The revision page then says REVISION UNREADABLE.
