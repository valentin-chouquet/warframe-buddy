// public/js/glyphs.mjs — onglet Acquisition → Glyphs & Honoria (2026-08-31, demandé « un onglet à
// côté de cosmetics avec les glyphs et les honoria, même principe des cards avec tags, toggle
// possédé, système de filtre »). Port LITTÉRAL du patron Cosmetics : même Filter Deck (`.mod`/
// `.pillrow`/`.deck-search`/`.deck-modules`/`.deck-row`/`.deck-foot`/`.active-set`/`.tagchip`/
// `.clear-all`) et mêmes classes de carte (`.cos-card`/`.cos-art`/`.cos-fb`/`.cos-body`/`.cos-name`/
// `.cos-tags`/`.cos-tag`/`.cos-desc` + `.card-footer`/`.card-own`/`.card-wiki`) — 2 catalogues
// DISTINCTS (glyph/honorific, tables séparées côté serveur) fusionnés en UNE liste ici pour
// partager la même grille/le même Filter Deck, comme Cosmetics fusionne déjà Warframe/Operator/
// Weapon/… sous un seul « Family ». `--gl-deck-h` séparée de `--cos-deck-h` (cf. style.css) : les
// 2 decks coexistent dans le DOM (un seul visible via `.ac-pane`), une variable CSS partagée
// casserait l'un des deux offsets.
import { $, $$, esc, debounce, api, IMG_BASE, wikiUrl, toast, wireNewBadges } from './core.mjs';

let glData = null;   // { glyphs:[...], honorifics:[...] } — réponse brute /api/glyphs
let glLoading = false;
let glWired = false;
let glMounted = false;

function glGet(key, def) { try { return localStorage.getItem('wf_gl_' + key) ?? def; } catch { return def; } }
function glSet(key, val) { try { localStorage.setItem('wf_gl_' + key, val); } catch { /* stockage indisponible */ } }

const filter = {
  family: glGet('family', ''),   // '' | 'glyph' | 'honorific'
  kind: glGet('kind', ''),       // category, scopée à la family choisie
  owned: glGet('owned', ''),
  q: glGet('q', ''),
};

// ---- Fusion des 2 catalogues en une liste unique, forme commune ----
function mergedList() {
  const glyphs = (glData && glData.glyphs) || [];
  const honorifics = (glData && glData.honorifics) || [];
  const out = [];
  for (const g of glyphs) {
    out.push({
      id: g.id, kind: 'glyph', name: g.name, category: g.category,
      image_name: g.image_name, position: null, description: null, owned: g.owned, is_new: g.is_new,
    });
  }
  for (const h of honorifics) {
    out.push({
      id: h.id, kind: 'honorific', name: h.name, category: h.category,
      image_name: null, position: h.position, description: h.requirement, owned: h.owned, is_new: h.is_new,
    });
  }
  return out;
}

export async function loadGlyphs() {
  if (glLoading) return;
  glLoading = true;
  const grid = $('#glGrid');
  const firstLoad = !glData;
  if (firstLoad) grid.innerHTML = '<p class="empty">Loading glyphs &amp; Honoria…</p>';
  try {
    glData = await api('/api/glyphs');
  } catch {
    if (firstLoad) grid.innerHTML = '<p class="empty">Could not load glyphs. Try again later.</p>';
    glLoading = false;
    return;
  }
  if (!glWired) { wireOnce(); glWired = true; }
  syncPillrow('#glFilterFamily', filter.family);
  syncPillrow('#glFilterOwned', filter.owned);
  renderKindModule();
  render();
  glLoading = false;
}

// ---- Filtrage EN PLACE (jamais un re-render — même piège/fix que Cosmetics : reconstruire la
// grille à chaque clic de filtre recrée les <img>, annule leur chargement en cours) ----
// `ownedStr` = '1'/'0' (dataset, boucle de filtrage EN PLACE) — `passesOwnBool` = variante booléenne
// utilisée au montage initial (`matchesFilter`, sur l'objet brut avant qu'il ait un dataset).
function passesOwnStr(ownedStr) {
  if (filter.owned === '1') return ownedStr === '1';
  if (filter.owned === '0') return ownedStr === '0';
  return true;
}
function applyGlFilter() {
  let shown = 0;
  for (const card of $$('#glGrid .cos-card')) {
    const d = card.dataset;
    let show = true;
    if (filter.family && d.family !== filter.family) show = false;
    if (filter.kind && d.kind !== filter.kind) show = false;
    if (!passesOwnStr(d.owned)) show = false;
    if (show && filter.q && !d.search.includes(filter.q)) show = false;
    card.hidden = !show;
    if (show) shown++;
  }
  $('#glEmpty').hidden = shown !== 0;
  const shownEl = $('#glNShown'); if (shownEl) shownEl.textContent = shown;
  $('#glDeckCount').textContent = shown === 1 ? '1 item' : `${shown} items`;
}

function renderStat() {
  const all = mergedList();
  const total = all.length;
  const owned = all.filter((c) => c.owned).length;
  const glyphTotal = all.filter((c) => c.kind === 'glyph').length;
  const honTotal = all.filter((c) => c.kind === 'honorific').length;
  const pct = total ? Math.round((owned / total) * 100) : 0;
  $('#glStat').innerHTML = `
    <div class="stat owned"><div class="n"><span id="glNOwned">${owned}</span><span class="n-of">/${total}</span></div><div class="l">Owned</div></div>
    <div class="stat"><div class="n" id="glNShown">0</div><div class="l">Shown</div></div>
    <div class="stat"><div class="n">${glyphTotal}</div><div class="l">Glyphs</div></div>
    <div class="stat"><div class="n">${honTotal}</div><div class="l">Honoria</div></div>
    <div class="stat"><div class="n" id="glNPct">${pct}%</div><div class="l">Collection</div></div>`;
}
function patchOwnedStat() {
  const all = mergedList();
  const total = all.length;
  const owned = all.filter((c) => c.owned).length;
  const pct = total ? Math.round((owned / total) * 100) : 0;
  const on = $('#glNOwned'); if (on) on.textContent = owned;
  const pn = $('#glNPct'); if (pn) pn.textContent = pct + '%';
}

function render() {
  renderStat();
  if (!glMounted) { glMounted = true; mountGrid(); return; }
  applyGlFilter();
  updateActive();
}

function familyLabel(kind) { return kind === 'glyph' ? 'Glyphs' : 'Honoria'; }

function cardHTML(d) {
  const searchHay = esc(`${d.name} ${d.category || ''} ${d.description || ''}`.toLowerCase());
  const img = d.image_name
    ? `<img src="${IMG_BASE}${esc(d.image_name)}" alt="" loading="lazy">`
    : `<span class="cos-fb gl-honor-title">${esc(d.name)}</span>`;
  const posTag = d.position ? `<span class="cos-tag cos-slot">${esc(d.position)}</span>` : '';
  const wiki = d.kind === 'honorific' ? wikiUrl('Honoria') : wikiUrl(d.name);
  return `<div class="cos-card${d.owned ? ' owned' : ''}" data-id="${d.id}" data-family="${d.kind}"
    data-kind="${esc(d.category || '')}" data-owned="${d.owned ? '1' : '0'}" data-search="${searchHay}"${matchesFilter(d) ? '' : ' hidden'}>
    ${d.is_new ? `<span class="badge-new" data-new-id="${d.id}" data-new-kind="${d.kind}">New</span>` : ''}
    <div class="cos-art">${img}</div>
    <div class="cos-body">
      <div class="cos-name">${esc(d.name)}</div>
      <div class="cos-tags">
        <span class="cos-tag cos-kind">${esc(familyLabel(d.kind))}</span>
        ${d.category ? `<span class="cos-tag">${esc(d.category)}</span>` : ''}
        ${posTag}
      </div>
      ${d.description ? `<p class="cos-desc">${esc(d.description)}</p>` : ''}
    </div>
    <div class="card-footer">
      <label class="switch energy card-own">
        <input type="checkbox" ${d.owned ? 'checked' : ''}><span></span><em class="card-own-lbl">${d.owned ? 'Owned' : 'Not owned'}</em>
      </label>
      <a class="card-wiki" href="${wiki}" target="_blank" rel="noopener">Wiki ↗</a>
    </div>
  </div>`;
}
// Filtre initial (au montage) — même logique qu'`applyGlFilter` mais sur l'OBJET brut plutôt que
// `dataset`, pour poser `hidden` dès l'insertion et éviter un flash "tout visible" si un filtre
// était déjà actif (persisté en localStorage) avant que la grille ne finisse de se peupler.
function matchesFilter(d) {
  if (filter.family && d.kind !== filter.family) return false;
  if (filter.kind && d.category !== filter.kind) return false;
  if (!passesOwnStr(d.owned ? '1' : '0')) return false;
  if (filter.q) {
    const hay = `${d.name} ${d.category || ''} ${d.description || ''}`.toLowerCase();
    if (!hay.includes(filter.q)) return false;
  }
  return true;
}

function mountGrid() {
  // Cartes "New" en tête (2026-09-12, demandé) : tri STABLE au montage — même patron que
  // mountCosGrid (Cosmetics), grille jamais reconstruite ensuite (filtrage EN PLACE via `hidden`).
  const all = mergedList().sort((a, b) => (b.is_new ? 1 : 0) - (a.is_new ? 1 : 0));
  const grid = $('#glGrid');
  grid.innerHTML = all.map(cardHTML).join('');
  applyGlFilter();
  updateActive();
  wireNewBadges(grid, {
    glyph: { url: '/api/glyphs/seen', key: 'ids' },
    honorific: { url: '/api/honorifics/seen', key: 'ids' },
  });
}
function paintCard(card, d) {
  card.classList.toggle('owned', d.owned);
  card.dataset.owned = d.owned ? '1' : '0';
  const input = $('.card-own input', card); if (input) input.checked = d.owned;
  const lbl = $('.card-own-lbl', card); if (lbl) lbl.textContent = d.owned ? 'Owned' : 'Not owned';
  const label = $('.card-own', card); if (label) label.title = d.owned ? 'Owned' : 'Not owned';
}

// ---- Type (Family → catégories réellement présentes DANS LA DONNÉE, pas une taxonomie statique
// dupliquée côté front — mêmes esprit que `renderAcqModule` de Cosmetics : n'affiche jamais une
// option qui viderait toujours la grille) ----
function renderKindModule() {
  const mod = $('#glModKind');
  const sel = $('#glKindSel');
  const all = mergedList();
  const cats = filter.family
    ? [...new Set(all.filter((d) => d.kind === filter.family).map((d) => d.category).filter(Boolean))].sort()
    : [];
  if (filter.kind && !cats.includes(filter.kind)) { filter.kind = ''; glSet('kind', ''); }
  mod.classList.toggle('is-empty', cats.length === 0);
  const opts = ['<option value="">All types</option>'];
  for (const c of cats) opts.push(`<option value="${esc(c)}">${esc(c)}</option>`);
  sel.innerHTML = opts.join('');
  sel.value = filter.kind;
  sel.csync?.();
}

// ---- Puces « Active » + Clear all (même patron que Cosmetics) ----
function segLabel(id) {
  const on = $(`${id} button.on`);
  return on && on.dataset.v ? on.textContent.trim() : null;
}
function selLabel(sel) {
  if (!sel || !sel.value) return null;
  const opt = sel.options[sel.selectedIndex];
  return opt ? opt.textContent.trim() : null;
}
function updateActive() {
  const set = $('#glActiveSet');
  const ph = $('#glActivePh');
  const clearBtn = $('#glClearAll');
  const parts = [];
  if (filter.q) parts.push(`Search: "${filter.q}"`);
  [segLabel('#glFilterFamily'), selLabel($('#glKindSel')), segLabel('#glFilterOwned')]
    .forEach((l) => { if (l) parts.push(l); });

  for (const chip of $$('.tagchip', set)) chip.remove();
  parts.forEach((label) => {
    const chip = document.createElement('span');
    chip.className = 'tagchip';
    chip.innerHTML = `${esc(label)} <button type="button" aria-label="Remove filter">×</button>`;
    chip.querySelector('button').addEventListener('click', () => removeGlFilter(label));
    set.insertBefore(chip, ph);
  });
  ph.hidden = parts.length > 0;
  ph.classList.toggle('is-in', parts.length === 0);
  clearBtn.hidden = parts.length === 0;
}
function removeGlFilter(label) {
  if (label.startsWith('Search: ')) {
    $('#glSearch').value = ''; filter.q = ''; glSet('q', '');
    applyGlFilter(); updateActive();
    return;
  }
  if (selLabel($('#glKindSel')) === label) {
    filter.kind = ''; glSet('kind', '');
    const sel = $('#glKindSel'); sel.value = ''; sel.csync?.();
    applyGlFilter(); updateActive();
    return;
  }
  for (const id of ['#glFilterFamily', '#glFilterOwned']) {
    const on = $(`${id} button.on`);
    if (on && on.textContent.trim() === label) {
      const allBtn = $$(`${id} button`).find((b) => b.dataset.v === '');
      if (allBtn) allBtn.click();
      return;
    }
  }
}
function syncPillrow(id, val) {
  for (const b of $$(`${id} button`)) b.classList.toggle('on', b.dataset.v === val);
}

// ---- Sticky choreography (même patron que `.cos-deck`, porté ici en local — une feuille
// n'importe jamais app.js) : `--gl-deck-h` mesurée par un ResizeObserver dédié, ombre `.is-stuck`
// via sentinelle+IntersectionObserver. ----
function wireGlStickyShadow(el) {
  if (!el) return;
  const sentinel = document.createElement('div');
  sentinel.style.position = 'relative';
  sentinel.style.height = '1px';
  el.parentNode.insertBefore(sentinel, el);
  const stickyTop = parseFloat(getComputedStyle(el).top) || 0;
  new IntersectionObserver(([entry]) => el.classList.toggle('is-stuck', !entry.isIntersecting),
    { rootMargin: `-${stickyTop + 1}px 0px 0px 0px`, threshold: 0 }).observe(sentinel);
}

function wireOnce() {
  const deckEl = $('#glDeck');
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--gl-deck-h', deckEl.offsetHeight + 'px');
  }).observe(deckEl);
  wireGlStickyShadow($('.gl-deck-after'));

  const search = $('#glSearch');
  search.value = filter.q;
  search.addEventListener('input', debounce(() => {
    filter.q = search.value.trim().toLowerCase();
    glSet('q', filter.q);
    applyGlFilter(); updateActive();
  }, 160));

  $('#glFilterFamily').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    filter.family = b.dataset.v; glSet('family', filter.family);
    filter.kind = ''; glSet('kind', '');
    syncPillrow('#glFilterFamily', filter.family);
    renderKindModule();
    applyGlFilter(); updateActive();
  });
  $('#glKindSel').addEventListener('change', (e) => {
    filter.kind = e.target.value; glSet('kind', filter.kind);
    applyGlFilter(); updateActive();
  });
  $('#glFilterOwned').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    filter.owned = b.dataset.v; glSet('owned', filter.owned);
    syncPillrow('#glFilterOwned', filter.owned);
    applyGlFilter(); updateActive();
  });
  $('#glClearAll').addEventListener('click', () => {
    filter.family = ''; filter.kind = ''; filter.owned = ''; filter.q = '';
    for (const k of ['family', 'kind', 'owned', 'q']) glSet(k, '');
    search.value = '';
    syncPillrow('#glFilterFamily', ''); renderKindModule();
    syncPillrow('#glFilterOwned', '');
    applyGlFilter(); updateActive();
  });

  // Grille : la case Owned est le seul contrôle interactif (pas de fiche/build pour un glyph ou
  // un Honoria) → un seul écouteur délégué sur le changement de la checkbox.
  $('#glGrid').addEventListener('change', async (e) => {
    if (!e.target.matches('.card-own input')) return;
    const card = e.target.closest('.cos-card');
    const id = +card.dataset.id;
    const kind = card.dataset.family; // 'glyph' | 'honorific'
    const want = e.target.checked;
    const path = kind === 'glyph' ? `/api/glyphs/${id}` : `/api/honorifics/${id}`;
    const list = kind === 'glyph' ? glData.glyphs : glData.honorifics;
    const d = list.find((x) => x.id === id);
    if (!d) return;
    const prev = d.owned;
    d.owned = want;
    paintCard(card, { owned: want });
    patchOwnedStat();
    try {
      await api(path, { method: 'PUT', body: { owned: want } });
    } catch (err) {
      d.owned = prev;
      paintCard(card, { owned: prev });
      patchOwnedStat();
      toast(err.message || 'Could not save that.');
      return;
    }
    toast(want ? 'Marked as owned' : 'Marked as not owned');
    // Sous le filtre Ownership, l'objet peut sortir de la vue courante (ex. « Missing » → coché).
    if (filter.owned) applyGlFilter();
  });
}
