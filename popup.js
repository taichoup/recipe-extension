const VAULT = "Manu's vault";
const CUISINE_DIR = 'Cuisine';
const FALLBACK_SUBFOLDERS = ['Cocktails', 'Desserts', 'Plats', 'Recettes de la Nonna', 'Sauces', 'Techniques'];
const URI_LIMIT = 50_000;

// ── Page injection ────────────────────────────────────────────────────────────

function extractRecipeFromPage() {
  const fallbackImage =
    document.querySelector('meta[property="og:image"]')?.content ||
    document.querySelector('meta[name="twitter:image"]')?.content ||
    '';

  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    try {
      const data = JSON.parse(script.textContent);
      const items = data['@graph']
        ? data['@graph']
        : Array.isArray(data) ? data : [data];
      for (const item of items) {
        const t = item['@type'];
        if (t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'))) {
          if (!item.image && fallbackImage) item.image = fallbackImage;
          return item;
        }
      }
    } catch {}
  }
  return null;
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function stripHtml(s) {
  return decodeHtmlEntities(s || '').replace(/<[^>]+>/g, '').trim();
}

function decodeHtmlEntities(s) {
  const textarea = document.createElement('textarea');
  let decoded = s;
  for (let i = 0; i < 3; i += 1) {
    textarea.innerHTML = decoded;
    const next = textarea.value;
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

function safeFilename(s) {
  return s.replace(/[<>:"/\\|?*\n\r\t]/g, '').trim() || 'Recette';
}

function firstImageUrl(image) {
  if (!image) return '';
  if (typeof image === 'string') return image;
  if (Array.isArray(image)) return firstImageUrl(image[0]);
  return image.url || image.contentUrl || '';
}

function extractAuthor(author) {
  if (!author) return null;
  if (typeof author === 'string') return author.trim() || null;
  if (Array.isArray(author)) {
    const names = author.map(extractAuthor).filter(Boolean);
    return names.length ? names.join(', ') : null;
  }
  return (author.name || '').trim() || null;
}

function scalarField(field) {
  if (!field) return null;
  const val = Array.isArray(field) ? field[0] : field;
  return stripHtml(String(val ?? '')).trim() || null;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setStatus(msg, type = '') {
  const el = document.getElementById('status');
  el.textContent = msg;
  el.className = type;
}

// ── Native host ───────────────────────────────────────────────────────────────

async function sendNativeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(
      'com.manu.bringimport',
      message,
      (resp) => {
        if (chrome.runtime.lastError) {
          reject(new Error(`Native host: ${chrome.runtime.lastError.message}`));
          return;
        }
        if (!resp) { reject(new Error('Native host: empty response')); return; }
        if (resp.error) { reject(new Error(`Native host: ${resp.error}`)); return; }
        resolve(resp);
      }
    );
  });
}

async function listObsidianFoldersWithNativeHost() {
  const resp = await sendNativeMessage({
    action: 'listObsidianFolders',
    vaultName: VAULT,
    baseDir: CUISINE_DIR,
  });
  return resp.folders;
}

async function getBringDeeplinkWithNativeHost(url) {
  const resp = await sendNativeMessage({ action: 'bringDeeplink', url });
  return resp.deeplink;
}

async function getBringDeeplinkWithFetch(url) {
  const resp = await fetch('https://api.getbring.com/rest/bringrecipes/deeplink', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, source: 'web' }),
  });
  const text = await resp.text();
  if (!resp.ok) throw new Error(`Direct fetch: HTTP ${resp.status} ${text.slice(0, 160)}`);
  const data = JSON.parse(text);
  if (!data.deeplink) throw new Error('Direct fetch: response did not contain deeplink');
  return data.deeplink;
}

// ── UI rendering ──────────────────────────────────────────────────────────────

const META_FIELD_DEFS = [
  { key: 'name',           get: r => stripHtml(r.name || '') || null },
  { key: 'author',         get: r => extractAuthor(r.author) },
  { key: 'description',    get: r => scalarField(r.description) },
  { key: 'datePublished',  get: r => scalarField(r.datePublished) },
  { key: 'created',        get: _r => new Date().toISOString().slice(0, 10) },
  { key: 'recipeYield',    get: r => scalarField(r.recipeYield) },
  { key: 'prepTime',       get: r => scalarField(r.prepTime) },
  { key: 'cookTime',       get: r => scalarField(r.cookTime) },
  { key: 'totalTime',      get: r => scalarField(r.totalTime) },
  { key: 'recipeCategory', get: r => scalarField(r.recipeCategory) },
  { key: 'recipeCuisine',  get: r => scalarField(r.recipeCuisine) },
  { key: 'keywords',       get: r => scalarField(r.keywords) },
  { key: 'recipeIngredient', get: r => {
    const items = (r.recipeIngredient || []).map(stripHtml).filter(Boolean);
    return items.length ? `[${items.length} items]` : null;
  }},
];

function renderMetaFields(recipe) {
  const container = document.getElementById('meta-fields');
  container.innerHTML = '';

  for (const def of META_FIELD_DEFS) {
    const value = def.get(recipe);
    if (!value) continue;

    const row = document.createElement('div');
    row.className = 'meta-field';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = `field-${def.key}`;
    cb.name = def.key;
    cb.checked = true;

    const label = document.createElement('label');
    label.htmlFor = `field-${def.key}`;

    const displayVal = value.length > 60 ? value.slice(0, 60) + '…' : value;
    label.innerHTML =
      `<span class="meta-key">${def.key}</span>` +
      `: <span class="meta-val">${escapeHtml(displayVal)}</span>`;

    row.appendChild(cb);
    row.appendChild(label);
    container.appendChild(row);
  }
}

function renderIngredientRows(ingredients, normResult) {
  const container = document.getElementById('ing-fields');
  const label = document.getElementById('ing-label');
  container.innerHTML = '';

  // normResult: { found: {str: canonical}, notFound: [str], skipped: [str] }
  const found   = normResult?.found    || {};
  const notFound = new Set(normResult?.notFound || ingredients.map(i => i)); // fallback: all unknown
  // skipped entries are intentionally not rendered

  const visibleIngredients = ingredients.filter(i => !normResult?.skipped?.includes(i));
  if (!visibleIngredients.length) return;

  label.style.display = 'block';

  for (const original of visibleIngredients) {
    const canonical = found[original]; // string, array, or undefined

    const row = document.createElement('div');
    row.className = 'ing-row';

    const origEl = document.createElement('div');
    origEl.className = 'ing-original';
    origEl.title = original;
    origEl.textContent = original;

    const arrowEl = document.createElement('div');
    arrowEl.className = 'ing-arrow';
    arrowEl.textContent = '→';

    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.original = original;

    if (canonical !== undefined) {
      input.value = Array.isArray(canonical) ? canonical.join(', ') : canonical;
      input.className = 'ing-input known';
    } else {
      input.placeholder = 'Nom canonique…';
      input.className = 'ing-input unknown';
    }

    // When the user fills in an unknown, update its style
    input.addEventListener('input', () => {
      if (input.value.trim()) {
        input.classList.replace('unknown', 'known');
      } else if (!found[original]) {
        input.classList.replace('known', 'unknown');
      }
    });

    row.appendChild(origEl);
    row.appendChild(arrowEl);
    row.appendChild(input);
    container.appendChild(row);
  }
}

function getSelectedFields() {
  const selected = new Set();
  document.querySelectorAll('#meta-fields input[type="checkbox"]:checked').forEach(cb => {
    selected.add(cb.name);
  });
  return selected;
}

function getIngredientData() {
  const canonicalNames = new Set();
  const newMappings    = {};

  document.querySelectorAll('.ing-input').forEach(input => {
    const original = input.dataset.original;
    const val = input.value.trim();
    if (!val) return;

    const names = val.split(',').map(s => s.trim()).filter(Boolean);
    names.forEach(n => canonicalNames.add(n));
    newMappings[original] = names.length === 1 ? names[0] : names;
  });

  return { canonicalNames: [...canonicalNames].sort(), newMappings };
}

// ── Note builder ──────────────────────────────────────────────────────────────

function buildNote(recipe, url, selectedFields, canonicalNames) {
  const name     = stripHtml(recipe.name || 'Recette sans nom');
  const imageUrl = firstImageUrl(recipe.image);
  const ingredients = (recipe.recipeIngredient || []).map(stripHtml).filter(Boolean);

  const instructions = [];
  for (const step of recipe.recipeInstructions || []) {
    if (typeof step === 'string') {
      instructions.push(stripHtml(step));
    } else if (step['@type'] === 'HowToSection') {
      for (const sub of step.itemListElement || []) {
        const t = typeof sub === 'string' ? sub : (sub.text || sub.name || '');
        if (t) instructions.push(stripHtml(t));
      }
    } else {
      const t = step.text || step.name || '';
      if (t) instructions.push(stripHtml(t));
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const q = s => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const has = key => selectedFields.has(key);

  const author        = extractAuthor(recipe.author);
  const description   = scalarField(recipe.description);
  const datePublished = scalarField(recipe.datePublished);
  const recipeYield   = scalarField(recipe.recipeYield);
  const prepTime      = scalarField(recipe.prepTime);
  const cookTime      = scalarField(recipe.cookTime);
  const totalTime     = scalarField(recipe.totalTime);
  const category      = scalarField(recipe.recipeCategory);
  const cuisine       = scalarField(recipe.recipeCuisine);
  const keywords      = scalarField(recipe.keywords);

  const yamlList = (items) =>
    items.map(i => `  - ${q(i)}`).join('\n');

  const fmLines = [
    '---',
    `source: ${url}`,
    (has('name') && recipe.name)            ? `name: ${q(name)}`             : null,
    (has('author')        && author)        ? `author: ${author}`            : null,
    (has('description')   && description)   ? `description: ${q(description)}` : null,
    (has('datePublished') && datePublished) ? `datePublished: ${datePublished}` : null,
    has('created')                          ? `created: ${today}`            : null,
    (has('recipeYield')   && recipeYield)   ? `recipeYield: ${q(recipeYield)}` : null,
    (has('prepTime')      && prepTime)      ? `prepTime: ${prepTime}`        : null,
    (has('cookTime')      && cookTime)      ? `cookTime: ${cookTime}`        : null,
    (has('totalTime')     && totalTime)     ? `totalTime: ${totalTime}`      : null,
    (has('recipeCategory') && category)     ? `recipeCategory: ${category}`  : null,
    (has('recipeCuisine')  && cuisine)      ? `recipeCuisine: ${cuisine}`    : null,
    (has('keywords')      && keywords)      ? `keywords: ${q(keywords)}`     : null,
    (has('recipeIngredient') && ingredients.length)
      ? `recipeIngredient:\n${yamlList(ingredients)}`
      : null,
    canonicalNames.length
      ? `ingredients:\n${canonicalNames.map(n => `  - ${n}`).join('\n')}`
      : null,
    '---',
  ].filter(line => line !== null);

  const lines = [
    ...fmLines,
    '',
    ...(imageUrl ? [`![${name}](${imageUrl})`, ''] : []),
    '### Ingrédients',
    '',
    ...ingredients.map(i => `- ${i}`),
    '',
    '### Préparation',
    '',
    ...instructions.map((s, i) => `${i + 1}. ${s}`),
    '',
  ];

  return { name, content: lines.join('\n') };
}

// ── init ──────────────────────────────────────────────────────────────────────

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  const [{ result: recipe }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: extractRecipeFromPage,
  });

  document.getElementById('loading').style.display = 'none';

  if (!recipe) {
    document.getElementById('no-recipe').style.display = 'block';
    return;
  }

  const ingredients = (recipe.recipeIngredient || []).map(stripHtml).filter(Boolean);

  // Parallel: fetch subfolder list + normalize ingredients via native host
  const [foldersResult, normResult] = await Promise.allSettled([
    listObsidianFoldersWithNativeHost(),
    ingredients.length
      ? sendNativeMessage({ action: 'normalizeIngredients', ingredients })
      : Promise.resolve(null),
  ]);

  // Populate subfolder select
  const select = document.getElementById('subfolder');
  const folders = (foldersResult.status === 'fulfilled' && Array.isArray(foldersResult.value))
    ? foldersResult.value
    : FALLBACK_SUBFOLDERS;
  for (const folder of folders) {
    const opt = document.createElement('option');
    opt.value = folder;
    opt.textContent = folder;
    select.appendChild(opt);
  }

  // Show recipe name
  const name = stripHtml(recipe.name || 'Recette sans nom');
  document.getElementById('recipe-name').textContent = name;
  document.getElementById('recipe-name').title = name;

  // Render metadata fields (checkboxes)
  renderMetaFields(recipe);

  // Render ingredient normalization rows
  const normData = normResult.status === 'fulfilled' ? normResult.value : null;
  renderIngredientRows(ingredients, normData);

  document.getElementById('main').style.display = 'flex';

  // ── Obsidian ───────────────────────────────────────────────────────────────

  document.getElementById('btn-obsidian').addEventListener('click', async () => {
    const selectedFields = getSelectedFields();
    const { canonicalNames, newMappings } = getIngredientData();

    // Persist any new/changed mappings (fire-and-forget)
    if (Object.keys(newMappings).length) {
      sendNativeMessage({ action: 'saveIngredientMappings', mappings: newMappings })
        .catch(err => console.warn('saveIngredientMappings:', err));
    }

    const { name: noteName, content } = buildNote(recipe, tab.url, selectedFields, canonicalNames);

    const subfolder = select.value;
    const filePath = `${CUISINE_DIR}/${subfolder}/${safeFilename(noteName)}`;
    const uri = `obsidian://new?vault=${encodeURIComponent(VAULT)}&file=${encodeURIComponent(filePath)}&content=${encodeURIComponent(content)}`;

    if (uri.length > URI_LIMIT) {
      setStatus(
        `Recette trop longue pour l'URI Obsidian (${uri.length.toLocaleString()} car., limite : ${URI_LIMIT.toLocaleString()}).`,
        'error'
      );
      return;
    }

    chrome.tabs.create({ url: uri });
    setStatus('Note créée dans Obsidian.', 'success');
  });

  // ── Bring! ─────────────────────────────────────────────────────────────────

  document.getElementById('btn-bring').addEventListener('click', async () => {
    const btn = document.getElementById('btn-bring');
    btn.disabled = true;
    setStatus('Récupération du lien Bring!…');

    try {
      let deeplink;
      try {
        deeplink = await getBringDeeplinkWithNativeHost(tab.url);
      } catch (nativeErr) {
        console.warn(nativeErr);
        setStatus('Native host indisponible, essai direct…');
        try {
          deeplink = await getBringDeeplinkWithFetch(tab.url);
        } catch (fetchErr) {
          throw new Error(`${nativeErr.message}; ${fetchErr.message}`);
        }
      }

      await new Promise((resolve, reject) => {
        chrome.tabs.create({ url: deeplink }, (tab) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(tab);
          }
        });
      });
      setStatus('Ingrédients ajoutés à Bring!', 'success');
    } catch (err) {
      setStatus(`Erreur Bring! : ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });
})();
