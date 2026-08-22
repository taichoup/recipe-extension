# Recipe Importer

A browser extension for turning recipe pages into Obsidian notes and sending recipe ingredients to Bring!. Works in Chrome, Brave, and Firefox.

## What It Does

When you open the extension popup on a recipe page, it:

1. Looks for a `schema.org/Recipe` JSON-LD block in the current page.
2. Extracts name, author, description, dates, times, yield, category, cuisine, keywords, ingredients, and instructions.
3. Asks the native host for the current subfolders under `Cuisine` in the Obsidian vault, and to normalize ingredient strings against the shared mapping file.
4. Shows a checkbox list of all available metadata fields (pre-checked) and an ingredient normalization table.
5. Offers two actions:
   - **Obsidian**: creates a new note through an `obsidian://new` URL.
   - **Bring!**: asks Bring! to generate a recipe deeplink, then opens it so Bring! can import addable ingredients.

## Obsidian Note Format

The generated note includes:

**YAML frontmatter** with all selected fields:

```yaml
---
source: https://...
name: "Recipe Name"
author: Chef Name
description: "..."
datePublished: 2024-01-01
created: 2026-07-19
recipeYield: "4 personnes"
prepTime: PT20M
cookTime: PT40M
totalTime: PT60M
recipeCategory: Plat principal
recipeCuisine: Italienne
keywords: "végétarien, facile"
recipeIngredient:
  - "500 g de pâtes"
  - "2 gousses d'ail"
ingredients:
  - ail
  - pâtes
---
```

`recipeIngredient` contains the full original strings from the page (schema.org). `ingredients` contains canonical normalized names, suitable for Obsidian Bases queries like `ingredients CONTAINS "poulet"`.

**Body** with the recipe image (when available), a `### Ingrédients` bullet list, and a `### Préparation` numbered list.

## Ingredient Normalization

The popup shows each raw ingredient string alongside an editable field for its canonical name:

- **Green** (pre-filled): the string is already in `tools/ingredient_mapping.json`.
- **Yellow** (empty): the string is new — fill it in before importing. Comma-separate compound entries (`sel, poivre`).
- Strings mapped to `null` in the mapping are non-ingredients (instructions, notes) and are hidden.

When you click **Obsidian**, any newly entered canonical names are saved back to `ingredient_mapping.json` via the native host, so future imports benefit automatically.

## Why There Is A Native Host

The Bring! recipe deeplink endpoint rejects direct browser-extension requests with HTTP `403`, because the browser sends extension-origin request headers. To avoid that CORS/origin issue, the extension uses native messaging:

```text
extension popup -> native host -> Bring! API -> deeplink -> extension popup
```

The native host (`bring_native_host.py`) handles four actions:

| Action | Description |
|---|---|
| `bringDeeplink` | POST to Bring! API, return the deeplink |
| `listObsidianFolders` | List subfolders under `Cuisine` in the vault |
| `normalizeIngredients` | Look up ingredient strings in `ingredient_mapping.json` |
| `saveIngredientMappings` | Merge new entries into `ingredient_mapping.json` |

The shell wrapper `bring_native_host.sh` launches the Python script and writes diagnostics to `/tmp/com.manu.bringimport.stderr.log`.

## Backfill Script

`tools/backfill_ingredients.py` retroactively enriches existing recipe notes with the same frontmatter fields the extension now emits. Run it on any recipe folder inside the vault.

```sh
cd tools
python3 -m venv .venv && .venv/bin/pip install python-frontmatter requests
```

**Workflow:**

```sh
# 1. Extract ingredient strings and fetch metadata (JSON-LD re-fetch where possible)
.venv/bin/python backfill_ingredients.py --dir "/path/to/vault/Cuisine/Plats" --extract

# 2. Normalize all new strings in ingredient_mapping.json, then:

# 3. Preview what would change
.venv/bin/python backfill_ingredients.py --dir "..." --dry-run

# 4. Apply (creates a timestamped backup of the folder first)
.venv/bin/python backfill_ingredients.py --dir "..." --apply

# 5. For files that had no ingredients found, retry with enhanced parsing
.venv/bin/python backfill_ingredients.py --dir "..." --retry-missing
```

`ingredient_mapping.json` is shared across all folder runs. It maps raw ingredient strings to canonical names (or `null` for non-ingredients). It lives in `tools/` and is read by both the script and the native host.

## Files

- `manifest.json`: Chrome/Brave extension manifest (MV3).
- `manifest.firefox.json`: Firefox extension manifest (MV3, includes gecko extension ID).
- `popup.html`: popup UI.
- `popup.js`: recipe extraction, metadata checkboxes, ingredient normalization UI, Obsidian note generation, Bring! integration.
- `bring_native_host.py`: native messaging host — Bring! API proxy, vault folder listing, ingredient normalization, mapping persistence.
- `bring_native_host.sh`: executable wrapper used by the browser.
- `com.manu.bringimport.json`: native host manifest template for Chrome/Brave.
- `com.manu.bringimport.firefox.json`: native host manifest template for Firefox.
- `install_native_host.sh`: installs the native host for Chrome/Brave or Firefox.
- `build.sh`: assembles a `dist/firefox/` folder ready to load in Firefox.
- `tools/backfill_ingredients.py`: batch frontmatter enrichment script for existing notes.
- `tools/ingredient_mapping.json`: shared normalization dictionary `{raw string: canonical name | null}`.
- `icon-chefs-kiss.png`: source icon.
- `icons/`: resized extension icons.

## Initial Setup On A New Mac

### 1. Clone Or Copy This Folder

Put the folder somewhere stable. The unpacked extension ID for Chrome/Brave is tied to the extension path, so moving the folder can change the extension ID.

### 2. Load The Extension

**Chrome or Brave:**

1. Open `chrome://extensions` (or `brave://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this repo folder (where `manifest.json` lives).
5. Copy the generated extension ID.

Other Chromium browsers use the same general flow at their respective extensions pages (`edge://extensions`, `vivaldi://extensions`, etc.).

**Firefox:**

1. Run `./build.sh` from the repo folder — this produces `dist/firefox/`.
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on**.
3. Select `dist/firefox/manifest.json`.

The Firefox extension ID is fixed as `recipe-importer@manu` (declared in `manifest.firefox.json`), so no ID lookup is needed.

### 3. Install The Native Host

**Chrome / Brave** (replace `YOUR_EXTENSION_ID` with the ID copied above):

```sh
./install_native_host.sh --chrome YOUR_EXTENSION_ID
```

This installs native host manifests for both Chrome and Brave:

```text
~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.manu.bringimport.json
~/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/com.manu.bringimport.json
```

**Firefox:**

```sh
./install_native_host.sh --firefox
```

This installs to:

```text
~/Library/Application Support/Mozilla/NativeMessagingHosts/com.manu.bringimport.json
```

The native host files themselves are copied to:

```text
~/Library/Application Support/com.manu.bringimport/
```

After installing, fully quit and reopen the browser. Reloading the extension is often not enough for native messaging manifest changes.

## Other Chromium Browsers

Native messaging host manifests are browser-specific. If you use another Chromium browser, copy the generated manifest into that browser's `NativeMessagingHosts` directory:

```text
~/Library/Application Support/Microsoft Edge/NativeMessagingHosts/
~/Library/Application Support/Vivaldi/NativeMessagingHosts/
~/Library/Application Support/Chromium/NativeMessagingHosts/
```

The manifest must contain the exact extension ID:

```json
"allowed_origins": [
  "chrome-extension://YOUR_EXTENSION_ID/"
]
```

If the browser shows a new extension ID after moving/reloading the folder, rerun:

```sh
./install_native_host.sh --chrome NEW_EXTENSION_ID
```

## Troubleshooting

If Bring! fails with `Native host has exited`, check whether the browser actually launched the wrapper:

```sh
tail -n 50 /tmp/com.manu.bringimport.stderr.log
```

Then check the Python host log:

```sh
tail -n 50 ~/Library/Logs/com.manu.bringimport.log
```

Useful signals:

- If neither log changes, the browser did not find or authorize the native host manifest.
- If only the `/tmp` wrapper log changes, Python failed before app logging.
- If the Python log changes and shows an error, the native host launched and the issue is inside the Bring! request.

Also verify:

- The extension has the `nativeMessaging` permission in its manifest.
- For Chrome/Brave: `allowed_origins` in the installed manifest exactly matches the current extension ID.
- For Firefox: the installed manifest contains `"allowed_extensions": ["recipe-importer@manu"]`.
- The native host manifest path points to an executable file.
- You fully quit and reopen the browser after changing native host manifests.

## Vault And Folder Settings

The current vault and recipe folder settings are at the top of `popup.js`:

```js
const VAULT = "Manu's vault";
const CUISINE_DIR = 'Cuisine';
```

The popup asks the native host for the current subfolders inside:

```text
<vault>/Cuisine/
```

If the native host cannot read the vault, the popup falls back to a small built-in list so the extension remains usable.

By default, the host looks for the vault in common macOS locations, including:

```text
~/Documents/Manu's vault
~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Manu's vault
~/Library/Mobile Documents/com~apple~CloudDocs/Manu's vault
~/Library/CloudStorage/Dropbox/Manu's vault
```

If the vault lives somewhere else, set `OBSIDIAN_VAULT_PATH` in `bring_native_host.sh` before reinstalling the native host. Example:

```sh
export OBSIDIAN_VAULT_PATH="$HOME/Somewhere/Manu's vault"
```

Then rerun the install command for your browser.
