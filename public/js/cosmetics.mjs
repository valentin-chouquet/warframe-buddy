// public/js/cosmetics.mjs — onglet Acquisition → Cosmetics : catalogue des skins et attachements
// de Warframe/Operator/Drifter + arme/compagnon/véhicule (source : Module:Cosmetics/data du wiki,
// cf. src/cosmetics.mjs à l'enrich), avec POSSESSION par utilisateur : case Owned par carte,
// statbar de récap global, Filter Deck sur UNE seule rangée (mêmes classes que le Filter Deck de
// l'Arsenal Items — `.mod`/`.deck-search`/`.deck-foot`/`.tagchip`/`.active-set`, cf. index.html —
// `.cos-deck` sticky comme `#deck`, cf. `wireCosStickyShadow` plus bas). Family (7 familles) et
// Ownership (3 états) en pillrow ; Type (jusqu'à 9 kinds) et Acquisition (12 méthodes) en
// `<select>` — compact, largeur fixe indépendante du nombre d'options — pour que les 4 tiennent
// sur une seule rangée (2026-08-30, re-signalé « je n'aime pas les segmented boutons tous les uns
// sous les autres », cf. commentaire de `renderKindModule`). Pied de carte = `.card-footer`/
// `.card-own`/`.card-wiki` RÉUTILISÉS TELS QUELS de l'Arsenal Items (mêmes classes globales, aucune
// redéfinition CSS ici — demandé « prends le toggle et le bouton wiki, mets-les comme les cards
// arsenal »).
import { $, $$, esc, debounce, api, IMG_BASE, wikiUrl, initials, toast, wireNewBadges } from './core.mjs';
import { COSMETIC_KINDS, ACQUISITION_METHODS, ACQUISITION_METHOD_LABEL } from './cosmetics-data.mjs';

let cosData = null;   // réponse brute /api/cosmetics — chaque entrée porte .owned (bool)
let cosLoading = false;
let cosWired = false;

const COS_KIND_LABEL = Object.fromEntries(COSMETIC_KINDS.map((k) => [k.key, k.label]));
// Ordre + libellé des 6 familles (Family, 1re rangée du Filter Deck) — dérivé de COSMETIC_KINDS
// (source unique, cf. cosmetics-data.mjs) plutôt que dupliqué à la main : ajouter un kind à un
// groupe déjà listé ici suffit, aucune 2e liste à tenir à jour.
const GROUP_META = [
  { key: 'warframe', label: 'Warframe Skins & Attachments' },
  { key: 'operator', label: 'Operator & Drifter' },
  { key: 'weapon', label: 'Weapons' },
  { key: 'companion', label: 'Companions' },
  { key: 'vehicle', label: 'Vehicles & Mounts' },
  { key: 'other', label: 'Other' },
];
const COS_GROUPS = GROUP_META.map((g) => ({ ...g, kinds: COSMETIC_KINDS.filter((k) => k.group === g.key).map((k) => k.key) }));
function familyOfKind(kind) { return COS_GROUPS.find((g) => g.kinds.includes(kind))?.key || ''; }
function kindsForFamily(fam) { return COS_GROUPS.find((g) => g.key === fam)?.kinds || []; }

function cosGet(key, def) { try { return localStorage.getItem('wf_cos_' + key) ?? def; } catch { return def; } }
function cosSet(key, val) { try { localStorage.setItem('wf_cos_' + key, val); } catch { /* stockage indisponible */ } }

const filter = {
  family: cosGet('family', ''),
  kind: cosGet('kind', ''),
  acq: cosGet('acq', ''),
  owned: cosGet('owned', ''),
  q: cosGet('q', ''),
};
// Rétro-compat : un filtre `kind` posé par une session antérieure (avant l'ajout de « Family »)
// n'a pas de `family` associée en localStorage → dérivée du kind lui-même, sinon le module Type
// resterait replié (is-empty) alors qu'un filtre de type est pourtant actif.
if (!filter.family && filter.kind) { filter.family = familyOfKind(filter.kind); cosSet('family', filter.family); }

export async function loadCosmetics() {
  if (cosLoading) return;
  cosLoading = true;
  const grid = $('#cosGrid');
  const firstLoad = !cosData;
  if (firstLoad) grid.innerHTML = '<p class="empty">Loading cosmetics…</p>';
  try {
    cosData = await api('/api/cosmetics');
  } catch {
    if (firstLoad) grid.innerHTML = '<p class="empty">Could not load cosmetics. Try again later.</p>';
    cosLoading = false;
    return;
  }
  if (!cosWired) { wireOnce(); cosWired = true; }
  syncPillrow('#cosFilterFamily', filter.family);
  syncPillrow('#cosFilterOwned', filter.owned);
  renderKindModule();
  renderAcqModule();
  render();
  cosLoading = false;
}

// Sauté depuis une autre feuille (Prime Resurgence, `pr:openCosmetic` — cf. app.js) : cette page
// n'a pas de fiche par objet (Cosmetics est un catalogue de cartes, pas une modale par item,
// contrairement à l'Arsenal) → on efface tous les filtres qui pourraient le masquer, on cherche
// par son NOM (quasi toujours unique en pratique — assez pour isoler la carte) et on la fait
// défiler/pulse en évidence. Idempotent : rappelable même si Cosmetics est déjà à l'écran.
// Efface tous les filtres qui pourraient masquer `query`, cherche par ce texte et fait
// défiler/pulse (`.is-focus`) toutes les cartes qui matchent — factorisé entre focusCosmetic
// (id → nom exact, 1 seule carte visée) et focusCosmeticQuery (texte libre, ex. un préfixe
// partagé par PLUSIEURS pièces d'un bundle sans id unique — cf. Prime Resurgence cosmetic_set).
async function applyCosFocusSearch(query, displayValue) {
  filter.family = ''; filter.kind = ''; filter.acq = ''; filter.owned = ''; filter.q = query.toLowerCase();
  cosSet('family', ''); cosSet('kind', ''); cosSet('acq', ''); cosSet('owned', ''); cosSet('q', filter.q);
  const search = $('#cosSearch'); if (search) search.value = displayValue;
  syncPillrow('#cosFilterFamily', '');
  syncPillrow('#cosFilterOwned', '');
  renderKindModule();
  renderAcqModule();
  if (!cosMounted) { cosMounted = true; mountCosGrid(); } else { applyCosFilter(); updateActive(); }
  requestAnimationFrame(() => {
    const cards = $$('#cosGrid .cos-card:not([hidden])');
    if (!cards.length) return;
    cards[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    for (const card of cards) {
      card.classList.add('is-focus');
      setTimeout(() => card.classList.remove('is-focus'), 1600);
    }
  });
}

// Sauté depuis une autre feuille (Prime Resurgence, `pr:openCosmetic` — cf. app.js) : cette page
// n'a pas de fiche par objet (Cosmetics est un catalogue de cartes, pas une modale par item,
// contrairement à l'Arsenal) → on cherche par son NOM (quasi toujours unique en pratique — assez
// pour isoler la carte) et on la fait défiler/pulse en évidence. Idempotent : rappelable même si
// Cosmetics est déjà à l'écran.
export async function focusCosmetic(id) {
  if (!cosData) await loadCosmetics();
  const c = (cosData?.cosmetics || []).find((x) => x.id === +id);
  if (!c) return;
  await applyCosFocusSearch(c.name, c.name);
}

// Même chose, mais par TEXTE LIBRE plutôt qu'un id — utile quand plusieurs cartes distinctes
// partagent un même préfixe sans avoir d'id commun (bundle d'armure Prime Resurgence, ses 3
// pièces catalogue toutes nommées « <Préfixe> <Pièce> »).
export async function focusCosmeticQuery(text) {
  if (!cosData) await loadCosmetics();
  await applyCosFocusSearch(text, text);
}

// ---- Filtrage ----
function passesOwn(c) {
  if (filter.owned === '1') return c.owned;
  if (filter.owned === '0') return !c.owned;
  return true;
}
// Utilisée SEULEMENT au montage initial (`cosCardHTML`, `hidden` posé dès l'insertion) pour éviter
// un flash « tout visible » pendant les ~2s de montage par lots si un filtre (ex. Owned only) est
// déjà actif depuis une session précédente — `applyCosFilter` (même logique, lue sur `dataset`
// plutôt que sur `c`) reste la seule source de vérité pour toute interaction APRÈS le montage.
function matchesFilter(c) {
  if (filter.family && familyOfKind(c.kind) !== filter.family) return false;
  if (filter.kind && c.kind !== filter.kind) return false;
  if (filter.acq && c.acquisition_method !== filter.acq) return false;
  if (!passesOwn(c)) return false;
  if (filter.q) {
    const hay = `${c.name} ${cosTargetLabel(c.target) || ''} ${c.description || ''}`.toLowerCase();
    if (!hay.includes(filter.q)) return false;
  }
  return true;
}
// ---- Rendu ----
// Grille MONTÉE UNE SEULE FOIS (2026-08-30, corrigé « cosmetics très lente + beaucoup de cards sans
// image ») : `renderGrid` reconstruisait `#cosGrid.innerHTML` en ENTIER (jusqu'à ~4157 cartes) à
// CHAQUE clic de filtre/frappe de recherche — coût DOM/layout énorme (source de la lenteur signalée)
// ET destructeur pour les images : chaque re-render recrée ~4157 `<img loading="lazy">`, annulant les
// requêtes en cours des anciennes (retirées du DOM avant chargement) → cartes qui restent vides. Même
// patron déjà établi ailleurs pour de grandes listes (`applyFissFilters`/`applyRelicFilter`,
// worldstate.mjs) : monter le HTML une fois, puis filtrer EN PLACE via `hidden` sur les cartes déjà
// montées (leurs `<img>` ne sont JAMAIS recréées, le lazy-loading fait son travail normalement).
let cosMounted = false;
function render() {
  renderStat();
  if (!cosMounted) { cosMounted = true; mountCosGrid(); return; }
  applyCosFilter();
  updateActive();
}

function renderStat() {
  const all = (cosData && cosData.cosmetics) || [];
  const total = all.length;
  const owned = all.filter((c) => c.owned).length;
  const tennogen = all.filter((c) => c.acquisition_method === 'tennogen').length;
  const pct = total ? Math.round((owned / total) * 100) : 0;
  $('#cosStat').innerHTML = `
    <div class="stat owned"><div class="n"><span id="cosNOwned">${owned}</span><span class="n-of">/${total}</span></div><div class="l">Owned</div></div>
    <div class="stat"><div class="n" id="cosNShown">0</div><div class="l">Shown</div></div>
    <div class="stat"><div class="n">${tennogen}</div><div class="l">TennoGen</div></div>
    <div class="stat"><div class="n" id="cosNPct">${pct}%</div><div class="l">Collection</div></div>`;
}
// Après une bascule de possession (case Owned) : patch les 2 chiffres qui en dépendent SANS
// reconstruire tout `#cosStat` (Shown/TennoGen ne changent pas) — évite de perdre le nœud
// `#cosNShown` que `renderGrid` met à jour indépendamment.
function patchOwnedStat() {
  const all = (cosData && cosData.cosmetics) || [];
  const total = all.length;
  const owned = all.filter((c) => c.owned).length;
  const pct = total ? Math.round((owned / total) * 100) : 0;
  const on = $('#cosNOwned'); if (on) on.textContent = owned;
  const pn = $('#cosNPct'); if (pn) pn.textContent = pct + '%';
}

// Montage PAR LOTS (2026-08-30, corrige la lenteur au premier chargement) : ~4157 cartes construites
// en une seule passe `innerHTML` bloquaient le thread principal plusieurs secondes avant le premier
// paint. Découpé en lots de 300 insérés via `requestAnimationFrame` (le navigateur peint entre
// chaque lot, page réactive/défilable dès le 1er lot au lieu d'un gel complet) — le filtrage/compte
// ne s'applique qu'une fois TOUS les lots montés (`applyCosFilter`/`updateActive` en fin de `step`).
function mountCosGrid() {
  // Cartes "New" en tête (2026-09-12, demandé) : tri STABLE au montage (grille jamais reconstruite
  // ensuite, cf. commentaire au-dessus — un tri après coup ne bougerait rien dans le DOM déjà posé)
  // sur une COPIE (`cosData.cosmetics` sert aussi des lookups par id ailleurs, ordre sans importance
  // là mais jamais muté pour autant).
  const all = [...((cosData && cosData.cosmetics) || [])].sort((a, b) => (b.is_new ? 1 : 0) - (a.is_new ? 1 : 0));
  const grid = $('#cosGrid');
  grid.innerHTML = '';
  const CHUNK = 300;
  const tmp = document.createElement('div');
  let i = 0;
  function step() {
    const frag = document.createDocumentFragment();
    const end = Math.min(i + CHUNK, all.length);
    for (; i < end; i++) {
      tmp.innerHTML = cosCardHTML(all[i]);
      frag.appendChild(tmp.firstElementChild);
    }
    grid.appendChild(frag);
    // Recompte à CHAQUE lot (pas seulement le dernier) : sinon un filtre changé par l'utilisateur
    // PENDANT le montage (ex. clic Family avant la fin des ~14 lots) laisse `#cosNShown` figé sur
    // le compte partiel du lot en cours jusqu'à la toute fin — correct au final mais faux
    // transitoirement. Coût négligeable (chaque passe ne scanne que les cartes déjà montées).
    applyCosFilter(); updateActive();
    if (i < all.length) requestAnimationFrame(step);
    else wireNewBadges(grid, { cosmetic: { url: '/api/cosmetics/seen', key: 'ids' } });
  }
  step();
}
// Filtrage EN PLACE (aucune reconstruction de HTML) : parcourt les cartes déjà montées, bascule
// `hidden` selon leurs `data-*` (posés une fois par `cosCardHTML`) — coût d'une simple boucle de
// comparaison, pas d'un re-render, et les `<img>` déjà chargées/en cours ne sont jamais touchées.
function applyCosFilter() {
  let shown = 0;
  for (const card of $$('#cosGrid .cos-card')) {
    const d = card.dataset;
    let show = true;
    if (filter.family && d.family !== filter.family) show = false;
    if (filter.kind && d.kind !== filter.kind) show = false;
    if (filter.acq && d.acq !== filter.acq) show = false;
    if (filter.owned === '1' && d.owned !== '1') show = false;
    if (filter.owned === '0' && d.owned !== '0') show = false;
    if (show && filter.q && !d.search.includes(filter.q)) show = false;
    card.hidden = !show;
    if (show) shown++;
  }
  $('#cosEmpty').hidden = shown !== 0;
  const shownEl = $('#cosNShown'); if (shownEl) shownEl.textContent = shown;
  $('#cosDeckCount').textContent = shown === 1 ? '1 cosmetic' : `${shown} cosmetics`;
}

// Type & Acquisition : `<select>` (2026-08-30, re-signalé « je n'aime pas les segmented boutons
// tous les uns sous les autres » — un pillrow-par-rangée-pleine-largeur évitait bien le repli
// interne d'UN module, mais empilait Family/Type/Acquisition/Ownership sur 4 rangées, le vrai
// problème signalé). Family (7 familles) et Ownership (3 états) restent en pillrow (peu d'options,
// lisibles d'un coup d'œil) ; Type (jusqu'à 9 kinds) et Acquisition (12 méthodes) redeviennent des
// `<select>` — compacts par nature, largeur FIXE indépendante du nombre d'options — pour que les 4
// tiennent sur UNE seule rangée (cf. index.html). `<select>` déjà auto-enrobé en `.csel` par
// `enhanceAll` (core.mjs) : remplacer `.innerHTML` ne casse rien (le panneau custom relit
// `sel.options` à chaque ouverture), juste resynchroniser le libellé fermé via `csync()`.
function renderKindModule() {
  const mod = $('#cosModKind');
  const sel = $('#cosKindSel');
  const kinds = filter.family ? kindsForFamily(filter.family) : [];
  if (filter.kind && !kinds.includes(filter.kind)) { filter.kind = ''; cosSet('kind', ''); }
  mod.classList.toggle('is-empty', kinds.length === 0);
  const opts = ['<option value="">All types</option>'];
  for (const k of kinds) opts.push(`<option value="${k}">${esc(COS_KIND_LABEL[k])}</option>`);
  sel.innerHTML = opts.join('');
  sel.value = filter.kind;
  sel.csync?.();
}
// Seules les méthodes réellement présentes dans le catalogue — inutile de proposer une option qui
// viderait toujours la grille.
function renderAcqModule() {
  const seen = new Set((cosData?.cosmetics || []).map((c) => c.acquisition_method));
  const sel = $('#cosAcqSel');
  const opts = ['<option value="">All</option>'];
  for (const m of ACQUISITION_METHODS) {
    if (!seen.has(m.key)) continue;
    opts.push(`<option value="${m.key}">${esc(m.label)}</option>`);
  }
  sel.innerHTML = opts.join('');
  sel.value = filter.acq;
  sel.csync?.();
}
function syncPillrow(id, val) {
  for (const b of $$(`${id} button`)) b.classList.toggle('on', b.dataset.v === val);
}
function selLabel(sel) {
  if (!sel || !sel.value) return null;
  const opt = sel.options[sel.selectedIndex];
  return opt ? opt.textContent.trim() : null;
}

// Cible affichée : nom de frame tel quel (skins/casques/auxiliaires liés à une frame), sinon
// libellé lisible pour les valeurs d'énumération posées à l'enrich (cf. src/cosmetics.mjs).
function cosTargetLabel(target) {
  if (!target) return null;
  if (target === 'universal') return 'Any Warframe';
  if (target === 'operator') return 'Operator';
  if (target === 'drifter') return 'Drifter';
  if (target === 'both') return 'Operator & Drifter';
  return target; // nom de frame
}
// Note d'acquisition en info-bulle (texte brut, sans les marqueurs d'icône ⟦…⟧ — un attribut
// title ne peut pas afficher d'icône).
function cosNoteTitle(note) {
  return note ? note.replace(/⟦(?:cr|du|pl|ic:[^⟧]+)⟧/g, '').replace(/\s*\n\s*/g, ' ').trim() : null;
}

function cosCardHTML(c) {
  const img = c.image_name
    ? `<img src="${IMG_BASE}${esc(c.image_name)}" alt="" loading="lazy">`
    : `<span class="cos-fb">${esc(initials(c.name))}</span>`;
  const target = cosTargetLabel(c.target);
  const acqLabel = ACQUISITION_METHOD_LABEL[c.acquisition_method] || 'Other / Unspecified';
  const acqTitle = cosNoteTitle(c.acquisition_note) || acqLabel;
  // `data-*` = critères de filtrage figés au montage, lus par `applyCosFilter` (filtrage EN PLACE,
  // jamais un re-render — cf. commentaire de `render()`). `data-search` = même hay que l'ancien
  // filtrage en mémoire (nom+cible+description), pré-calculé une fois plutôt qu'à chaque frappe.
  const searchHay = esc(`${c.name} ${target || ''} ${c.description || ''}`.toLowerCase());
  // Pied de carte = EXACTEMENT le patron `.card-footer`/`.card-own`/`.card-wiki` de l'Arsenal
  // Items (classes globales déjà stylées, zéro CSS bespoke) — la méthode d'acquisition (qui
  // vivait dans l'ex-`.cos-foot`) rejoint donc les tags comme 4e puce, non colorée (info
  // secondaire face aux 3 rôles kind/slot/target qui portent le code couleur).
  return `<div class="cos-card${c.owned ? ' owned' : ''}" data-id="${c.id}" data-family="${esc(familyOfKind(c.kind))}"
    data-kind="${esc(c.kind)}" data-acq="${esc(c.acquisition_method || '')}" data-owned="${c.owned ? '1' : '0'}"
    data-search="${searchHay}"${matchesFilter(c) ? '' : ' hidden'}>
    ${c.is_new ? `<span class="badge-new" data-new-id="${c.id}" data-new-kind="cosmetic">New</span>` : ''}
    <div class="cos-art">${img}</div>
    <div class="cos-body">
      <div class="cos-name">${esc(c.name)}</div>
      <div class="cos-tags">
        <span class="cos-tag cos-kind">${esc(COS_KIND_LABEL[c.kind] || c.kind)}</span>
        ${c.slot ? `<span class="cos-tag cos-slot">${esc(c.slot)}</span>` : ''}
        ${target ? `<span class="cos-tag cos-target">${esc(target)}</span>` : ''}
        <span class="cos-tag" data-tip="${esc(acqTitle)}">${esc(acqLabel)}</span>
      </div>
      ${c.description ? `<p class="cos-desc">${esc(c.description)}</p>` : ''}
    </div>
    <div class="card-footer">
      <label class="switch energy card-own">
        <input type="checkbox" ${c.owned ? 'checked' : ''}><span></span><em class="card-own-lbl">${c.owned ? 'Owned' : 'Not owned'}</em>
      </label>
      <a class="card-wiki" href="${wikiUrl(c.wiki_url || c.name)}" target="_blank" rel="noopener">Wiki ↗</a>
    </div>
  </div>`;
}
// Bascule EN PLACE (checkbox déjà présente + carte déjà montée) — jamais un re-render de grille
// pour ça : reconstruire ~2786 cartes recréerait leurs <img>, même piège déjà vécu et corrigé sur
// Liches (clignotement des vignettes à chaque clic).
function paintCosCard(card, c) {
  card.classList.toggle('owned', c.owned);
  card.dataset.owned = c.owned ? '1' : '0';
  const input = $('.card-own input', card); if (input) input.checked = c.owned;
  const lbl = $('.card-own-lbl', card); if (lbl) lbl.textContent = c.owned ? 'Owned' : 'Not owned';
  const label = $('.card-own', card); if (label) label.title = c.owned ? 'Owned' : 'Not owned';
}

// ---- Puces « Active » + Clear all ----
function segLabel(id) {
  const on = $(`${id} button.on`);
  return on && on.dataset.v ? on.textContent.trim() : null;
}
function updateActive() {
  const set = $('#cosActiveSet');
  const ph = $('#cosActivePh');
  const clearBtn = $('#cosClearAll');
  const parts = [];
  if (filter.q) parts.push(`Search: "${filter.q}"`);
  [segLabel('#cosFilterFamily'), selLabel($('#cosKindSel')), selLabel($('#cosAcqSel')), segLabel('#cosFilterOwned')]
    .forEach((l) => { if (l) parts.push(l); });

  for (const chip of $$('.tagchip', set)) chip.remove();
  parts.forEach((label) => {
    const chip = document.createElement('span');
    chip.className = 'tagchip';
    chip.innerHTML = `${esc(label)}<button type="button" aria-label="Remove">✕</button>`;
    chip.querySelector('button').addEventListener('click', () => removeCosFilter(label));
    set.appendChild(chip);
  });
  ph.hidden = parts.length > 0;
  ph.classList.toggle('is-in', parts.length === 0);
  clearBtn.hidden = parts.length === 0;
}
function removeCosFilter(label) {
  if (label.startsWith('Search: ')) {
    $('#cosSearch').value = ''; filter.q = ''; cosSet('q', '');
    applyCosFilter(); updateActive();
    return;
  }
  if (selLabel($('#cosKindSel')) === label) {
    filter.kind = ''; cosSet('kind', '');
    const sel = $('#cosKindSel'); sel.value = ''; sel.csync?.();
    applyCosFilter(); updateActive();
    return;
  }
  if (selLabel($('#cosAcqSel')) === label) {
    filter.acq = ''; cosSet('acq', '');
    const sel = $('#cosAcqSel'); sel.value = ''; sel.csync?.();
    applyCosFilter(); updateActive();
    return;
  }
  for (const id of ['#cosFilterFamily', '#cosFilterOwned']) {
    const on = $(`${id} button.on`);
    if (on && on.textContent.trim() === label) {
      const allBtn = $$(`${id} button`).find((b) => b.dataset.v === '');
      if (allBtn) allBtn.click();
      return;
    }
  }
}

// Sticky choreography (même patron que `#deck`/`.deck-gap`/`.deck-after` sur l'Arsenal Items,
// app.js), porté ici en local (une feuille n'importe jamais app.js) : `--cos-deck-h` mesurée par
// un ResizeObserver dédié (le panneau change de hauteur au fil des filtres), et l'ombre `.is-stuck`
// via le même patron sentinelle+IntersectionObserver que `wireStickyShadow` (app.js).
function wireCosStickyShadow(el) {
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
  const deckEl = $('#cosDeck');
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--cos-deck-h', deckEl.offsetHeight + 'px');
  }).observe(deckEl);
  wireCosStickyShadow($('.cos-deck-after'));

  const search = $('#cosSearch');
  search.value = filter.q;
  search.addEventListener('input', debounce(() => {
    filter.q = search.value.trim().toLowerCase();
    cosSet('q', filter.q);
    applyCosFilter(); updateActive();
  }, 160));

  $('#cosFilterFamily').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    filter.family = b.dataset.v; cosSet('family', filter.family);
    filter.kind = ''; cosSet('kind', '');
    syncPillrow('#cosFilterFamily', filter.family);
    renderKindModule();
    applyCosFilter(); updateActive();
  });
  $('#cosKindSel').addEventListener('change', (e) => {
    filter.kind = e.target.value; cosSet('kind', filter.kind);
    applyCosFilter(); updateActive();
  });
  $('#cosAcqSel').addEventListener('change', (e) => {
    filter.acq = e.target.value; cosSet('acq', filter.acq);
    applyCosFilter(); updateActive();
  });
  $('#cosFilterOwned').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    filter.owned = b.dataset.v; cosSet('owned', filter.owned);
    syncPillrow('#cosFilterOwned', filter.owned);
    applyCosFilter(); updateActive();
  });
  $('#cosClearAll').addEventListener('click', () => {
    filter.family = ''; filter.kind = ''; filter.acq = ''; filter.owned = ''; filter.q = '';
    for (const k of ['family', 'kind', 'acq', 'owned', 'q']) cosSet(k, '');
    search.value = '';
    syncPillrow('#cosFilterFamily', ''); renderKindModule();
    const acqSel = $('#cosAcqSel'); acqSel.value = ''; acqSel.csync?.();
    syncPillrow('#cosFilterOwned', '');
    applyCosFilter(); updateActive();
  });

  // Grille : la case Owned est le SEUL contrôle interactif de la carte (pas de clic-carte, pas de
  // build/fiche pour un cosmétique) → un seul écouteur délégué sur le changement de la checkbox.
  $('#cosGrid').addEventListener('change', async (e) => {
    if (!e.target.matches('.card-own input')) return;
    const card = e.target.closest('.cos-card');
    const id = +card.dataset.id;
    const c = (cosData.cosmetics || []).find((x) => x.id === id);
    if (!c) return;
    const want = e.target.checked;
    const prev = c.owned;
    c.owned = want;
    paintCosCard(card, c);
    patchOwnedStat();
    try {
      await api(`/api/cosmetics/${id}`, { method: 'PUT', body: { owned: want } });
    } catch (err) {
      c.owned = prev;
      paintCosCard(card, c);
      patchOwnedStat();
      toast(err.message || 'Could not save that cosmetic.');
      return;
    }
    toast(c.owned ? 'Marked as owned' : 'Marked as not owned');
    // Sous le filtre Ownership, un cosmétique peut sortir de la vue courante (ex. « Missing » →
    // coché possédé) — seul cas qui justifie un re-render de grille depuis ce contrôle.
    if (filter.owned && !passesOwn(c)) applyCosFilter();
  });
}
