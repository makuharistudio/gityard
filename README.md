# Gityard

Browser-based, offline, non-collaborative, and read-only browser for Git repositories stored on local disk.

![Gityard](./preview/img-2026-12-gityard.gif)



## Overview

This tool displays personal project code deltas in a browser after pushing them to your local Git installation. This app's name comes from the notion of reading code in your own "backyard".

* Configure a directory for delta information for all your backed up repositories.
* Run a Python scanner to create a static index.
* The application does not run Git itself.
* Vibe-coded in plain HTML, CSS, JavaScript, and Python.
* No 3rd party libraries or frameworks.

Vibe-coded with Grok Build.



## Feature summary (by Grok)

* **Browse local repositories offline**: No accounts, no cloud, and no network needed.

* **Contribution heatmap**: A calendar grid on the main page lets you filter by year and open every repository updated on a selected day.

![Gityard heatmap](./preview/01-heatmap.png)

* **File hierarchy and history**: Displays the delta red and green diffences for each code revision. Text-based and image files are rendered onscreen with copy to clipboard buttons.

![Gityard heatmap](./preview/02-deltas.png)

* **Markdown rendering**: Lets you view a project's main README.md like you would on GitHub with support for image and HTML table renders.

![Gityard heatmap](./preview/03-markdown-rendering.png)

* **Downloads and export**: Download individual files, the latest tree of a repository, or all repositories combined as a ZIP file.

![Gityard export all repos](./preview/04-export-all-repos.png)

![Gityard export current repo](./preview/05-export-repo-latest.png)

* **Military HUD interface**: Dense monospace Heads Up Display-style layout with multiple colour themes including dark, light, horizon, and high-contrast.

![Gityard theme light](./preview/06-theme-light.png)

![Gityard theme horizon](./preview/07-theme-horizon.png)

![Gityard theme high contrast orange](./preview/08-theme-hc-orange.png)

* **Safe by design**: Strict HTML escaping, Content-Security-Policy, path sanitisation, and textContent/createElement usage throughout. All Git-sourced data  including messages, filenames, Markdown, diffs, etc are treated as untrusted.

* **Zero build, zero dependencies**: Pure browser JavaScript + HTML + CSS. A small scanner script generates the JSON indexes and extracts image blobs. Optional toolbox isolation keeps Git and tools off your host system.

* **Your data stays on your machine**: Push from project folders into local bare repositories; the web UI never writes back to Git.



## Initial setup

Installing Toolbox is optional, but it borders Git off your host machine.

1. Install and enter toolbox

```
sudo dnf install toolbox
toolbox create toolbox-gityard
toolbox enter toolbox-gityard
```

2. Install Git and Python3 inside the toolbox

```
sudo dnf install git python3
```

3. Configure your repository collection directory
   - Define a central folder a.k.a. "yard" where you will push the updates of your projects to. From this project's folder, open `gityard.config.json` in a text editor and update the `reposPath` variable to your desired directory e.g. `~/gityard`. **Important!** this is a separate directory from this project's application folder, which for example might be `~/Projects/gityard`
   - Create that central folder
   
```
mkdir -p "$HOME/gityard"
```

4. Push a project into your yard
   - From the Gityard project, push one of you projects, preferrably one that already has at least one commit. In this example, `~/Projects/mypersonalwebsite`.

```
cd ~/Projects/gityard
sh scripts/publish-repo.sh ~/Projects/mypersonalwebsite
```
   - This creates `~/gityard/mypersonalwebsite.git`, points a remote named `gityard` at it, and pushes `HEAD` to `main`.

   - Check the remote to confirm the project is recognised:

```
git -C ~/Projects/mypersonalwebsite remote -v
```

5. Run the scanner
   - The scanner runs Git read commands, writes JSON, raw blobs, image blobs, and ZIP snapshots. It does not commit, check out, or push. Strings it writes are sanitised so the JSON avoids unexpected characters.
   - The scan writes into the yard, not into the gityard application folder. The default directory is `~/gityard/.assets`, with `.assets` treated as a reserved name.

```
cd ~/Projects/gityard
python3 scripts/scan-repos.py
```

6. Run gityard

```
cd ~/Projects/gityard
python3 scripts/serve.py
```

  - Open **[http://127.0.0.1:8080](http://127.0.0.1:8080)** in your browser.



## Daily workflow

1. Push projects into gityard for the first time

```bash
sh ~/Projects/gityard/scripts/publish-repo.sh ~/Projects/other
```

2. Push project updates into gityard
   - `HEAD:main` writes `main` in `~/gityard/mypersonalwebsite.git` from the branch you have checked out.

```
toolbox enter toolbox-gityard
cd ~/Projects/mypersonalwebsite
git add .
git commit -m "Your change description"
git push gityard HEAD:main
```

**Note**: If the remote is missing, or the push says `does not appear to be a git repository`, run `publish-repo.sh` again. It creates the bare repo, fixes the `gityard` URL, and pushes.

```
cd ~/Projects/gityard
python3 scripts/scan-repos.py
```



## Application notes (by Grok)

### Timezone

The status clock and timestamps use the browser's local zone by default. The label includes the UTC offset, for example `2026-12-13 07:04 UTC-05:00`.

The TZ control toggles between LOCAL and UTC. The choice is stored in `localStorage` under `gityard-tz`. `js/boot.js` applies it before the modules run.

Relative phrases (e.g. `3 hours ago`, `2 weeks ago`) are the distance between the commit instant and the clock. They do not change with the zone.

Heatmap days are the author-date calendar days Git recorded (`%aI`). They are not shifted into the browser zone. A commit made on 13 December in the author's zone stays on that square.

### Themes and type size

The THEME control selection is stored in `localStorage` under `gityard-theme`. Dark is the default.

The FONT control has sizes 8 to 20. 13 is the default. The selection is stored in `localStorage` under `gityard-font`.

`js/boot.js` applies the saved theme and font size.

### Routes

Hash routes keep deep links on one page. `scripts/serve.py` serves the files. The browser never asks the server for a route.

| Hash                                           | View                                                     |
|------------------------------------------------|----------------------------------------------------------|
| `#/`                                           | Heatmap and repository list                              |
| `#/?year=2025`                                 | Heatmap limited to that calendar year                    |
| `#/r/<id>`                                     | Default branch of a repository                           |
| `#/r/<id>?branch=feature/hud`                  | Another branch                                           |
| `#/r/<id>?dir=src`                             | A directory                                              |
| `#/r/<id>?file=src/main.js`                    | File history, line diff, and full preview                |
| `#/d/2026-11-02`                               | Repositories that committed on that author-calendar day  |
| `#/r/<id>?rev=<hash>`                          | Revision history: changed files, delta, and full preview |
| `#/r/<id>?rev=<hash>&dir=src&file=src/main.js` | The same revision, with a directory and a selected file  |

`?view=history` is ignored. HISTORY opens the revision page for the branch tip.

Branch names may contain slashes. The file on disk is named with a single URL-encoding (`feature%2Fhud.json`). The URL encodes that name again, because the server decodes `%2F` once and would otherwise treat it as a path separator.

### Collection path

`gityard.config.json`:

```json
{
  "reposPath": "~/gityard",
  "outPath": "~/gityard/.assets"
}
```

`reposPath` is the directory `publish-repo.sh` writes. Change it when the bare repos live somewhere else. `outPath` is the scan output: JSON, raw blobs, image blobs, and zips.

Resolution order:

1. `--repos`
2. `GITYARD_REPOS`
3. `~/gityard`, when `reposPath` is missing or is still `./repos` and `~/gityard` already contains a repository
4. `reposPath`, when it is set (the scan exits 2 if that directory is missing)
5. `~/gityard` if that directory exists
6. `./repos` if that directory exists
7. otherwise `~/gityard` (the scan exits 2 if the directory is missing)

A `reposPath` of `./repos` still yields to `~/gityard` once that directory contains a repository. `--repos` forces another collection, and that collection's scan output is `<collection>/.assets` unless you also pass `--out`.

Output follows `--out`, then `GITYARD_OUT`, then `outPath` when you did not override the collection, then `<collection>/.assets`. A path inside the gityard install folder is refused. `./data` is the old default and is treated as `<collection>/.assets`. Passing `--repos` or `GITYARD_REPOS` keeps the assets beside that collection instead of writing into the configured `outPath`.

Caps in the same file: `maxFileBytes`, `maxRawBytes`, `maxReadmeBytes`, `maxCommits`, `maxFileHistory`, `maxContentVersions`, `maxLog`, `maxEntries`. Raise a cap and rescan when a file is marked too large or a history says it was not indexed.

`schematic.git` displays as `schematic`. One subdirectory in the collection is one entry. Working trees are indexed too.

Put a one-line description in `~/gityard/mypersonalwebsite.git/description`. `Unnamed repository` is skipped. The scanner then uses README frontmatter `description`, then the first paragraph.

### Index

`~/gityard/.assets/days.json` is written, then `index.json` last. The page loads them as `data/days.json` and `data/index.json`. Repositories are newest-first by commit time, plus contribution days and the export zip. The day counts in the index and the rows in `days.json` come from the same `git log` parse.

One JSON file per branch holds the commit list, the flat tree, a `media` map of tip image paths, and README text.

File history JSON holds a bounded set of revisions plus a baseline for the diff. Image revisions store a `media` URL instead of line text. SVG keeps the source text as well.

`~/gityard/.assets/commit/<id>/<hash>.json` is the revision page. It lists only paths that commit changed. The page requests `data/commit/...`.

`~/gityard/.assets/raw/` holds tip blobs for RAW download. Binary files (NUL in the first 8 KB, or invalid UTF-8) are downloadable and are not rendered as text.

`~/gityard/.assets/blobs/` holds image bytes by Git object id. Unchanged images are not copied again. A rescan deletes `blobs/`, `commit/`, and `days.json` inside `.assets`, then writes the current set.

`~/gityard/.assets/zips/export-all.zip` is every repository's default-branch tree. The button label is the sum of those blob sizes (B / KB / MB / GB), the uncompressed total, not the zip byte size. Per-branch zips use the same snapshot. Git history is not included.

### Other

The page still requests `data/...` URLs. `scripts/serve.py` maps `/data/` onto `~/gityard/.assets`. Nothing under that tree is stored next to `index.html`.

- `~/gityard/.assets/days.json`: repositories and commit subjects for each author-calendar day. The heatmap links here.
- `~/gityard/.assets/commit/<id>/<hash>.json` — files changed in one commit, with text or an image URL for each side. One file per commit hash. A hash that already exists is not rewritten.
- `~/gityard/.assets/blobs/<oid><ext>` — image bytes, one file per Git blob id. `gif`, `png`, `svg`, `jpg`, `jpeg`, and `webp` are extracted when the magic bytes match. The same blob is stored once, including across commits and renames. The page asks for these as `data/blobs/...`. It does not use `data:` URLs. The Content-Security-Policy allows images only from this origin (`img-src 'self'`), so a data URL would be blocked. SVG is served as a file and shown with `<img>`, which does not run scripts inside the file.

`python3 -m http.server` only serves the install folder. The index and the blobs are not there, so the page stays empty. `scripts/serve.py` serves the UI from the install folder and `/data/` from `~/gityard/.assets`. A `file://` URL blocks `fetch`.

### Security

Git data is untrusted: commit messages, author names, file names, branch names, file contents, README Markdown, and diff lines.

The page does not use `innerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, or the `Function` constructor. Text goes in with `textContent`. Elements are created with `createElement`. Attributes are set with `setAttribute`.

`js/markdown.js` escapes every text node by assigning `textContent`. The tags it builds from the Markdown source are `h1`–`h6`, `p`, `ul`, `ol`, `li`, `pre`, `code`, `a`, `hr`, `strong`, `em`, `img`, `table`, `thead`, `tbody`, `tr`, `th`, and `td`. Every generated link has `rel="noreferrer"`. `javascript:`, `data:`, and `vbscript:` URLs are dropped. An image is emitted only when the address is a safe `data/` path whose suffix is `gif`, `png`, `svg`, `jpg`, `jpeg`, or `webp`.

Diff lines, on both the red side and the green side, are text nodes.

Paths used in URLs, download names, or DOM ids are rejected when they contain `..`, a leading slash, a null byte, or a control character. Asset URLs from the index are used only when they are relative paths under `data/` with no traversal segment. The client does not build a zip path from a file name; it uses the URL the scanner already wrote, after that check.

`index.html` sends a Content-Security-Policy that allows scripts, styles, and fetches only from this origin. Inline scripts and `eval` are not allowed.

The scanner removes unexpected control characters from every string it writes, and it refuses to write JSON that still contains a raw control character. Zip prefixes drop `.`, `..`, and empty segments.

### Layout

```
index.html                 shell, CSP meta tag, no inline script
js/boot.js                 saved theme, font size, and timezone before first paint
js/*.js                    UI modules (ES modules, JSDoc types)
style/app.css              HUD theme (CSS custom properties)
scripts/scan-repos.py      read-only indexer (Python standard library)
scripts/serve.py           serves the UI and maps /data/ onto ~/gityard/.assets
scripts/publish-repo.sh    create ~/gityard/<name>.git and push HEAD to main
gityard.config.json        repos path, output path, size caps
~/gityard/.assets/         generated JSON, raw blobs, image blobs, commit files, and zips
memory-bank.md             checklist of behavior that has been exercised
```

See `memory-bank.md` for behavior that has been exercised.
