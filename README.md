# Code Block Language Normalizer

A [SiYuan](https://github.com/siyuan-note/siyuan) plugin that normalizes the languages of code blocks in one action — whether the target is a whole notebook, a document (optionally including its sub-documents) or a multi-selection of documents and notebooks in the document tree. Three modes are available:

- **Fixed language** — set every code block to one chosen language.
- **Auto-detect** — read each code block and write back the language that best matches its content.
- **Language map** — rewrite by a customizable “source = target” rule table that is saved automatically.

[中文说明](README.zh-CN.md) · [Requirements & design document (requirement.md)](requirement.md)

## Usage

All screenshots below come from the real UI: the sample document “嵌入式工程技巧” (Embedded Engineering Tips) with its two sub-documents in a test workspace — 3 documents, 11 code blocks.

### 1. Open the plugin

Pick any of the three entry points; they all open the same dialog:

- **Document tree context menu** (for a notebook, a document or a multi-selection): right-click the target → **Plugin → Normalize code block languages…**

  ![Plugin entry in the document tree context menu](docs/images/en-entry-doctree.png)

- **Top bar button**: click the code-block icon on the right side of the top bar (tooltip “Normalize Code Block Languages”) to process the current document.

  ![Top bar button](docs/images/en-entry-topbar.png)

- **Command palette / hotkey**: the command “Normalize Code Block Languages”, or the default hotkey `⌥⌘L` (rebindable in Settings → Keymap). It also processes the current document.

### 2. Fixed language mode

1. Check the **Scope** at the top of the dialog (the selected notebooks/documents plus document and code-block counts). When documents are selected, the **Include sub-documents** switch decides whether their sub-documents are processed as well.
2. The **Code blocks to process** section shows the total and the language distribution; click a language chip to set it as the target language right away.
3. Keep **Fixed language** selected under **Target language**, then search or click a language (common languages first, the full list below; you can also type a valid custom language name).
4. Click **Apply**. Blocks that already use the target language are skipped.

  ![Fixed language mode: python selected](docs/images/en-fixed-language.png)

When the run is finished, the result page shows **Updated / Already in target language / Failed** with the elapsed time. If anything failed, the failing blocks and reasons are listed and **Retry** re-processes only those blocks.

  ![Fixed language mode: finished](docs/images/en-fixed-result.png)

The run above set all 11 code blocks in the 3 documents to `python`: 10 were updated and 1 was already `python` and got skipped.

### 3. Auto-detect mode

When you do not want to force one language but give every code block the language that best matches its content:

1. Switch to **Auto-detect** under **Target language** (segmented switch).
2. Read the four notes in the panel, then click **Detect & apply**.

  ![Auto-detect mode: ready panel](docs/images/en-auto-detect.png)

3. The result page shows **Updated / Already matched / Undetermined / Failed**, how many blocks were left unchanged, and the **languages applied**.

  ![Auto-detect mode: finished](docs/images/en-auto-result.png)

For the same set of code blocks auto-detect updated 6 (`plaintext` 3, `armasm` 1, `bash` 1, `json` 1), skipped 4 that already matched, and left 1 (`x = 1`) undetermined and unchanged. Blocks already using a render language such as `mermaid` are kept as they are.

### 4. Language map mode

When notes still carry legacy or non-standard language names and you want to rewrite them class by class with a fixed rule table (for example `asm → armasm`, `c → cpp`, `mermaid → plaintext`):

1. Switch to **Language map** under **Target language** (the third item of the segmented switch).
2. Write one rule per line in the text box as `source = target`. The source is matched case-insensitively, the target is written as typed; both must be valid language names.
3. Validation is live: a wrong format, an invalid language name, a rule that maps a language onto itself or a duplicate source names the **exact line** and disables the primary button.
4. The panel previews the hits: how many code blocks each rule matches (rules with 0 hits are greyed out) and “n code blocks match the map (m rules)” in total; with no rules or no matching block in scope the primary button is disabled with the reason.
5. Rules are stored in the plugin data (saved 1.5 s after a valid change, and also on blur, switching mode, starting a run and closing the dialog), reloaded on the next dialog or restart, and shown as “Saved” / “Unsaved changes”.
6. Click **Apply map**: matching blocks are rewritten to their target language, all other blocks stay untouched and are counted as **Not in map** (a matching block that already uses the target is counted there too). The result page shows **Updated / Not in map / Failed** and the languages applied.

  ![Language map mode: rules and hit preview](docs/images/en-map-ready.png)

  The four rules above match 4 code blocks (`go → golang` has no hit and is greyed out) and are already saved; after clicking **Apply map**:

  ![Language map mode: finished](docs/images/en-map-result.png)

  This run updated 4 code blocks (`cpp` 2, `armasm` 1, `plaintext` 1) and left the other 7 untouched as not in map.

### 5. Notes

- Language map mode looks up the block's current language in the map (case-insensitive): matching blocks are rewritten (render languages and plain code blocks convert both ways), all others stay as they are; a block whose DOM cannot be parsed is reported as failed and never written.
- If saving the map fails, the panel says “Could not save the map; changes apply to this dialog only”, and the run still uses the draft rules.
- Auto-detect relies on the host highlight.js component (available on desktop and browser-desktop); without it the **Auto-detect** switch is disabled with an explanation.
- Read-only workspaces are detected and writes are blocked; a closed notebook is reported and must be opened first.
- The dialog does not close while a run is in progress; wait for it to finish.
- All changes go through SiYuan kernel APIs; bookmarks, names, custom attributes and other block attributes are preserved.
- When the result page lists failures, **Retry** re-processes only the failed or unprocessed code blocks.

## Features

- **Three ways to start**
  - Document tree → right-click a notebook, a document or a multi-selection → **Plugins → Normalize code block languages…**
  - Top bar button (current document)
  - Command **Normalize Code Block Languages** / default hotkey `⌥⌘L` (current document)
- **Scope control** — when documents are selected you can include or exclude sub-documents; the counts and language statistics refresh accordingly.
- **Fixed language mode** — pick one target language for every code block in scope.
- **Auto-detect mode** — a segmented switch in the dialog lets each code block get its own language instead of one forced choice:
  - unmistakable formats are settled by rules first: JSON, Mermaid, diff, XML/HTML, LaTeX, ARM / x86 assembly, CMake, Dockerfile, Makefile, shell, TOML, YAML;
  - the remaining blocks are scored with the host's highlight.js relevance (`window.hljs`) over a guarded candidate set (a language only competes when its own syntax is present), with C++-only constructs separating C++ from C and type-level evidence separating TypeScript from JavaScript;
  - a confident match is written back unless the block already uses that language; a block that cannot be judged is left untouched and counted as **Undetermined**;
  - tool output, compiler / linker diagnostics, objdump dumps and natural-language notes become `plaintext`; empty blocks are left as they are;
  - blocks already rendered as `mermaid`, `echarts`, … (or saved with a render language) are kept as they are;
  - the result page shows updated / already matched / undetermined / failed, plus the distribution of the languages that were applied;
  - auto-detection needs the host highlight.js component; it is available on the desktop and browser-desktop front ends, and the mode switch is disabled with an explanation when the component is missing.
- **Language map mode** — rewrite by a customizable mapping table, source language by source language:
  - one rule per line as `source = target`, e.g. `js = javascript`, `shell = bash`; the source is case-insensitive (`JS` and `js` are the same source), the target is written as typed;
  - live validation with line numbers: wrong format, invalid source / target language name, self-mapping, duplicate source; the primary button stays disabled while a draft is invalid;
  - hit preview: per-rule hit counts (0 hits greyed out) and the total; the primary button is disabled with a hint when there are no rules or no block in scope matches;
  - rules are persisted via `loadData` / `saveData` in the plugin data and reloaded next time the dialog opens or SiYuan restarts; debounced auto-save, plus saving when switching mode, starting a run or closing the dialog; a failed save is reported;
  - matching blocks are rewritten to their target language (render languages and plain code blocks convert both ways); blocks not in the map and blocks already using the target are counted as **Not in map**; the result page shows **Updated / Not in map / Failed** and the languages applied.
- **Clear overview before writing** — how many code blocks are in the target and how their languages are distributed (click a language chip to pick it as the target; chips are read-only in auto mode).
- **Fast, forgiving language picker** — common languages first, the full highlight.js list underneath, type to filter, and any valid custom language name (`^[A-Za-z0-9][A-Za-z0-9_+#.-]{0,31}$`).
- **Safe batch writing** — every block is read with `/api/block/getBlockDOMs`, its language is changed in the returned DOM, and the result is written with `/api/block/batchUpdateBlock`. Blocks that already use the target language are skipped. A failing block is isolated by bisecting its batch instead of failing the whole run.
- **Results you can act on** — updated / skipped / failed counters, elapsed time, and the list of failed blocks with reasons; failed or unprocessed blocks can be retried with one click.
- **Respectful of your data** — only code blocks (`type = 'c'`) returned by SQL are ever sent to the update API; block attributes (bookmarks, names, custom attributes, styles, line numbers …) are preserved; the write goes through kernel APIs only, never through direct file access.
- **Light and dark themes** — all colors come from SiYuan theme variables; icons are hand-drawn line SVGs registered through `addIcons`, no emoji.
- **Read-only workspaces** — detected and blocked with a clear notice.

## How it works

```
right-click target ──► /api/query/sql           (documents + code blocks in scope)
                       /api/notebook/lsNotebooks (closed / encrypted notebooks)
                   ──► /api/block/getBlockDOMs   (current DOM of each code block)
                       fixed: change the language in the DOM (core.js)
                       auto:  detect language from the block text (detect.js, window.hljs)
                       map:   look the language up in the mapping table (core.js)
                   ──► /api/block/batchUpdateBlock (kernel re-renders + saves + broadcasts)
```

In auto mode the same pipeline runs once per block with its own target language: a block whose detected language equals its current language is skipped, a block that cannot be judged stays untouched and is reported as undetermined, and the whole batch still falls back to bisection when the kernel rejects one block.

Language map mode runs the same pipeline: `applyLanguage` receives `hooks.mode = "mapped"` and a mapping function; a block with no rule stays untouched (counted as not in map), a matching block is written with its target language. The map itself is read and written only through the plugin's `loadData` / `saveData("langMapping")`, never by touching files directly.

Languages Lute renders on the front end (`mermaid`, `echarts`, `abc`, `graphviz`, `flowchart`, `plantuml`, `infographic`) are written as render-node DOM (`data-subtype` / `data-content`); all other languages become regular highlighted code blocks. Switching between the two directions keeps the code and every block attribute.

## Install (local package)

1. Build the package: `npm run pack` (regenerates `index.js` and `package.zip`).
2. In SiYuan: **Settings → Marketplace → Downloaded → Install from local package** (or *Settings → About → Plugin*), choose `package.zip`, then enable **Code Block Language Normalizer** in the plugin list.
   The marketplace *trust* option must be enabled (Settings → Marketplace) for plugins to run; installs are never enabled automatically.

Minimum app version: **3.5.3**. Declared front ends: `desktop` and `browser-desktop`.

## Development

The full background, requirements, technical specifications, history and open items are in [requirement.md](requirement.md).

```bash
node scripts/build.mjs      # bundles src/* into the root index.js (no dependencies)
node --test tests/*.test.mjs  # unit tests (core, detect, engine, targets, dialog HTML)
node scripts/build-zip.mjs  # writes package.zip from the release files
```

Source layout:

| Path | Purpose |
| --- | --- |
| `src/core.js` | Pure helpers: code block DOM parse/rebuild, language validation, SQL builders; mapping rule validation and lookup (`normalizeMapping`, `checkMappingDraft`, `mapLanguage`, `mappingSummary`, …) |
| `src/detect.js` | Auto-detect: rule layer + guarded highlight.js scoring; per-block target for a DOM |
| `src/engine.js` | Kernel API orchestration: query, DOM read, batch update with bisection (fixed, auto and mapped modes) |
| `src/targets.js` | Target resolution from `open-menu-doctree` (3.5/3.8/3.9 payloads) and active editor, language list/filter |
| `src/dialog-html.js` | Dialog markup templates (pure) |
| `src/dialog.js` | Dialog controller: loading / ready / running / done states; map draft validation, hit preview and saving |
| `src/icons.js` | SVG sprite registered with `addIcons` |
| `src/plugin.js` | `Plugin` subclass: entry points, lifecycle, i18n, map persistence (`loadData` / `saveData("langMapping")`) |
| `index.css` | Styles (all classes prefixed `cbn-`) |
| `i18n/*.json` | UI strings (`zh-CN`, `en`) |
| `requirement.md` | Requirements & design document (specs, history, open items) |

## Release

1. Bump `version` in `plugin.json` and `package.json`, run `npm run pack`.
2. Commit and push, create a GitHub release with tag = version and upload `package.zip`.
3. First listing only: open a pull request against [siyuan-note/bazaar](https://github.com/siyuan-note/bazaar) adding `gagmeng/siyuan-codeblock-lang-normalizer` to `plugins.txt` in alphabetical order.

## License

MIT — see [LICENSE](LICENSE).
