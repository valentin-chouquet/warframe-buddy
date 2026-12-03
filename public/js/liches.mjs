// public/js/liches.mjs — onglet LICHES (feuille) : toutes les armes de Lich du jeu (Kuva Lich /
// Sisters of Parvos "Tenet" / Coda Lich), possession + bonus Valence (élément+%, 25-60%). Case
// possédée = MÊME possession que l'Arsenal (PUT /api/items/:id/ownership, une seule source de
// vérité : cocher ici possède l'arme partout — grille Arsenal, loadouts…) ; bonus = MÊME champ
// que le build creator (PUT /api/items/:id/kuva-bonus, cf. #mKuvaBonus/app.js). Aucune feuille
// n'importe app.js ni une autre feuille (cf. CLAUDE.md) : les petites tables/couleurs ci-dessous
// sont des MIROIRS volontaires de src/mod-compat.mjs et status-codex.mjs, pas des imports.
import { $, $$, esc, api, toast, imgTile } from './core.mjs';

// Miroir de KUVA_BONUS_ELEMENTS (src/mod-compat.mjs) — même liste que le picker du build
// creator (#mKuvaEl, app.js).
const KUVA_BONUS_ELEMENTS = ['impact', 'puncture', 'slash', 'heat', 'cold', 'electricity', 'toxin',
  'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive'];
const FACTION_LABEL = { kuva: 'Kuva Lich', sister: 'Sister of Parvos', coda: 'Coda Lich' };
const SEG_ORDER = ['all', 'kuva', 'sister', 'coda'];

let lcList = [];
let lcMaxPct = 60;
let lcMinPct = 25;
let lcSeg = localStorage.getItem('wf_lc_seg') || 'all';
let lcQuery = '';
let lcOwnedOnly = localStorage.getItem('wf_lc_ownedonly') === '1';
// Toggle « Unmaxed » (2026-09-07, demandé « n'affichant que les armes en dessous de 60% », puis
// re-précisé « affiche aussi les non owned de base ») : masque UNIQUEMENT les armes possédées ET
// déjà au bonus Valence max (`lcMaxPct`) — tout le reste reste visible, non-possédées comprises
// (une arme jamais roulée n'est structurellement JAMAIS « maxée », c'est même le cas le plus
// pertinent à voir dans ce filtre : quoi farmer en premier). `kuva_bonus_pct` absent (jamais roulé)
// compte comme non maxé.
let lcUnmaxedOnly = localStorage.getItem('wf_lc_unmaxedonly') === '1';

// imgTile (core) renvoie un ÉLÉMENT DOM ; dans une string innerHTML on pose un placeholder puis
// on l'hydrate après coup (même patron que rivens.mjs — CSP : pas d'onerror inline).
const imgSlot = (w) => `<span class="lc-imgslot" data-img="${esc(w.image_name || '')}" data-name="${esc(w.name || '')}"></span>`;
function hydrateImgs(root) {
  root.querySelectorAll('.lc-imgslot').forEach((s) => {
    s.replaceWith(imgTile({ image_name: s.dataset.img || null, name: s.dataset.name }, 'card-img'));
  });
}

export async function loadLiches() {
  const host = $('#lichesContainer');
  if (!lcList.length) host.innerHTML = '<p class="hint">Loading…</p>';
  const data = await api('/api/liches').catch((err) => { toast(err.message); return null; });
  if (!data) return;
  lcList = data.items; lcMaxPct = data.maxPct; lcMinPct = data.minPct ?? lcMinPct;
  render(host);
}

function matchesFilters(w) {
  if (lcSeg !== 'all' && w.faction !== lcSeg) return false;
  if (lcOwnedOnly && !w.owned) return false;
  if (lcUnmaxedOnly && w.owned && w.kuva_bonus_pct === lcMaxPct) return false;
  if (lcQuery && !w.name.toLowerCase().includes(lcQuery)) return false;
  return true;
}
function filtered() { return lcList.filter(matchesFilters); }

function render(host) {
  const owned = lcList.filter((w) => w.owned).length;
  const maxed = lcList.filter((w) => w.owned && w.kuva_bonus_pct === lcMaxPct).length;
  const list = filtered();
  host.innerHTML = `
    <div class="statbar">
      <div class="stat"><div class="n">${lcList.length}</div><div class="l">Lich weapons</div></div>
      <div class="stat owned"><div class="n">${owned}</div><div class="l">Owned</div></div>
      <div class="stat prime"><div class="n">${maxed}</div><div class="l">Maxed (${lcMaxPct}%)</div></div>
    </div>
    <div class="lc-controls">
      <div class="seg">${SEG_ORDER.map((k) => `<button data-seg="${k}" class="${k === lcSeg ? 'on' : ''}">${k === 'all' ? 'All' : FACTION_LABEL[k]}</button>`).join('')}</div>
      <input type="search" id="lcSearch" placeholder="Search weapon…" value="${esc(lcQuery)}">
      <label class="switch energy"><input type="checkbox" id="lcOwnedOnly"${lcOwnedOnly ? ' checked' : ''}><span></span> Owned only</label>
      <label class="switch energy"><input type="checkbox" id="lcUnmaxedOnly"${lcUnmaxedOnly ? ' checked' : ''}><span></span> Unmaxed (&lt;${lcMaxPct}%)</label>
    </div>
    <div class="lc-grid">${list.map(cardHTML).join('') || '<div class="empty">No lich weapon matches these filters.</div>'}</div>`;
  hydrateImgs(host);
  wire(host);
}

function cardHTML(w) {
  const maxed = w.owned && w.kuva_bonus_pct === lcMaxPct;
  const el = w.kuva_bonus_element || '';
  return `<div class="lc-card f-${w.faction}${w.owned ? ' is-owned' : ''}${maxed ? ' is-maxed' : ''}" data-id="${w.id}">
    <div class="lc-head">
      ${imgSlot(w)}
      <div class="lc-id">
        <span class="lc-name">${esc(w.name)}</span>
        <span class="lc-faction">${FACTION_LABEL[w.faction]}</span>
      </div>
      <label class="switch energy lc-own" data-tip="Owned"><input type="checkbox" class="lc-own-cb" aria-label="Owned"${w.owned ? ' checked' : ''}><span></span></label>
    </div>
    <div class="lc-bonus">
      <select class="lc-el" ${w.owned ? '' : 'disabled'}>
        <option value="">No bonus</option>
        ${KUVA_BONUS_ELEMENTS.map((k) => `<option value="${k}"${k === el ? ' selected' : ''}>${k[0].toUpperCase()}${k.slice(1)}</option>`).join('')}
      </select>
      <div class="mkuva-pct">
        <input type="number" class="lc-pct" min="${lcMinPct}" max="${lcMaxPct}" step="1" value="${w.kuva_bonus_pct ?? lcMinPct}" ${w.owned ? '' : 'disabled'}>
        <span class="mkuva-pct-sign">%</span>
      </div>
      <div class="mkuva-steps">
        <button type="button" class="mkuva-step" data-d="-1" data-op="minus" aria-label="Decrease" ${w.owned ? '' : 'disabled'}></button>
        <button type="button" class="mkuva-step" data-d="1" data-op="plus" aria-label="Increase" ${w.owned ? '' : 'disabled'}></button>
      </div>
    </div>
  </div>`;
}

function wire(host) {
  $$('.seg button', host).forEach((b) => b.addEventListener('click', () => {
    lcSeg = b.dataset.seg; localStorage.setItem('wf_lc_seg', lcSeg); render(host);
  }));
  $('#lcSearch', host).addEventListener('input', (e) => { lcQuery = e.target.value.trim().toLowerCase(); render(host); });
  $('#lcOwnedOnly', host).addEventListener('change', (e) => {
    lcOwnedOnly = e.target.checked; localStorage.setItem('wf_lc_ownedonly', lcOwnedOnly ? '1' : '0'); render(host);
  });
  $('#lcUnmaxedOnly', host).addEventListener('change', (e) => {
    lcUnmaxedOnly = e.target.checked; localStorage.setItem('wf_lc_unmaxedonly', lcUnmaxedOnly ? '1' : '0'); render(host);
  });
  $$('.lc-card', host).forEach((card) => wireCard(host, card));
}

// Recompte Owned/Maxed en place (pas de re-render du board — juste 2 chiffres).
function patchStatbar(host) {
  const owned = lcList.filter((w) => w.owned).length;
  const maxed = lcList.filter((w) => w.owned && w.kuva_bonus_pct === lcMaxPct).length;
  const nums = $$('.statbar .n', host);
  if (nums[1]) nums[1].textContent = owned;
  if (nums[2]) nums[2].textContent = maxed;
}

// Une case possédée/un % changé ne doit affecter QUE SA PROPRE carte — ET ne JAMAIS toucher son
// <img>. Un 1er correctif (2026-08-27) avait remplacé le `render(host)` complet (50 cartes, donc
// 50 <img> neuves à chaque clic) par un remplacement de LA carte éditée seule (`cardHTML`+
// `replaceWith`) : ça arrêtait le clignotement des 49 AUTRES cartes, mais la carte éditée
// elle-même clignotait TOUJOURS — `cardHTML` régénère aussi son `.lc-imgslot`, ré-hydraté en
// `<img>` NEUVE (`imgTile`) à CHAQUE clic sur +/-, y compris pour l'arme qu'on modifie (signalé
// « l'image saute quand je fais plusieurs fois - ou + de suite »). Fix définitif : patch EN PLACE
// des seuls champs qui changent (classes, valeurs, disabled) — jamais de `cardHTML`/`replaceWith`
// après le rendu initial, donc l'`<img>` de la carte n'est JAMAIS recréée une fois montée.
// `mayHide` = true pour tout champ qui peut faire sortir la carte d'un filtre ACTIF (possédée →
// « Owned only » ; % → « Unmaxed », 2026-09-07) — jamais RÉAPPARAÎTRE via ce chemin, une carte
// déjà cachée n'a pas de contrôle visible/cliquable pour émettre ce patch.
function patchOne(host, w, { mayHide = false } = {}) {
  patchStatbar(host);
  const grid = $('.lc-grid', host);
  const card = grid.querySelector(`.lc-card[data-id="${w.id}"]`);
  if (mayHide && !matchesFilters(w)) {
    card?.remove();
    if (!grid.querySelector('.lc-card')) grid.innerHTML = '<div class="empty">No lich weapon matches these filters.</div>';
    return;
  }
  if (!card) return;
  const maxed = w.owned && w.kuva_bonus_pct === lcMaxPct;
  card.classList.toggle('is-owned', w.owned);
  card.classList.toggle('is-maxed', maxed);

  const ownCb = $('.lc-own-cb', card);
  if (ownCb) ownCb.checked = w.owned;

  // Select auto-enrobé (`.csel`, core.mjs) : écrire `.value` ne suffit pas, le libellé VISIBLE
  // est un `<button>` séparé synchronisé par `sel.csync` (posé par enhanceSelect à l'enrobage).
  const elSel = $('.lc-el', card);
  if (elSel) { elSel.value = w.kuva_bonus_element || ''; elSel.disabled = !w.owned; elSel.csync?.(); }

  const pctInput = $('.lc-pct', card);
  if (pctInput) { pctInput.value = w.kuva_bonus_pct ?? lcMinPct; pctInput.disabled = !w.owned; }

  $$('.mkuva-step', card).forEach((b) => { b.disabled = !w.owned; });
}

function wireCard(host, card) {
  const id = +card.dataset.id;
  const w = lcList.find((x) => x.id === id);

  $('.lc-own-cb', card).addEventListener('change', async (e) => {
    const owned = e.target.checked;
    try { await api(`/api/items/${id}/ownership`, { method: 'PUT', body: { owned } }); }
    catch (err) { toast(err.message); e.target.checked = !owned; return; }
    w.owned = owned;
    patchOne(host, w, { mayHide: true });
  });

  const elSel = $('.lc-el', card);
  const pctInput = $('.lc-pct', card);
  const commit = async (pctOverride) => {
    const element = elSel.value || null;
    const pctVal = pctOverride ?? +pctInput.value;
    const pct = Math.min(Math.max(Math.round(pctVal) || lcMinPct, lcMinPct), lcMaxPct);
    if (element === (w.kuva_bonus_element || null) && pct === (w.kuva_bonus_pct ?? lcMinPct)) { pctInput.value = pct; return; }
    try { await api(`/api/items/${id}/kuva-bonus`, { method: 'PUT', body: { element, pct } }); }
    catch (err) { toast(err.message); return; }
    w.kuva_bonus_element = element; w.kuva_bonus_pct = pct;
    // `mayHide:true` : depuis le toggle « Unmaxed », changer le % peut faire sortir CETTE carte du
    // filtre actif (roll qui atteint pile lcMaxPct) — jamais le cas avant (seul owned pouvait cacher).
    patchOne(host, w, { mayHide: true });
  };
  elSel.addEventListener('change', () => commit());
  // 'change' seul (pas 'input') : ne se déclenche qu'au blur/Enter/flèches natives, comme le
  // widget jumeau du build creator (#mKuvaPct) — évite de spammer l'API à chaque frappe.
  pctInput.addEventListener('change', () => commit());
  $$('.mkuva-step', card).forEach((b) => b.addEventListener('click', () => commit((+pctInput.value || 0) + (+b.dataset.d))));
}
