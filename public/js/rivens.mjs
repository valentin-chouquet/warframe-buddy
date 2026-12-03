// public/js/rivens.mjs — onglet RIVENS (feuille) : inventaire + grading, browser de dispositions,
// stats cibles (godroll). Le grade est calculé côté client par le module PUR partagé riven-grade.mjs
// (même code que le serveur) → note live pendant la saisie. Aucune feuille n'importe app.js : le
// cross-onglet éventuel passerait par événement DOM (patron acq:open). Câblé par app.js
// (activateRvSub, lazy import). CSP : jamais de style="" inline → element.style.* (CSSOM).

import { $, $$, esc, api, toast, confirmDialog, imgTile, debounce, modCardHTML, ensureTesseract } from './core.mjs';
import { TAG_META, tagName, tagUnit, UNGRADED_RIVEN_TYPES } from './riven-data.mjs';
import { gradeRiven, detectRivenRank } from './riven-grade.mjs';
import { parseRivenScan } from './riven-ocr.mjs';
import { matchRivenMeta, annotateStats, unitLabel, SHEET_ID } from './riven-meta.mjs';
// Familles de riven partagées (2026-09-08, ex. Hek/Vaykor Hek/Kuva Hek — cf. le module pour le
// pourquoi/la source) : injectées comme résultat SUPPLÉMENTAIRE dans la recherche d'arme du
// formulaire, à côté des vraies armes de `rvDisp` (GET /api/rivens/dispositions, inchangé) — un
// riven de famille n'est PAS une arme précise, la palette du picker de dispositions n'a donc pas à
// en avoir connaissance.
import { RIVEN_WEAPON_FAMILIES } from './riven-families.mjs';

const POL_ICON = { madurai: 'madurai.svg', vazarin: 'vazarin.svg', naramon: 'naramon.svg' };
const POL_LABEL = { madurai: 'Madurai', vazarin: 'Vazarin', naramon: 'Naramon' };
// Polarité en CHIP (icône + nom), pas l'icône nue d'avant (demandé « passe la polarité au format
// chips ») — même famille visuelle que les autres puces de la meta-line (`.rv-chip`), donc hérite
// gratuitement du fond posé sur l'illustration (`.rv-head-info .rv-chip`) sans règle dédiée à ce
// contexte. 1 seul point d'écriture, réutilisé aux 3 endroits qui affichaient l'icône seule
// (en-tête carte/détail, meta-line détail, live-preview du formulaire).
function polChipHTML(pol) {
  if (!pol || !POL_ICON[pol]) return '';
  const label = POL_LABEL[pol] || pol;
  return `<span class="rv-chip rv-pol-chip" data-tip="Polarity: ${esc(label)}"><img class="rv-pol" src="/icons/polarities/${POL_ICON[pol]}" alt="">${esc(label)}</span>`;
}
const DEFAULT_RANK_HINT = 'An unranked riven shows values ~9× lower than max rank — set the rank so the grade matches what you see in-game.';
const GRADE_CLASS = (g) => ({ S: 's', 'A+': 'a', A: 'a', 'A-': 'a', 'B+': 'b', B: 'b', 'B-': 'b', 'C+': 'c', C: 'c', 'C-': 'c', F: 'f', X: 'x', '?': 'x' }[g] || 'b');

let rvList = [];          // inventaire résolu+gradé (serveur)
let rvDisp = null;        // catalogue dispositions (cache)
// Clé stable pour un candidat de `rvDisp` (dispositionCatalog, routes/rivens.mjs) : `id` pour une
// arme catalogue, `p<modular_part_id>` pour un Kitgun (Chamber)/Zaw (Strike) — 2026-08-31. Deux
// séquences AUTOINCREMENT indépendantes (item.id / modular_part.id) PEUVENT numériquement
// coïncider (même piège que mod.id vs user_riven.id, déjà rencontré) → jamais comparées nues,
// toujours via cette clé composite.
// `family_key` (2026-09-08) : 3ᵉ forme, une famille de riven partagée n'a ni `id` ni
// `modular_part_id` (cf. dispositionCatalog, routes/rivens.mjs) — préfixe `f` distinct de `p`.
const dispKey = (w) => (w.id != null ? String(w.id) : w.modular_part_id != null ? 'p' + w.modular_part_id : 'f' + w.family_key);
let rvMeta = null;        // {types:[{type,label,stats:[{tag,name,unit,noCurse}]}], polarities}
let dispSort = localStorage.getItem('wf_rv_dsort') || 'disp';
let dispQuery = '';
// Recherche « My Rivens » par nom d'arme (2026-09-01, demandé) — `#rvSearch` vit dans le DOM
// STATIQUE d'index.html (à côté de #rvSubNav, jamais recréé par un `.innerHTML`), câblée UNE fois
// dans `loadRivens` (`oninput=`, pas `addEventListener`, pour ne jamais empiler de handlers si le
// pane est remonté). Filtre la GRILLE seule — les tuiles du statbar (Rivens/Avg roll/Best grade/
// Fit) restent calculées sur TOUTE la collection, comme un total qui ne bouge pas avec la recherche.
let rvQuery = '';
// Toggle « Multiple rivens » (2026-09-07, demandé « afficher les armes ayant plusieurs mods riven
// à leurs noms ») : ne montre que les rivens dont l'ARME (par `weapon_name`, le seul identifiant
// commun aux rivens catalogue/modulaires/hors-catalogue non résolus — un `item_id`/
// `modular_part_id` n'existerait pas pour ces derniers) apparaît ≥2 fois dans la collection ENTIÈRE
// (jamais dans le sous-ensemble déjà filtré par la recherche — sinon taper un nom réduirait le
// groupe à 1 exemplaire et le ferait disparaître de son propre filtre). Même patron statique que
// `#rvSearch` (case dans `#rvSubNav`, jamais recréée par un `.innerHTML`, câblée une fois).
let rvMultiOnly = localStorage.getItem('wf_rv_multionly') === '1';

const fmtDisp = (d) => (d == null ? '—' : d.toFixed(2));
const fmtVal = (v, unit) => (unit === 'flat' ? (Math.round(v * 10) / 10) : (Math.round(v * 10) / 10) + '%');
const dots = (tier) => Array.from({ length: 5 }, (_, i) => `<i class="rv-dot${i < (tier || 0) ? ' on' : ''}"></i>`).join('');

// imgTile (core) renvoie un ÉLÉMENT DOM ; dans une string innerHTML on pose un placeholder puis on
// l'hydrate après coup (CSP : pas d'onerror inline → imgTile gère le fallback en JS).
const imgSlot = (item, cls) => `<span class="rv-imgslot" data-cls="${cls}" data-img="${esc(item.image_name || '')}" data-name="${esc(item.name || '')}"${item.is_prime ? ' data-prime="1"' : ''}></span>`;
function hydrateImgs(root) {
  root.querySelectorAll('.rv-imgslot').forEach((s) => {
    s.replaceWith(imgTile({ image_name: s.dataset.img || null, name: s.dataset.name, is_prime: !!s.dataset.prime }, s.dataset.cls));
  });
}
// Pose la largeur des jauges de qualité en CSSOM (CSP : jamais de style="" dans le HTML).
const paintFills = (root) => {
  root.querySelectorAll('.rv-fill[data-pct]').forEach((f) => { f.style.width = f.dataset.pct + '%'; });
  root.querySelectorAll('.rv-gtick[data-pct]').forEach((t) => { t.style.left = t.dataset.pct + '%'; });
};

async function ensureMeta() {
  if (!rvMeta) rvMeta = await api('/api/rivens/meta');
  return rvMeta;
}
const typeStats = (type) => (rvMeta?.types.find((t) => t.type === type)?.stats) || [];

// ----------------------------------------------------------------------------- Inventaire (grading)

export async function loadRivens() {
  const host = $('#rivensContainer');
  if (!host) return;
  await ensureMeta();
  const data = await api('/api/rivens').catch(() => ({ items: [] }));
  rvList = data.items || [];
  wireRvSearch();
  wireRvMultiToggle();
  renderRivens();
}

function wireRvSearch() {
  const input = $('#rvSearch');
  if (!input) return;
  input.value = rvQuery;
  input.oninput = debounce(() => { rvQuery = input.value; renderRivens(); }, 140);
}

function wireRvMultiToggle() {
  const cb = $('#rvMultiOnly');
  if (!cb) return;
  cb.checked = rvMultiOnly;
  cb.onchange = () => {
    rvMultiOnly = cb.checked;
    localStorage.setItem('wf_rv_multionly', rvMultiOnly ? '1' : '0');
    renderRivens();
  };
}

function renderRivens() {
  const host = $('#rivensContainer');
  const graded = rvList.filter((r) => r.grade && r.grade.quality != null);
  const avg = graded.length ? graded.reduce((a, r) => a + r.grade.quality, 0) / graded.length : null;
  const best = graded.reduce((b, r) => (b == null || r.grade.quality > b.grade.quality ? r : b), null);
  // Répartition par FIT (pas le grade RNG) : combien de rivens sont Excellent/Good/Average/Off-meta
  // dans la collection — demandé, écho du badge/halo maintenant qu'il existe par carte. Rivens sans
  // meta pour leur arme (verdict null, sheet communautaire n'a pas l'entrée) ignorées ici, comme
  // partout ailleurs où le fit dépend de cette source tierce.
  const fitCounts = { excellent: 0, good: 0, partial: 0, 'off-meta': 0 };
  for (const r of rvList) {
    const v = matchRivenMeta(r.riven_meta, r.stats.map((s) => ({ tag: s.tag, isCurse: s.curse })));
    if (v) fitCounts[v.verdict]++;
  }
  const fitTotal = fitCounts.excellent + fitCounts.good + fitCounts.partial + fitCounts['off-meta'];
  // Chaque essai inline en 2e ligne (texte nu, pastilles, barre) cassait le rythme des 3 autres
  // tuiles à 1 ligne (signalé encore 2026-07-21) → repli sur le patron déjà en place pour le
  // grade/fit PAR CARTE : tuile reste 1 ligne comme ses voisines, détail dans le popup au clic
  // (`openHintPop`, cf. plus bas), même geste que les badges de carte.
  const fitAttrs = fitTotal
    ? ` data-hint data-kind="fitcounts" role="button" tabindex="0" data-counts='${esc(JSON.stringify(fitCounts))}'`
    : '';
  const q = rvQuery.trim().toLowerCase();
  // Compte par nom d'arme sur TOUTE la collection (jamais le sous-ensemble déjà filtré par la
  // recherche, cf. commentaire de `rvMultiOnly` plus haut).
  const nameCounts = new Map();
  for (const r of rvList) { const n = r.weapon_name || ''; nameCounts.set(n, (nameCounts.get(n) || 0) + 1); }
  let shown = q ? rvList.filter((r) => (r.weapon_name || r.type_label || '').toLowerCase().includes(q)) : rvList;
  if (rvMultiOnly) shown = shown.filter((r) => (nameCounts.get(r.weapon_name || '') || 0) > 1);
  const emptyMsg = rvMultiOnly && !q
    ? 'No weapon has more than one riven yet.'
    : rvList.length
    ? `No riven matches “${esc(rvQuery)}”.`
    : 'No rivens yet. Add one to grade its roll against the weapon’s disposition.';
  host.innerHTML = `
    <div class="statbar rv-statbar">
      <div class="stat"><div class="n">${rvList.length}</div><div class="l">Rivens</div></div>
      <div class="stat"><div class="n">${avg == null ? '—' : Math.round(avg * 100) + '%'}</div><div class="l">Avg roll</div></div>
      <div class="stat"><div class="n rv-grade-ink g-${best ? GRADE_CLASS(best.grade.grade) : 'x'}">${best ? best.grade.grade : '—'}</div><div class="l">Best grade</div></div>
      <div class="stat rv-fit-stat"${fitAttrs}><div class="n">${fitTotal || '—'}</div><div class="l">Fit</div></div>
      <button class="btn primary rv-add">+ Grade a riven</button>
    </div>
    <div class="rv-grid">${shown.map(cardHTML).join('') || `<div class="empty">${emptyMsg}</div>`}</div>`;
  host.querySelector('.rv-add').addEventListener('click', () => openForm());
  paintFills(host);
  wireCards(host);
}

// Signature : carte-verdict. Grosse lettre de note + roll% + jauge de qualité par stat (où la
// valeur rollée tombe dans la bande [pire, meilleur] roll possible sur CETTE arme).
const FIT_ICON = { excellent: '★', good: '✓', partial: '●', 'off-meta': '✕' };
// Tooltips : 2 axes VOLONTAIREMENT séparés (cf. matchRivenMeta) — la lettre = chance pure (RNG),
// le badge = pertinence des stats pour CETTE arme. Un riven RNG moyen peut être meta-excellent.
const GRADE_HINT = 'How good this roll is within the range possible for this weapon/disposition. Says nothing about whether the stats themselves are useful.';
const VERDICT_HINT = {
  excellent: 'The mandatory stat rolled, the curse is one this weapon can live with, and a bonus pool stat rolled too — the best possible stat match.',
  good: 'The mandatory stat rolled and the curse is one this weapon can live with, but no bonus pool stat.',
  partial: "Some of this weapon's recommended stats rolled, but the mandatory one is missing.",
  'off-meta': "None of this weapon's recommended stats rolled.",
};

// Explication du grade/badge accessible au CLIC (pas juste au survol — le `title` natif ne marche
// pas au tactile) : délégué au niveau document (survit aux re-render, pas besoin de re-wire après
// chaque innerHTML). Ferme au clic ailleurs, à Échap, ou en recliquant le même élément (toggle).
// Contenu ILLUSTRÉ plutôt qu'un pavé de texte : le grade a une échelle S..F colorée (mêmes teintes
// --rv-s/a/b/c/f que le médaillon) avec un repère sur CE roll ; le fit a une checklist des 3
// critères RÉELS de la riven en cours (pas un dessin générique — les valeurs viennent du verdict
// déjà calculé, zéro requête en plus).
let openHintAnchor = null;
function closeHintPop() { $('.rv-hint-pop')?.remove(); openHintAnchor = null; }
const GRADE_SCALE_ORDER = ['f', 'c', 'b', 'a', 's'];
function gradeHintHTML(anchor) {
  const pct = anchor.dataset.pct !== '' ? Math.min(100, Math.max(0, +anchor.dataset.pct)) : null;
  return `<div class="rv-hint-title">Roll quality</div>
    <p>${GRADE_HINT}</p>
    <div class="rv-hint-scale">${GRADE_SCALE_ORDER.map((g) => `<span class="rv-hint-seg g-${g}"></span>`).join('')}
      ${pct != null ? '<span class="rv-hint-mark" data-pct="' + pct + '"></span>' : ''}</div>
    <div class="rv-hint-scale-labels"><span>F</span><span>C</span><span>B</span><span>A</span><span>S</span></div>`;
}
// Ordre du PIRE au MEILLEUR (même sens que l'échelle F→S du grade) : situe le verdict actuel parmi
// les 4 issues possibles, comme la barre S..F situe le roll — demandé après la barre de grade.
const FIT_TIER_ORDER = ['off-meta', 'partial', 'good', 'excellent'];
const FIT_TIER_LABEL = { 'off-meta': 'Off-meta', partial: 'Average', good: 'Good', excellent: 'Excellent' };
function fitHintHTML(anchor) {
  const mandatory = anchor.dataset.mandatory === '1';
  const curse = anchor.dataset.curse; // '1' good, '0' bad, '' none rolled
  const pool = +anchor.dataset.pool || 0;
  const current = anchor.dataset.verdict;
  const row = (ok, label) => `<li class="${ok === null ? 'na' : ok ? 'ok' : 'no'}"><span class="rv-hint-ico">${ok === null ? '○' : ok ? '✓' : '✕'}</span>${label}</li>`;
  return `<div class="rv-hint-title">Build fit</div>
    <p>${VERDICT_HINT[current]}</p>
    <ul class="rv-hint-checklist">
      ${row(mandatory, 'Mandatory stat rolled')}
      ${row(curse === '' ? null : curse === '1', curse === '' ? 'No curse rolled' : curse === '1' ? 'Curse is fine for this weapon' : 'Curse hurts this weapon')}
      ${row(pool > 0 ? true : null, pool > 0 ? `${pool} bonus pool stat${pool > 1 ? 's' : ''} rolled` : 'No bonus pool stat')}
    </ul>
    <div class="rv-hint-tiers">${FIT_TIER_ORDER.map((t) => `<span class="rv-hint-tier is-${t}${t === current ? ' is-current' : ''}">${FIT_TIER_LABEL[t]}</span>`).join('')}</div>`;
}
// Tuile Fit du statbar (collection entière, pas une carte) : mêmes 4 issues que fitHintHTML mais
// en comptes plutôt qu'en checklist d'une riven — réutilise FIT_TIER_ORDER/FIT_ICON/FIT_TIER_LABEL.
function fitCountsHintHTML(anchor) {
  const counts = JSON.parse(anchor.dataset.counts || '{}');
  return `<div class="rv-hint-title">Build fit breakdown</div>
    <p>How many rivens in your collection land in each fit tier (rivens with no meta data for their weapon are not counted).</p>
    <ul class="rv-hint-counts">${FIT_TIER_ORDER.map((t) => `<li class="is-${t}"><span class="rv-hint-ico">${FIT_ICON[t]}</span>${FIT_TIER_LABEL[t]}<span class="rv-hint-count">${counts[t] || 0}</span></li>`).join('')}</ul>`;
}
const HINT_SELECTOR = '.rv-fit-badge[data-hint], .rv-grade-chip[data-hint], .rv-fit-stat[data-hint]';
// Ajouté à `document.body` en `position:fixed` (pas dans `.rv-verdict-col`) : `.rv-card` a
// `overflow:hidden` (coins arrondis) qui clipperait un popover positionné en `absolute` à
// l'intérieur — le rect vient de `getBoundingClientRect()`, viewport-relatif, insensible à ça.
function openHintPop(anchor) {
  const r = anchor.getBoundingClientRect();
  const pop = document.createElement('div');
  pop.className = 'rv-hint-pop';
  pop.setAttribute('role', 'tooltip');
  const kind = anchor.dataset.kind || (anchor.classList.contains('rv-grade-chip') ? 'grade' : 'fit');
  pop.innerHTML = kind === 'grade' ? gradeHintHTML(anchor) : kind === 'fitcounts' ? fitCountsHintHTML(anchor) : fitHintHTML(anchor);
  document.body.appendChild(pop);
  const mark = pop.querySelector('.rv-hint-mark');
  if (mark) mark.style.left = `${mark.dataset.pct}%`;
  const left = Math.min(Math.max(r.left + r.width / 2 - pop.offsetWidth / 2, 8), window.innerWidth - pop.offsetWidth - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${r.bottom + 8}px`;
  openHintAnchor = anchor;
}
document.addEventListener('click', (e) => {
  const anchor = e.target.closest(HINT_SELECTOR);
  const wasOpenOnThis = anchor && anchor === openHintAnchor;
  closeHintPop();
  if (anchor && !wasOpenOnThis) openHintPop(anchor);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openHintAnchor) { closeHintPop(); return; }
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const anchor = e.target.closest(HINT_SELECTOR);
  if (!anchor) return;
  e.preventDefault();
  anchor.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});

// Fit + grade, PARTAGÉS inventaire/détail/live-preview (verdictColHTML, 3 sites, même markup) —
// médaillons RONDS (anneau + icône/lettre), pas de texte à l'intérieur de l'anneau (cf. commentaire
// verdictColHTML : c'est ÇA qui débordait, pas la forme ronde en elle-même) — le libellé/pourcentage
// vit dans une LÉGENDE sous l'anneau, libre de tenir sur 2 lignes sans jamais déformer le cercle.
function fitBadgeHTML(verdict) {
  if (!verdict) return '';
  return `<div class="rv-fit-badge is-${verdict.verdict}" data-hint data-verdict="${verdict.verdict}" data-mandatory="${verdict.mandatoryOk ? 1 : 0}" data-curse="${verdict.goodCurse == null ? '' : verdict.goodCurse ? 1 : 0}" data-pool="${verdict.poolHits}" role="button" tabindex="0">
    <span class="rv-fit-ring"><span class="rv-fit-ico">${FIT_ICON[verdict.verdict]}</span></span>
    <span class="rv-fit-label">${FIT_TIER_LABEL[verdict.verdict]}</span>
  </div>`;
}
function gradeChipHTML(g, gc) {
  return `<div class="rv-grade-chip g-${gc}" data-hint data-pct="${g && g.rollPct != null ? g.rollPct : ''}" role="button" tabindex="0">
    <span class="rv-grade-ring"><span class="rv-grade-letter">${g && g.quality != null ? esc(g.grade) : '—'}</span></span>
    <span class="rv-grade-pct">${g && g.rollPct != null ? g.rollPct + '%' : ''}</span>
  </div>`;
}
// Fit+grade CÔTE À CÔTE (2026-09-01, redesign — la puce plate d'avant n'a « jamais bien » plu,
// retour à des médaillons ronds MAIS sans reproduire le bug d'origine : l'ancien médaillon
// contraignait le LIBELLÉ à l'intérieur d'un cercle à taille fixe, cf. `.rv-fit-badge` ci-dessous —
// ici le cercle ne contient qu'une icône/lettre, jamais de texte à largeur variable, donc jamais de
// débordement quel que soit le verdict). `.rv-verdict-col` reste le nom de la classe (historique).
const verdictColHTML = (g, gc, verdict) => `<div class="rv-verdict-col">${fitBadgeHTML(verdict)}${gradeChipHTML(g, gc)}</div>`;
// En-tête de la carte-grille SEULE (la vue détaillée a son propre châssis carte-mod + panneau
// latéral, cf. plus bas) : art de l'arme en FOND (`.rv-head-art`) + dégradé de lisibilité
// (`.rv-head::before`). Actions (édition/suppression) en overlay ABSOLU coin haut-droit.
// `.rv-head-row` empile en 3 lignes pleine largeur : nom d'arme → puces fit/grade → meta-line
// (type/disposition/rerolls/polarité) — nom REMONTÉ au-dessus des puces (2026-09-01, re-demandé
// « mets le nom de l'arme au-dessus des médaillons ») : `.rv-head-info` (qui groupait nom+meta-line
// ensemble) est dissoute, ses 2 enfants deviennent des lignes directes de `.rv-head-row` de part et
// d'autre des puces. Les puces ne partagent toujours pas leur largeur avec le nom/les chips
// (2026-09-01, redesign initial : les partager crowdait la meta-line sur les cartes étroites de la
// grille, débordement systématique sur 2 lignes une fois la polarité passée en puce). Mastery rank
// jamais montré ici (allégement voulu) — la vue détaillée le montre dans son panneau latéral.
function headHTML(r, g, gc, verdict) {
  const wep = { image_name: r.image_name, name: r.weapon_name || r.type_label };
  const pol = polChipHTML(r.polarity);
  const rr = r.rerolls ? `<span class="rv-chip" data-tip="Rerolls">↻ ${r.rerolls}</span>` : '';
  return `<div class="rv-head">
    ${imgSlot(wep, 'rv-head-art')}
    <div class="rv-actions"><button class="rv-edit" data-tip="Edit" aria-label="Edit riven">✎</button><button class="rv-del" data-tip="Delete" aria-label="Delete riven">✕</button></div>
    <div class="rv-head-row">
      <div class="rv-head-name">
        <span class="rv-wname">${esc(r.weapon_name || r.type_label)}</span>
        ${r.riven_name ? `<span class="rv-rname">${esc(r.riven_name)}</span>` : ''}
      </div>
      ${verdictColHTML(g, gc, verdict)}
      <div class="rv-meta-line"><span class="rv-chip">${esc(r.type_label)}</span>${pol}<span class="rv-disp" data-tip="Disposition">${dots(r.disposition_tier)} ${fmtDisp(r.disposition)}</span>${rr}</div>
    </div>
  </div>`;
}
// Meta chips du panneau latéral du détail (mastery/polarité/disposition/rerolls — PAS le type,
// cf. renderDetail : déjà affiché sur la carte-mod à gauche, redondant ici). Ordre demandé (capture)
// « MR / polarité / disposition riven / rerolls » — MR EN PREMIER cette fois (re-précision de
// l'ordre "type, polarité, disposition, rerolls" d'une passe antérieure, qui ne couvrait pas MR).
function metaChipsHTML(r) {
  const pol = polChipHTML(r.polarity);
  const mr = r.mastery_req != null ? `<span class="rv-chip">MR ${r.mastery_req}</span>` : '';
  const rr = r.rerolls ? `<span class="rv-chip" data-tip="Rerolls">↻ ${r.rerolls}</span>` : '';
  return `${mr}${pol}<span class="rv-disp" data-tip="Disposition">${dots(r.disposition_tier)} ${fmtDisp(r.disposition)}</span>${rr}`;
}
// Carte-verdict LÉGÈRE de la grille : le clic ouvre le détail complet (openDetail) — mastery rank et
// bande min/max retirées ici (demandé), la jauge de qualité (fill+tick) reste seule à situer le roll
// dans sa plage. `role=button`/`tabindex` = conteneur cliquable sans bouton imbriqué (piège HTML déjà
// vérifié ailleurs sur le site : jamais de <button> dans <button>).
function cardHTML(r) {
  const g = r.grade;
  const gc = g && g.quality != null ? GRADE_CLASS(g.grade) : 'x';
  // "Best attributes" : rôle par stat + verdict global (riven-meta.mjs) — absent si l'arme n'a pas
  // d'entrée dans le sheet communautaire (repli silencieux).
  const roleByTag = new Map(annotateStats(r.riven_meta, r.stats.map((s) => ({ tag: s.tag, isCurse: s.curse }))).map((s) => [s.tag, s.role]));
  const stats = (g ? g.stats : r.stats.map((s) => ({ ...s, rollPct: null, grade: '?', min: null, max: null })))
    .map((s) => ({ ...s, role: roleByTag.get(s.tag) })).map((s) => statRowHTML(s, { showBand: false })).join('');
  const verdict = matchRivenMeta(r.riven_meta, r.stats.map((s) => ({ tag: s.tag, isCurse: s.curse })));
  return `<article class="rv-card" data-id="${r.id}" role="button" tabindex="0" aria-label="Open ${esc(r.weapon_name || r.type_label)} riven — full details">
    ${headHTML(r, g, gc, verdict)}
    <div class="rv-stats">${stats}</div>
    ${r.notes ? `<p class="rv-notes rv-notes-clamp">${esc(r.notes)}</p>` : ''}
  </article>`;
}

// Rôle d'une stat face aux "best attributes" de l'arme (riven-meta.mjs annotateStats) : étiquette
// courte, off-meta volontairement SILENCIEUSE (pas de bruit sur une stat "ni bonne ni mauvaise").
const ROLE_LABEL = { mandatory: 'Mandatory', pool: 'Good', 'good-curse': 'Good', 'bad-curse': 'Bad' };
// `showBand` : la bande min/max chiffrée sous la jauge — retirée de la carte-grille (demandé, cf.
// cardHTML), gardée dans le détail (renderDetail) et le live-preview du formulaire (renderPreview).
function statRowHTML(s, { showBand = true } = {}) {
  const curse = s.isCurse ?? s.curse;
  // Les stats gradées portent `displayValue` (riven-grade.mjs) ; le repli non gradé porte `value`.
  const value = s.displayValue != null ? s.displayValue : s.value;
  const pct = s.rollPct == null ? null : Math.max(0, Math.min(100, s.rollPct));
  const band = (s.min != null && s.max != null) ? `${fmtVal(s.min, s.unit)} – ${fmtVal(s.max, s.unit)}` : '';
  const role = s.role && ROLE_LABEL[s.role] ? `<span class="rv-role ${s.role}">${ROLE_LABEL[s.role]}</span>` : '';
  const tickPct = pct == null ? 50 : Math.max(6, Math.min(94, pct));
  return `<div class="rv-stat${curse ? ' is-curse' : ''}">
    <div class="rv-stat-top"><span class="rv-sname">${esc(s.name)}${role}</span><span class="rv-sval">${value >= 0 ? '+' : ''}${fmtVal(value, s.unit)}</span></div>
    <div class="rv-meter" role="img" aria-label="${band}">
      <span class="rv-track">${pct == null ? '' : `<span class="rv-fill" data-pct="${pct}"></span>`}</span>
      <span class="rv-gtick g-${GRADE_CLASS(s.grade)}" data-pct="${tickPct}">${esc(s.grade)}</span>
    </div>
    ${showBand && band ? `<div class="rv-band"><span>${esc(band.split(' – ')[0])}</span><span>${esc(band.split(' – ')[1])}</span></div>` : ''}
  </div>`;
}

function wireCards(host) {
  host.querySelectorAll('.rv-card').forEach((el) => {
    const id = +el.dataset.id;
    el.querySelector('.rv-edit').addEventListener('click', () => openForm(rvList.find((r) => r.id === id)));
    el.querySelector('.rv-del').addEventListener('click', async () => {
      const r = rvList.find((x) => x.id === id);
      if (!await confirmDialog(`Delete this ${r.type_label} riven?`, { title: 'Delete riven' })) return;
      await api(`/api/rivens/${id}`, { method: 'DELETE' });
      rvList = rvList.filter((x) => x.id !== id);
      renderRivens();
    });
    // Carte entière cliquable → détail complet, SAUF les zones déjà interactives (actions
    // édition/suppression, badges fit/grade qui ouvrent leur propre popover d'explication).
    el.addEventListener('click', (e) => { if (e.target.closest('.rv-actions, [data-hint]')) return; openDetail(id); });
    el.addEventListener('keydown', (e) => {
      if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault(); openDetail(id);
    });
  });
  hydrateImgs(host); paintFills(host);
}

// --------------------------------------------------------------------------------- Vue détaillée
// Détail complet d'un riven avec navigation ‹/› vers le précédent/suivant SANS refermer/rouvrir la
// modale. Refonte 2026-09-01 (demandé « que ça ressemble à la lightbox de carte de mod [showModCard,
// core.mjs] avec le même effet de mouvement de souris, les stats en détail dans une div sur le côté
// prenant la hauteur du mod ») : abandon de l'ex-header+stats empilés au profit d'une carte-mod
// COMPOSITE inclinée à gauche (réutilise `modCardHTML`/`.wfcard.f-riven` — même famille violette que
// le riven équipé dans le rack de build, cf. app.js `deco()` — plutôt qu'un scan wiki : un riven n'a
// aucune image de carte réelle, `.wfcard` EST la carte-mod « esprit Overframe » de l'app, exactement
// ce que `showModCard` remplace ailleurs) + panneau d'info détaillée à droite (verdict, puces
// complètes MR/rerolls compris, stats avec bande, notes). Tilt à la souris répliqué localement
// (même formule que `_onModLbTilt`/`core.mjs`, non exportée — plus simple de la refaire sur 3 lignes
// que d'étendre showModCard, pensée pour une image, pas un contenu composite).
let detailEl = null;
let detailIdx = -1;
function ensureDetail() {
  if (detailEl) return detailEl;
  detailEl = document.createElement('div');
  detailEl.className = 'modal-backdrop rv-detail-backdrop';
  detailEl.id = 'rvDetailModal';
  detailEl.hidden = true;
  // Flèches ‹/› EN DEHORS de la modale (demandé) : sœurs de `.rv-detail2` dans le backdrop plutôt
  // qu'en position:absolute à l'intérieur — le backdrop lui-même centre son contenu (flex, cf. CSS
  // `.rv-detail-backdrop`), donc les 3 éléments (flèche/modale/flèche) se centrent ensemble et les
  // flèches héritent gratuitement d'un centrage vertical correct, sans mesure JS.
  detailEl.innerHTML = `
    <button class="rv-detail-nav rv-detail-prev" type="button" aria-label="Previous riven">‹</button>
    <div class="modal rv-detail2" role="dialog" aria-modal="true">
      <button class="modal-close" type="button" data-act="close" aria-label="Close">✕</button>
      <div class="rv-detail2-body"></div>
    </div>
    <button class="rv-detail-nav rv-detail-next" type="button" aria-label="Next riven">›</button>`;
  document.body.appendChild(detailEl);
  detailEl.addEventListener('click', (e) => {
    if (e.target === detailEl || e.target.closest('[data-act="close"]')) return closeDetail();
    if (e.target.closest('.rv-detail-prev')) return stepDetail(-1);
    if (e.target.closest('.rv-detail-next')) return stepDetail(1);
    if (e.target.closest('.rv-edit')) { const r = rvList[detailIdx]; closeDetail(); openForm(r); return; }
    if (e.target.closest('.rv-del')) return deleteFromDetail();
  });
  document.addEventListener('keydown', (e) => {
    if (!detailEl || detailEl.hidden) return;
    if (e.key === 'Escape') return closeDetail();
    if (e.key === 'ArrowLeft') return stepDetail(-1);
    if (e.key === 'ArrowRight') return stepDetail(1);
  });
  return detailEl;
}
function openDetail(id) {
  ensureDetail();
  const idx = rvList.findIndex((r) => r.id === id);
  if (idx < 0) return;
  detailIdx = idx;
  // Démasquer AVANT de rendre : renderDetail mesure la hauteur de la carte (getBoundingClientRect
  // via offsetHeight, pour plafonner le panneau latéral à cette hauteur) — un sous-arbre encore
  // `hidden` (display:none) mesure toujours 0 (bug déjà vécu
  // sur l'ex-mise en page, cf. historique CLAUDE.md).
  detailEl._prevFocus = document.activeElement;
  detailEl.hidden = false;
  renderDetail();
}
function closeDetail() {
  if (!detailEl || detailEl.hidden) return;
  detailEl.hidden = true;
  if (detailEl._prevFocus?.focus) detailEl._prevFocus.focus();
}
function stepDetail(delta) {
  if (rvList.length < 2) return;
  detailIdx = (detailIdx + delta + rvList.length) % rvList.length;
  renderDetail();
}
async function deleteFromDetail() {
  const r = rvList[detailIdx];
  if (!r) return;
  if (!await confirmDialog(`Delete this ${r.type_label} riven?`, { title: 'Delete riven' })) return;
  await api(`/api/rivens/${r.id}`, { method: 'DELETE' });
  rvList = rvList.filter((x) => x.id !== r.id);
  renderRivens();
  if (!rvList.length) { closeDetail(); return; }
  detailIdx = Math.min(detailIdx, rvList.length - 1);
  renderDetail();
}
// Tilt 3D à la souris sur la carte-mod (formule reprise de `_onModLbTilt`/core.mjs, pas exportée —
// dupliquée ici plutôt qu'étendre une lightbox pensée pour une <img>, pas un `.wfcard` composite).
function rvTiltMove(e) {
  const stage = e.currentTarget;
  const card = stage.querySelector('.rv-tilt-card');
  if (!card || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = stage.getBoundingClientRect();
  const px = ((e.clientX - r.left) / r.width) * 2 - 1;
  const py = ((e.clientY - r.top) / r.height) * 2 - 1;
  card.style.transform = `rotateY(${px * 10}deg) rotateX(${-py * 10}deg) scale(1.03)`;
  const glare = card.querySelector('.rv-tilt-glare');
  if (glare) {
    glare.style.opacity = '1';
    glare.style.background = `radial-gradient(circle at ${(px + 1) * 50}% ${(py + 1) * 50}%, rgba(255,245,210,.4), rgba(255,245,210,.08) 32%, transparent 60%)`;
  }
}
function rvTiltReset(e) {
  const card = e.currentTarget.querySelector('.rv-tilt-card');
  if (!card) return;
  card.style.transform = '';
  const glare = card.querySelector('.rv-tilt-glare');
  if (glare) glare.style.opacity = '0';
}
// Nom d'arme + nickname RETIRÉS du panneau (2026-09-01, signalé sur capture « déjà présent sur le
// mod à gauche ») : la carte-mod inclinée (`.rv-tilt-card`, modCardHTML) affiche déjà le nom en
// toutes lettres + le type en bande basse — les répéter dans `.rv-detail2-id` était pure redondance.
// `metaChipsHTML` perd aussi son chip de type pour la même raison (seul consommateur de cette
// fonction) ; disposition/MR/rerolls/polarité restent, absents de la carte-mod. `.rv-detail2-head`
// ne porte donc plus que les médaillons fit/grade + les actions (poussées à droite via
// `margin-left:auto`, cf. style.css).
function renderDetail() {
  const r = rvList[detailIdx];
  if (!r) return closeDetail();
  const body = detailEl.querySelector('.rv-detail2-body');
  const g = r.grade;
  const gc = g && g.quality != null ? GRADE_CLASS(g.grade) : 'x';
  const roleByTag = new Map(annotateStats(r.riven_meta, r.stats.map((s) => ({ tag: s.tag, isCurse: s.curse }))).map((s) => [s.tag, s.role]));
  const stats = (g ? g.stats : r.stats.map((s) => ({ ...s, rollPct: null, grade: '?', min: null, max: null })))
    .map((s) => ({ ...s, role: roleByTag.get(s.tag) })).map((s) => statRowHTML(s, { showBand: true })).join('');
  const verdict = matchRivenMeta(r.riven_meta, r.stats.map((s) => ({ tag: s.tag, isCurse: s.curse })));
  detailEl.querySelector('.rv-detail2').setAttribute('aria-label', `${r.weapon_name || r.type_label} — riven details`);
  detailEl.querySelector('.rv-detail-prev').disabled = rvList.length < 2;
  detailEl.querySelector('.rv-detail-next').disabled = rvList.length < 2;
  body.innerHTML = `
    <div class="rv-tilt-stage">
      <div class="rv-tilt-card">
        ${modCardHTML({ name: r.riven_name || r.weapon_name || r.type_label, image: r.image_name, rarity: 'legendary', compat: r.type_label, family: 'riven' })}
        <span class="rv-tilt-glare" aria-hidden="true"></span>
      </div>
    </div>
    <aside class="rv-detail2-side">
      <div class="rv-detail2-head">
        ${verdictColHTML(g, gc, verdict)}
        <div class="rv-actions"><button class="rv-edit" data-tip="Edit" aria-label="Edit riven">✎</button><button class="rv-del" data-tip="Delete" aria-label="Delete riven">✕</button></div>
      </div>
      <div class="rv-meta-line">${metaChipsHTML(r)}</div>
      <div class="rv-stats">${stats}</div>
      ${r.notes ? `<p class="rv-notes">${esc(r.notes)}</p>` : ''}
      ${rvList.length > 1 ? `<div class="rv-detail-count">${detailIdx + 1} / ${rvList.length}</div>` : ''}
    </aside>`;
  paintFills(body);
  const stage = body.querySelector('.rv-tilt-stage');
  stage.addEventListener('pointermove', rvTiltMove);
  stage.addEventListener('pointerleave', rvTiltReset);
  // Panneau latéral plafonné à LA HAUTEUR DE LA CARTE (demandé « la div sur le côté prenant la
  // hauteur du mod ») — scroll interne si le contenu déborde. Recalculé à chaque render (le nombre
  // de stats/la présence de notes fait varier la hauteur). Uniquement en layout côte-à-côte
  // (>640px, cf. media query) : en pile mobile la carte et le panneau n'ont plus à partager une
  // même hauteur, plafonner casserait l'empilement naturel. Les flèches ‹/› n'ont plus besoin d'un
  // centrage JS : sœurs de la modale dans le backdrop (cf. ensureDetail), centrées par son propre
  // flex `align-items:center`.
  const side = body.querySelector('.rv-detail2-side');
  const sideBySide = window.matchMedia('(min-width:641px)').matches;
  side.style.maxHeight = sideBySide ? stage.offsetHeight + 'px' : '';
}

// --------------------------------------------------------------------------------- Add / edit form

let formEl = null;
function ensureForm() {
  if (formEl) return formEl;
  formEl = document.createElement('div');
  formEl.className = 'modal-backdrop rv-form-backdrop';
  formEl.id = 'rvFormModal';
  formEl.hidden = true;
  formEl.innerHTML = `<div class="modal rv-form" role="dialog" aria-modal="true" aria-labelledby="rvFormTitle">
    <div class="rv-form-head"><h2 id="rvFormTitle">Grade a riven</h2><button class="rv-form-x" data-act="close" aria-label="Close">✕</button></div>
    <div class="rv-form-body">
      <div class="rv-scan">
        <button class="btn ghost rv-scan-btn" type="button">⤓ Scan a screenshot</button>
        <input type="file" class="rv-scan-file" accept="image/*" hidden>
        <span class="rv-scan-status hint" hidden></span>
        <span class="rv-scan-hint hint">Pick, paste (Ctrl+V) or drop a riven screenshot — reads the weapon and stats, check the values afterwards.</span>
      </div>
      <div class="rv-form-cols">
        <div class="rv-form-in">
          <div class="rv-top-row">
            <section class="rv-sec rv-sec-attrs">
              <h3 class="rv-sec-h">Attributes</h3>
              <div class="rv-stat-editor"></div>
              <button class="btn ghost rv-add-stat" type="button">+ Add stat</button>
            </section>
            <section class="rv-sec rv-sec-weapon">
              <h3 class="rv-sec-h">Weapon</h3>
              <label class="rv-field"><input type="text" class="rv-wsearch" placeholder="Search a weapon…" autocomplete="off"><div class="rv-wresults" hidden></div></label>
              <p class="hint rv-wunresolved-hint" hidden>This riven's exact weapon couldn't be identified when it was imported (its raw data points to a template shared by several weapon variants). If you know which one — search it directly below. If it's actually usable on any of a shared family (ex. Hek/Vaykor Hek/Kuva Hek), search the family name instead: the grade shown here uses a default variant, but it recalculates for whichever one you actually equip it on in a build.</p>
              <div class="rv-wpick" hidden role="button" tabindex="0" data-tip="Open this weapon's build" aria-label="Open this weapon's build"></div>
              <div class="rv-wbuild" hidden></div>
            </section>
            <div class="rv-best" hidden></div>
          </div>
          <section class="rv-sec rv-sec-rank" hidden>
            <h3 class="rv-sec-h">Mod rank</h3>
            <label class="rv-field rv-rank-field"><input type="number" class="rv-f-rank" min="0" max="8" placeholder="8"></label>
            <p class="hint rv-rank-hint">An unranked riven shows values ~9× lower than max rank — set the rank so the grade matches what you see in-game.</p>
          </section>
          <details class="rv-more">
            <summary>Polarity, mastery, rerolls, name, notes</summary>
            <div class="rv-form-grid">
              <label class="rv-field"><span>Polarity</span><select class="rv-f-pol"><option value="">—</option><option value="madurai">Madurai (V)</option><option value="vazarin">Vazarin (D)</option><option value="naramon">Naramon (—)</option></select></label>
              <label class="rv-field"><span>Mastery req</span><input type="number" class="rv-f-mr" min="0" max="16" placeholder="8"></label>
              <label class="rv-field"><span>Rerolls</span><input type="number" class="rv-f-rr" min="0" placeholder="0"></label>
              <label class="rv-field"><span>Riven name</span><input type="text" class="rv-f-name" maxlength="60" placeholder="optional"></label>
              <label class="rv-field rv-field-wide"><span>Notes</span><textarea class="rv-f-notes" maxlength="500" rows="2"></textarea></label>
            </div>
          </details>
        </div>
        <aside class="rv-form-out">
          <div class="rv-preview"></div>
        </aside>
      </div>
    </div>
    <div class="rv-form-foot"><button class="btn ghost" data-act="close">Cancel</button><button class="btn primary" data-act="save">Save riven</button></div>
  </div>`;
  document.body.appendChild(formEl);
  formEl.addEventListener('click', (e) => {
    if (e.target === formEl || e.target.dataset.act === 'close') closeForm();
    if (e.target.dataset.act === 'save') submitForm();
  });
  // Échap : ne ferme le form riven QUE s'il est l'écran du dessus — la fiche objet (#modal, cf.
  // rv-wpick ci-dessous) peut s'ouvrir PAR-DESSUS (même garde que l'éditeur de Loadout).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || formEl.hidden) return;
    if (!$('#modal')?.hidden) return;
    closeForm();
  });
  // Case arme cliquable → ouvre sa fiche/build (#modal, événement DOM car rivens.mjs n'importe
  // jamais app.js, patron acq:open) EMPILÉE par-dessus le form riven (laissé ouvert dessous,
  // cf. z-index .rv-form-backdrop). item_id absent (arme modulaire/hors-catalogue) → pas de fiche.
  const wpick = formEl.querySelector('.rv-wpick');
  const openWeaponBuild = () => { if (fst?.item_id) document.dispatchEvent(new CustomEvent('rv:openBuild', { detail: { id: fst.item_id } })); };
  wpick.addEventListener('click', openWeaponBuild);
  wpick.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openWeaponBuild(); } });
  // Retour de la fiche objet (app.js closeModalDom) : le build a pu changer, rafraîchit l'aperçu.
  document.addEventListener('rv:buildClosed', () => { if (!formEl.hidden) renderWeaponBuild(); });
  // OCR : 3 entrées → bouton/sélecteur, coller (Ctrl+V), glisser-déposer.
  const fileInput = formEl.querySelector('.rv-scan-file');
  const scan = formEl.querySelector('.rv-scan');
  formEl.querySelector('.rv-scan-btn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) runOcr(fileInput.files[0]); fileInput.value = ''; });
  // Coller une image (presse-papiers) — seulement quand le formulaire est ouvert.
  document.addEventListener('paste', (e) => {
    if (formEl.hidden) return;
    const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (file) { e.preventDefault(); runOcr(file); }
  });
  // Glisser-déposer une image sur le bloc de scan.
  scan.addEventListener('dragover', (e) => { e.preventDefault(); scan.classList.add('drag'); });
  scan.addEventListener('dragleave', () => scan.classList.remove('drag'));
  scan.addEventListener('drop', (e) => {
    e.preventDefault(); scan.classList.remove('drag');
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) runOcr(file);
  });
  return formEl;
}
function closeForm() { if (formEl) formEl.hidden = true; }

// `ensureTesseract` PARTAGÉE (core.mjs, 2026-09-02) — sortie d'ici quand build-import.mjs en a eu
// besoin aussi (import screenshot de build) : même vendoring/mécanique, une seule copie.
// Le parsing du texte reste PUR (riven-ocr.mjs, testé).
async function runOcr(file) {
  const status = formEl.querySelector('.rv-scan-status');
  const btn = formEl.querySelector('.rv-scan-btn');
  status.hidden = false; status.textContent = 'Loading OCR…'; btn.disabled = true;
  try {
    if (!rvDisp) rvDisp = (await api('/api/rivens/dispositions').catch(() => ({ items: [] }))).items;
    const T = await ensureTesseract();
    // eng+fra : le client Warframe peut être en français (« Chances de Critique », « Dégâts »).
    // oem=1 (LSTM) → le worker charge tesseract-core-simd-lstm.wasm.js (vendorisé).
    const worker = await T.createWorker('eng+fra', 1, {
      workerPath: '/vendor/tesseract/worker.min.js',
      corePath: '/vendor/tesseract/',
      langPath: '/vendor/tesseract/',
      workerBlobURL: false,
      logger: (m) => { if (m.status === 'recognizing text') status.textContent = 'Reading… ' + Math.round(m.progress * 100) + '%'; },
    });
    const { data: { text } } = await worker.recognize(file);
    await worker.terminate();
    console.log('[riven OCR] texte lu :\n' + text); // debug : si une stat manque, comparer au brut
    const parsed = parseRivenScan(text, rvDisp);
    applyScan(parsed);
    status.hidden = true;
    if (!parsed.weapon) toast('Couldn’t read the weapon — pick it manually.');
    else if (!parsed.stats.length) toast('Read the weapon but no stats — add them manually.');
  } catch (e) {
    status.hidden = true;
    toast('OCR failed — enter the riven manually.');
  } finally { btn.disabled = false; }
}
// Applique un scan au formulaire (l'utilisateur confirme/corrige avant de sauver).
function applyScan(p) {
  if (p.weapon) {
    const w = p.weapon;
    // `item_id`/`modular_part_id` : mutuellement exclusifs (arme catalogue vs Chamber/Strike de
    // Kitgun/Zaw, cf. dispKey) — toujours réinitialiser LES DEUX, sinon changer d'arme APRÈS avoir
    // choisi un Kitgun laisserait un `modular_part_id` fantôme (ou l'inverse).
    Object.assign(fst, { item_id: w.id ?? null, modular_part_id: w.modular_part_id ?? null, riven_type: w.riven_type, type_label: w.type_label, weapon_name: w.name, image_name: w.image_name, disposition: w.disposition, disposition_tier: w.disposition_tier, riven_meta: w.riven_meta || null });
  }
  if (p.stats.length) fst.stats = p.stats.map((s) => ({ tag: s.tag, value: s.value, curse: !!s.curse }));
  if (p.mastery_req) formEl.querySelector('.rv-f-mr').value = p.mastery_req;
  if (p.polarity) formEl.querySelector('.rv-f-pol').value = p.polarity;
  if (p.rerolls != null) formEl.querySelector('.rv-f-rr').value = p.rerolls;
  if (p.riven_name) formEl.querySelector('.rv-f-name').value = p.riven_name;
  renderPick(); renderStatEditor(); renderPreview();
}

// État courant du formulaire (arme choisie + stats saisies).
let fst = null;

function openForm(riven = null) {
  ensureForm();
  fst = riven
    ? { editId: riven.id, item_id: riven.item_id, modular_part_id: riven.modular_part_id, family_key: riven.riven_family || null, family_label: riven.riven_family_label || null, riven_type: riven.riven_type, type_label: riven.type_label, weapon_name: riven.weapon_name, image_name: riven.image_name, disposition: riven.disposition, disposition_tier: riven.disposition_tier, rank: riven.rank ?? 8, rankAuto: false, riven_meta: riven.riven_meta || null, stats: riven.stats.map((s) => ({ tag: s.tag, value: s.value, curse: !!s.curse })),
        // Un riven déjà UNRESOLVED (item_id/modular_part_id/riven_family null dès l'ouverture —
        // jamais résolu à l'import/OCR, ex. un compat DE partagé par plusieurs variantes d'arme
        // comme la famille Hek/Vaykor Hek/Kuva Hek) reste modifiable pour la DISPOSITION/le nom OU
        // une VRAIE famille via le picker ci-dessous (2026-09-08) — `riven_type`/`item_id` restent,
        // eux, IMMUABLES en base (cf. routes/rivens.mjs), seul le hint explicatif dépend de cet état
        // INITIAL (une fois une famille posée, la disposition redevient dynamique — plus "unresolved").
        wasUnresolved: !riven.item_id && !riven.modular_part_id && !riven.riven_family }
    : { editId: null, item_id: null, modular_part_id: null, family_key: null, family_label: null, riven_type: null, type_label: null, weapon_name: null, image_name: null, disposition: null, disposition_tier: null, rank: 8, rankAuto: true, riven_meta: null, stats: [], wasUnresolved: false };
  formEl.querySelector('#rvFormTitle').textContent = riven ? 'Edit riven' : 'Grade a riven';
  formEl.querySelector('.rv-f-rank').value = fst.rank;
  formEl.querySelector('.rv-f-pol').value = riven?.polarity || '';
  formEl.querySelector('.rv-f-mr').value = riven?.mastery_req ?? '';
  formEl.querySelector('.rv-f-rr').value = riven?.rerolls || '';
  formEl.querySelector('.rv-f-name').value = riven?.riven_name || '';
  formEl.querySelector('.rv-f-notes').value = riven?.notes || '';
  formEl.querySelector('.rv-f-rank').oninput = (e) => {
    fst.rankAuto = false; // l'utilisateur a repris la main, l'auto-détection ne l'écrase plus
    const v = parseInt(e.target.value, 10);
    fst.rank = Number.isFinite(v) ? Math.min(8, Math.max(0, v)) : 8;
    renderPreview();
  };
  wireWeaponSearch();
  renderPick();
  renderStatEditor();
  renderPreview();
  formEl.hidden = false;
  formEl.querySelector(riven ? '.rv-add-stat' : '.rv-wsearch').focus();
}

async function wireWeaponSearch() {
  if (!rvDisp) rvDisp = (await api('/api/rivens/dispositions').catch(() => ({ items: [] }))).items;
  const search = formEl.querySelector('.rv-wsearch');
  const results = formEl.querySelector('.rv-wresults');
  const run = () => {
    const q = search.value.trim().toLowerCase();
    if (!q) { results.hidden = true; return; }
    const hits = rvDisp.filter((w) => w.name.toLowerCase().includes(q)).slice(0, 12);
    results.innerHTML = hits.map((w) => `<button class="rv-wopt" data-key="${dispKey(w)}">${imgSlot(w, 'rv-wopt-img')}<span>${esc(w.name)}</span><span class="rv-wopt-disp">${dots(w.disposition_tier)} ${fmtDisp(w.disposition)}</span></button>`).join('') || '<div class="rv-wnone">No weapon matches.</div>';
    hydrateImgs(results);
    results.hidden = false;
  };
  search.oninput = debounce(run, 120);
  results.onclick = (e) => {
    const b = e.target.closest('.rv-wopt'); if (!b) return;
    const w = rvDisp.find((x) => dispKey(x) === b.dataset.key);
    // Changer d'arme change le type → purge les stats devenues invalides.
    const prevType = fst.riven_type;
    // `item_id`/`modular_part_id`/`family_key` : mutuellement exclusifs (arme catalogue vs
    // Chamber/Strike de Kitgun/Zaw vs famille partagée, cf. dispKey) — toujours réinitialiser LES
    // TROIS, sinon changer d'arme APRÈS avoir choisi un Kitgun/une famille laisserait un champ
    // fantôme des autres formes. `weapon_name` reste NULL pour une famille (comme pour un item/une
    // pièce résolus) : le libellé/l'image affichés viennent du serveur (resolveRiven), pas d'ici.
    Object.assign(fst, { item_id: w.id ?? null, modular_part_id: w.modular_part_id ?? null, family_key: w.family_key ?? null, riven_type: w.riven_type, type_label: w.type_label, weapon_name: w.family_key ? null : w.name, family_label: w.family_key ? w.name : null, image_name: w.image_name, disposition: w.disposition, disposition_tier: w.disposition_tier, riven_meta: w.riven_meta || null });
    if (prevType !== w.riven_type) fst.stats = fst.stats.filter((s) => typeStats(w.riven_type).some((t) => t.tag === s.tag));
    search.value = ''; results.hidden = true;
    renderPick(); renderStatEditor(); renderPreview();
  };
}

function renderPick() {
  const pick = formEl.querySelector('.rv-wpick');
  formEl.querySelector('.rv-sec-rank').hidden = !fst.riven_type;
  formEl.querySelector('.rv-wunresolved-hint').hidden = !fst.wasUnresolved;
  if (!fst.riven_type) { pick.hidden = true; renderWeaponBuild(); return; }
  pick.hidden = false;
  // `family_label` (2026-09-08, ex. « Hek (any variant) ») prime sur `weapon_name` (resté NULL
  // exprès pour une famille, cf. results.onclick) — la disposition affichée ici reste le repli du
  // 1ᵉʳ membre déclaré (cf. dispositionCatalog), suffixée « (default) » : la vraie valeur ne se
  // fixe qu'une fois le riven équipé sur une variante précise dans un rack de build.
  const label = fst.family_label || fst.weapon_name || fst.type_label;
  pick.innerHTML = `${imgSlot({ image_name: fst.image_name, name: label }, 'rv-wpick-img')}
    <div><span class="rv-wname">${esc(label)}</span><span class="rv-meta-line"><span class="rv-chip">${esc(fst.type_label)}</span><span class="rv-disp">${dots(fst.disposition_tier)} ${fmtDisp(fst.disposition)}${fst.family_key ? ' (default)' : ''}</span></span></div>`;
  hydrateImgs(pick);
  renderWeaponBuild();
}

// Aperçu READ-ONLY du build ACTUEL de l'arme (config favorite, sinon la 1ʳᵉ) dans l'espace resté
// vide sous la case arme — demandé, pour ne pas devoir ouvrir la fiche juste pour voir le build.
// Le rack de mods (pas le readout de stats, demandé après coup) vit dans app.js (modRackHTML/
// arcRackHTML/wireCardArt — pas des modules purs, une feuille ne peut pas les importer) → la
// requête ET le rendu sont délégués par événement DOM (patron rv:openBuild ci-dessus) : le detail
// porte l'élément CIBLE directement, app.js écrit dedans lui-même (pas de retour d'event à gérer
// côté feuille). item_id absent (arme modulaire/hors-catalogue) → aucun build catalogué, masqué.
function renderWeaponBuild() {
  const box = formEl.querySelector('.rv-wbuild');
  if (!fst.item_id) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = '<p class="hint rv-wbuild-loading">Loading current build…</p>';
  document.dispatchEvent(new CustomEvent('rv:modPreview', { detail: { id: fst.item_id, box } }));
}

// Panneau "Best attributes" (recommandations communautaires par arme, cf. riven-meta.mjs) : les
// combos possibles (mandatory + pool désiré) + les malédictions best-bad, avec surlignage LIVE de
// ce que la riven en cours a déjà (fst.stats). Masqué si l'arme n'a pas d'entrée dans le sheet
// (repli silencieux, comme le reste de l'enrich).
// Factorisé pour être partagé avec le panneau godroll de Dispositions (renderGodroll) : même
// source (`riven_meta`, sheet communautaire 44bananas), même markup — seul ce qui compte comme
// « have » diffère (stats déjà saisies dans l'add-form, stats COCHÉES dans le godroll).
function bestAttrsHTML(meta, rivenType, buffTags, curseTags) {
  if (!meta || !meta.combos || !meta.combos.length) return null;
  const unitHas = (u, set) => (u.any ? u.any : [u.tag]).some((t) => set.has(t));
  const comboHTML = (combo) => `<div class="rv-best-combo">
      <div class="rv-best-mand">${combo.mandatory.map((u) => `<span class="rv-best-chip${unitHas(u, buffTags) ? ' have' : ''}">${esc(unitLabel(u, rivenType))}</span>`).join('')}</div>
      ${combo.pool && combo.pool.length ? `<div class="rv-best-pool">${combo.pool.map((u) => `<span${unitHas(u, buffTags) ? ' class="have"' : ''}>${esc(unitLabel(u, rivenType))}</span>`).join('')}</div>` : ''}
    </div>`;
  return `<div class="rv-best-group"><h4>Best attributes</h4><div class="rv-best-combos">${meta.combos.map(comboHTML).join('<span class="rv-best-or">or</span>')}</div></div>
    <div class="rv-best-bad"><h4>Best bad attrs</h4><div class="rv-best-combo rv-best-badlist">${(meta.badCurses || []).map((tag) => `<span${curseTags.has(tag) ? ' class="have"' : ''}>${esc(tagName(tag, rivenType))}</span>`).join('') || '<span>—</span>'}</div></div>
    <p class="rv-best-credit hint">Built on the community research of 44bananas#9024 and Xennethkeisere#0717 — <a href="https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit" target="_blank" rel="noopener">"good rolls for selling" sheet</a></p>`;
}

function renderBestPanel() {
  const box = formEl.querySelector('.rv-best');
  const buffTags = new Set(fst.stats.filter((s) => !s.curse).map((s) => s.tag));
  const curseTags = new Set(fst.stats.filter((s) => s.curse).map((s) => s.tag));
  const html = bestAttrsHTML(fst.riven_meta, fst.riven_type, buffTags, curseTags);
  box.hidden = !html;
  if (html) box.innerHTML = html;
}

function renderStatEditor() {
  const box = formEl.querySelector('.rv-stat-editor');
  const addBtn = formEl.querySelector('.rv-add-stat');
  addBtn.disabled = !fst.riven_type;
  if (!fst.riven_type) { box.innerHTML = '<p class="hint">Pick a weapon first — its type sets which stats a riven can roll.</p>'; return; }
  const opts = typeStats(fst.riven_type);
  box.innerHTML = fst.stats.map((s, i) => {
    const meta = opts.find((o) => o.tag === s.tag);
    const noCurse = !!(meta && meta.noCurse);
    return `<div class="rv-srow" data-i="${i}">
      <select class="rv-s-tag">${opts.map((o) => `<option value="${o.tag}"${o.tag === s.tag ? ' selected' : ''}>${esc(o.name)}</option>`).join('')}</select>
      <div class="rv-s-num"><input type="number" step="0.1" class="rv-s-val" value="${s.value ?? ''}"><span class="rv-s-unit">${meta && meta.unit === 'flat' ? '' : '%'}</span></div>
      <button type="button" class="rv-s-curse${s.curse ? ' on' : ''}" ${noCurse ? 'disabled title="Faction damage can’t be a curse"' : ''}>Curse</button>
      <button type="button" class="rv-s-del" aria-label="Remove">✕</button>
    </div>`;
  }).join('');
  box.querySelectorAll('.rv-srow').forEach((row) => {
    const i = +row.dataset.i;
    row.querySelector('.rv-s-tag').onchange = (e) => {
      fst.stats[i].tag = e.target.value;
      if (TAG_META[e.target.value]?.noCurse) fst.stats[i].curse = false;
      renderStatEditor(); renderPreview();
    };
    row.querySelector('.rv-s-val').oninput = (e) => {
      const v = e.target.value === '' ? null : +e.target.value;
      fst.stats[i].value = v;
      // Négatif affiché = malédiction — SAUF les tags `negBase` (Recoil, Additional Combo Count
      // Chance : base stockée négative dans le parseur, donc la convention buff/curse est INVERSÉE
      // pour eux, même règle que l'OCR cf. riven-ocr.mjs `if (best.negBase) curse = val>0; else
      // curse = val<0;`). Sans ce sync, taper une valeur négative sans cliquer le bouton Curse à
      // part laissait curse=false → gradeRiven comptait le stat comme un buff (numBuffs/numCurses
      // faux), toutes les stats retombaient hors bande (grade 'X' partout, bandes min/max fausses,
      // ex. Additional Combo Count Chance -60.2% resté "buff" → bande calculée totalement fausse
      // pour CE stat ET décalait le compte numBuffs/numCurses des 3 autres) — bug vécu, signalé.
      // Pas de renderStatEditor() ici (perdrait le focus/curseur du champ à chaque frappe) : on
      // resynchronise juste le bouton Curse en place.
      const meta2 = opts.find((o) => o.tag === fst.stats[i].tag);
      if (!(meta2 && meta2.noCurse) && v != null) {
        const isCurse = TAG_META[fst.stats[i].tag]?.negBase ? v > 0 : v < 0;
        fst.stats[i].curse = isCurse;
        row.querySelector('.rv-s-curse').classList.toggle('on', isCurse);
      }
      renderPreview();
    };
    const cb = row.querySelector('.rv-s-curse');
    if (!cb.disabled) cb.onclick = () => { fst.stats[i].curse = !fst.stats[i].curse; renderStatEditor(); renderPreview(); };
    row.querySelector('.rv-s-del').onclick = () => { fst.stats.splice(i, 1); renderStatEditor(); renderPreview(); };
  });
  addBtn.onclick = () => {
    const used = new Set(fst.stats.map((s) => s.tag));
    const next = opts.find((o) => !used.has(o.tag)) || opts[0];
    fst.stats.push({ tag: next.tag, value: null, curse: false });
    renderStatEditor(); renderPreview();
  };
}

// Auto-détection du rang : aucun rang n'est lisible sur la carte riven (ni OCR ni pip visible,
// contrairement à un mod normal) → on infère depuis les valeurs affichées elles-mêmes (le rang
// est le seul facteur commun à toutes les stats, cf. riven-grade.mjs detectRivenRank). N'écrase le
// champ QUE si l'utilisateur n'a pas encore repris la main sur le rang (fst.rankAuto).
function maybeAutoRank() {
  const hintEl = formEl.querySelector('.rv-rank-hint');
  if (!fst.rankAuto) { hintEl.textContent = DEFAULT_RANK_HINT; return; }
  const usable = fst.stats.filter((s) => Number.isFinite(s.value));
  // Type SANS grade (sentinelle) : detectRivenRank teste des candidats via la MÊME formule que
  // gradeRiven — un rang "détecté" avec une magnitude empruntée à Rifle serait un mensonge assumé
  // avec confiance, pire qu'une absence de détection (cf. UNGRADED_RIVEN_TYPES, riven-data.mjs).
  if (!fst.riven_type || fst.disposition == null || usable.length < 2 || UNGRADED_RIVEN_TYPES.has(fst.riven_type)) { hintEl.textContent = DEFAULT_RANK_HINT; return; }
  const det = detectRivenRank({ rivenType: fst.riven_type, disposition: fst.disposition, stats: usable.map((s) => ({ tag: s.tag, displayValue: s.value, isCurse: !!s.curse })) });
  if (det && !det.ambiguous && det.rank != null) {
    fst.rank = det.rank;
    formEl.querySelector('.rv-f-rank').value = det.rank;
    hintEl.textContent = `Rank auto-detected: ${det.rank} (from the stat values) — edit it if it looks wrong.`;
  } else if (det && det.ambiguous) {
    hintEl.textContent = `Rank unclear — matches several (${det.candidates.join(', ')}), set it manually.`;
  } else {
    hintEl.textContent = DEFAULT_RANK_HINT;
  }
}

// Grade live (client) : réutilise EXACTEMENT le module serveur → aperçu fidèle sans requête.
function renderPreview() {
  maybeAutoRank();
  renderBestPanel();
  const box = formEl.querySelector('.rv-preview');
  const usable = fst.riven_type && fst.disposition != null && fst.stats.some((s) => Number.isFinite(s.value));
  // État vide = silhouette de la carte-verdict (la colonne droite garde sa forme et annonce
  // ce qui manque) plutôt qu'un trou vide.
  if (!usable) {
    box.className = 'rv-preview';
    box.innerHTML = `<div class="rv-preview-empty">
      <span class="rv-grade">—</span>
      <p>${fst.riven_type ? 'Add a stat with its in-game value to grade the roll.' : 'Pick a weapon, then enter the stats you see in-game.'}</p>
    </div>`;
    return;
  }
  // Type SANS grade (sentinelle, cf. riven-data.mjs) : même repli que cardHTML pour un riven de
  // disposition inconnue — stats affichées telles que saisies (rollPct/grade/bande neutres),
  // jamais un grade calculé avec une magnitude empruntée à un autre type.
  const g = UNGRADED_RIVEN_TYPES.has(fst.riven_type)
    ? { stats: fst.stats.filter((s) => Number.isFinite(s.value)).map((s) => ({ tag: s.tag, name: tagName(s.tag, fst.riven_type), unit: tagUnit(s.tag), displayValue: s.value, isCurse: !!s.curse, rollPct: null, grade: '?', min: null, max: null })), quality: null, grade: '?' }
    : gradeRiven({ rivenType: fst.riven_type, disposition: fst.disposition, lvl: fst.rank ?? 8, stats: fst.stats.filter((s) => Number.isFinite(s.value)).map((s) => ({ tag: s.tag, displayValue: s.value, isCurse: !!s.curse })) });
  const gc = g.quality != null ? GRADE_CLASS(g.grade) : 'x';
  const usableStats = fst.stats.filter((s) => Number.isFinite(s.value));
  const roleByTag = new Map(annotateStats(fst.riven_meta, usableStats.map((s) => ({ tag: s.tag, isCurse: !!s.curse }))).map((s) => [s.tag, s.role]));
  // En-tête = la MÊME carte-verdict que l'inventaire (rv-head/verdictColHTML) : médaillon fit
  // (primaire) + pastille grade (secondaire) + identité d'arme + puces. Le live-preview devient
  // ainsi le jumeau exact de la carte finale, pas une bande plate à part.
  const polSel = formEl.querySelector('.rv-f-pol').value;
  const mr = formEl.querySelector('.rv-f-mr').value;
  const pol = polChipHTML(polSel);
  const verdict = matchRivenMeta(fst.riven_meta, usableStats.map((s) => ({ tag: s.tag, isCurse: !!s.curse })));
  box.className = `rv-preview${verdict ? ` is-${verdict.verdict}` : ''}`;
  box.innerHTML = `<div class="rv-head">
      ${verdictColHTML(g, gc, verdict)}
      <div class="rv-id">
        <div class="rv-wep">${imgSlot({ image_name: fst.image_name, name: fst.family_label || fst.weapon_name || fst.type_label }, 'rv-wimg')}<div><span class="rv-wname">${esc(fst.family_label || fst.weapon_name || fst.type_label)}</span><span class="rv-rname">Live preview</span></div></div>
        <div class="rv-meta-line"><span class="rv-chip">${esc(fst.type_label)}</span>${pol}<span class="rv-disp" data-tip="Disposition">${dots(fst.disposition_tier)} ${fmtDisp(fst.disposition)}</span>${mr !== '' ? `<span class="rv-chip">MR ${esc(mr)}</span>` : ''}</div>
      </div>
    </div>
    <div class="rv-stats">${g.stats.map((s) => ({ ...s, role: roleByTag.get(s.tag) })).map((s) => statRowHTML(s, { showBand: true })).join('')}</div>`;
  hydrateImgs(box); paintFills(box);
}

async function submitForm() {
  if (!fst.riven_type) return toast('Pick a weapon first.');
  const stats = fst.stats.filter((s) => Number.isFinite(s.value)).map((s) => ({ tag: s.tag, value: s.value, curse: !!s.curse }));
  if (!stats.length) return toast('Add at least one stat with a value.');
  const body = {
    item_id: fst.item_id, modular_part_id: fst.modular_part_id, family_key: fst.family_key, riven_type: fst.riven_type, disposition: fst.disposition,
    // `weapon_name` null-out à la CRÉATION (le nom vient alors du lien item/pièce/famille, cf.
    // resolveRiven) — bug réel corrigé (2026-09-08, signalé) : en ÉDITION, `item_id`/`modular_part_
    // id` sont IMMUABLES côté serveur (routes/rivens.mjs, « le grade en dépend ») donc jamais
    // réellement persistés même si le picker en choisit un — le null-out effaçait alors SILENCIEUSEMENT
    // le nom déjà affiché (ex. « Quad Shotgun Base ») sans jamais attacher le lien promis par la
    // sélection. Sur `fst.editId` SANS famille tout juste choisie, `weapon_name` reste envoyé tel
    // quel — c'est le SEUL canal qui persiste réellement le choix d'une ARME PRÉCISE sur un riven
    // jamais résolu (avec `disposition`, déjà accepté serveur pour ce cas). `family_key`, lui, EST
    // réellement persisté même en édition (riven_family, nouvelle colonne) — `weapon_name` doit
    // alors rester NULL pour laisser le libellé dynamique de la famille prendre le dessus.
    weapon_name: fst.family_key ? null : ((!fst.editId && (fst.item_id || fst.modular_part_id)) ? null : fst.weapon_name), stats,
    polarity: formEl.querySelector('.rv-f-pol').value || null,
    mastery_req: formEl.querySelector('.rv-f-mr').value || null,
    rerolls: formEl.querySelector('.rv-f-rr').value || 0,
    rank: fst.rank ?? 8,
    riven_name: formEl.querySelector('.rv-f-name').value || null,
    notes: formEl.querySelector('.rv-f-notes').value || '',
  };
  const res = fst.editId
    ? await api(`/api/rivens/${fst.editId}`, { method: 'PUT', body }).catch((e) => ({ error: e.message }))
    : await api('/api/rivens', { method: 'POST', body }).catch((e) => ({ error: e.message }));
  if (res.error) return toast('Could not save the riven.');
  closeForm();
  await loadRivens();
}

// ------------------------------------------------------------------ Dispositions browser + godroll

export async function loadDispositions() {
  const host = $('#rvDispContainer');
  if (!host) return;
  await ensureMeta();
  if (!rvDisp) rvDisp = (await api('/api/rivens/dispositions').catch(() => ({ items: [] }))).items;
  wireDispControls();
  renderDispositions();
}

// Recherche+tri Dispositions (2026-09-01, demandé « mettre les éléments sur la ligne des tabs,
// alignés à droite ») : `#rvDispControls` vit désormais dans le DOM STATIQUE d'index.html, à côté
// de `#rvSubNav`/`#rvSearch` (jamais recréé par un `.innerHTML`) — même traitement que la recherche
// « My Rivens » (`wireRvSearch`), câblé UNE fois ici plutôt qu'à chaque render de `renderDispositions`.
function wireDispControls() {
  const box = $('#rvDispControls');
  if (!box) return;
  const s = box.querySelector('.rv-dsearch');
  const sel = box.querySelector('.rv-dsort');
  s.value = dispQuery;
  sel.value = dispSort;
  s.oninput = debounce(() => { dispQuery = s.value; renderDispositions(); s.focus(); }, 140);
  sel.onchange = () => { dispSort = sel.value; localStorage.setItem('wf_rv_dsort', dispSort); renderDispositions(); };
}

function renderDispositions() {
  const host = $('#rvDispContainer');
  const list = filterSortDisp();
  host.innerHTML = `
    <div class="statbar">
      <div class="stat"><div class="n">${rvDisp.length}</div><div class="l">Rivenable weapons</div></div>
      <div class="stat"><div class="n">${rvDisp.filter((w) => (w.disposition_tier || 0) >= 4).length}</div><div class="l">High disposition (★4+)</div></div>
    </div>
    <p class="hint rv-dhint">Higher disposition = stronger riven rolls. Click a weapon to set your target stats and see the ideal roll.</p>
    <div class="rv-dgrid">${list.map(dispCardHTML).join('') || '<div class="empty">No weapon matches.</div>'}</div>`;
  host.querySelectorAll('.rv-dcard:not(.is-inert)').forEach((el) => {
    el.addEventListener('click', () => openGodroll(+el.dataset.id, el));
    el.addEventListener('keydown', (e) => {
      if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault(); openGodroll(+el.dataset.id, el);
    });
  });
  hydrateImgs(host);
}

function filterSortDisp() {
  const q = dispQuery.trim().toLowerCase();
  let list = q ? rvDisp.filter((w) => w.name.toLowerCase().includes(q)) : rvDisp.slice();
  const cmp = {
    disp: (a, b) => b.disposition - a.disposition || a.name.localeCompare(b.name),
    displow: (a, b) => a.disposition - b.disposition || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    type: (a, b) => a.type_label.localeCompare(b.type_label) || b.disposition - a.disposition,
  }[dispSort];
  return list.sort(cmp);
}

// Cartes (2026-09-01, demandé « mettre style chips, page en cards, cliqué sur le details ») — l'ex-
// liste de lignes plates (`.rv-drow`) devient une grille de cartes (`.rv-dcard`, gabarit carte du
// site) ; type ET disposition rendus en CHIPS (`.rv-chip`/`.rv-disp`, même famille que partout
// ailleurs sur cette page — carte-verdict, détail — au lieu du texte nu d'avant). Le panneau godroll
// (stats cibles) reste SEULEMENT branché sur les armes catalogue (`GET/PUT /api/rivens/target/
// :itemId` exige un item.id — cf. openGodroll) : un Kitgun (Chamber)/Zaw (Strike) reste affiché
// dans le classement (disposition utile à voir), mais sans `data-id` ni interaction cliquable
// (`.is-inert`) — pas de « target stats » pour ces pièces pour l'instant.
function dispCardHTML(w) {
  const clickable = w.id != null;
  return `<div class="rv-dcard${clickable ? '' : ' is-inert'}"${clickable ? ` data-id="${w.id}" role="button" tabindex="0" aria-label="${esc(w.name)} — set target stats"` : ''}>
    ${imgSlot(w, 'rv-dimg')}
    <div class="rv-dbody">
      <div class="rv-dname">${esc(w.name)}</div>
      <div class="rv-dtags">
        <span class="rv-chip">${esc(w.type_label)}</span>
        <span class="rv-disp" data-tip="Disposition">${dots(w.disposition_tier)} ${fmtDisp(w.disposition)}</span>
      </div>
    </div>
  </div>`;
}

// Panneau godroll : dépliage sous la carte d'arme cliquée, éditeur de stats désirées + roll idéal.
// `.rv-godroll{grid-column:1/-1}` (cf. style.css) le fait s'étirer sur toute la largeur de la
// GRILLE de cartes (`.rv-dgrid`) plutôt que de rester coincé dans la colonne de la carte — la
// grille CSS force naturellement un saut de ligne autour d'un enfant en `1/-1`, sans JS dédié.
async function openGodroll(itemId, rowEl) {
  const existing = rowEl.nextElementSibling;
  if (existing && existing.classList.contains('rv-godroll')) { existing.remove(); rowEl.classList.remove('open'); return; }
  $$('.rv-godroll').forEach((e) => e.remove());
  $$('.rv-dcard.open').forEach((e) => e.classList.remove('open'));
  rowEl.classList.add('open');
  const panel = document.createElement('div');
  panel.className = 'rv-godroll';
  panel.innerHTML = '<div class="hint">Loading…</div>';
  rowEl.after(panel);
  const data = await api(`/api/rivens/target/${itemId}`).catch(() => null);
  if (!data) { panel.innerHTML = '<div class="hint">Could not load this weapon.</div>'; return; }
  renderGodroll(panel, data);
}

function renderGodroll(panel, data) {
  const opts = typeStats(data.item.riven_type);
  const desired = { buffs: data.desired.buffs || [], curses: data.desired.curses || [] };
  // `kind` = 'buff'/'curse' (singulier, sert de libellé data-kind) ≠ clés de `desired` (plurielles,
  // même forme que le body PUT/la réponse serveur) — mappé ici, sinon `desired[kind]` est `undefined`
  // et CHAQUE rendu du panneau plante (TypeError « includes » of undefined, panneau bloqué sur
  // « Loading… » : l'exception part avant que `draw()` finisse d'écrire le innerHTML).
  const keyOf = (kind) => (kind === 'curse' ? 'curses' : 'buffs');
  const draw = () => {
    const idealMap = new Map((data.ideal || []).map((x) => [x.tag, x]));
    const chip = (o, kind) => {
      const on = desired[keyOf(kind)].includes(o.tag);
      const ideal = idealMap.get(o.tag);
      return `<button class="rv-gchip${on ? ' on' : ''}" data-tag="${o.tag}" data-kind="${kind}">${esc(o.name)}${on && ideal ? `<span class="rv-gideal">${ideal.ideal >= 0 ? '+' : ''}${fmtVal(ideal.ideal, o.unit)}</span>` : ''}</button>`;
    };
    // Best attributes (sheet communautaire, même source/markup que l'add-form, cf. bestAttrsHTML) :
    // dit QUOI cocher avant que l'utilisateur ne devine — « have » suit les chips DÉJÀ cochés ici,
    // pas des stats saisies (aucune riven n'est encore gradée à ce stade). Masqué si l'arme n'a pas
    // d'entrée dans le sheet (repli silencieux, comme le reste de l'enrich).
    const bestHTML = bestAttrsHTML(data.item.riven_meta, data.item.riven_type, new Set(desired.buffs), new Set(desired.curses));
    panel.innerHTML = `
      <div class="rv-gcol">
        <h4>Desired positives</h4>
        <div class="rv-gchips">${opts.filter((o) => !o.noCurse || true).map((o) => chip(o, 'buff')).join('')}</div>
      </div>
      <div class="rv-gcol">
        <h4>Acceptable curse</h4>
        <div class="rv-gchips">${opts.filter((o) => !o.noCurse).map((o) => chip(o, 'curse')).join('')}</div>
      </div>
      ${bestHTML ? `<div class="rv-best rv-gbest">${bestHTML}</div>` : ''}
      <div class="rv-gsummary">
        ${(data.ideal && data.ideal.length) ? `<div class="rv-gideal-list"><span class="rv-gideal-h">Godroll (best possible on this disposition)</span>${data.ideal.map((x) => `<span class="rv-gline${x.isCurse ? ' is-curse' : ''}">${esc(x.name)} <b>${x.ideal >= 0 ? '+' : ''}${fmtVal(x.ideal, x.unit)}</b></span>`).join('')}</div>` : '<span class="hint">Pick the stats you want to see the ideal roll.</span>'}
        <button class="btn primary rv-gfill">Grade a matching riven →</button>
      </div>`;
    panel.querySelectorAll('.rv-gchip').forEach((b) => b.onclick = async () => {
      const { tag, kind } = b.dataset;
      const arr = desired[keyOf(kind)];
      const idx = arr.indexOf(tag);
      if (idx >= 0) arr.splice(idx, 1); else { if (arr.length >= 4) return toast('Up to 4 stats.'); arr.push(tag); }
      const res = await api(`/api/rivens/target/${data.item.id}`, { method: 'PUT', body: { buffs: desired.buffs, curses: desired.curses } }).catch(() => null);
      if (res) { data.ideal = res.ideal; data.desired = res.desired; }
      draw();
    });
    panel.querySelector('.rv-gfill').onclick = () => {
      const w = rvDisp.find((x) => x.id === data.item.id);
      openForm();
      // pré-remplit l'arme + les stats désirées à leur valeur idéale (point de départ à ajuster).
      // `item_id`/`modular_part_id` : mutuellement exclusifs (arme catalogue vs Chamber/Strike de
    // Kitgun/Zaw, cf. dispKey) — toujours réinitialiser LES DEUX, sinon changer d'arme APRÈS avoir
    // choisi un Kitgun laisserait un `modular_part_id` fantôme (ou l'inverse).
    Object.assign(fst, { item_id: w.id ?? null, modular_part_id: w.modular_part_id ?? null, riven_type: w.riven_type, type_label: w.type_label, weapon_name: w.name, image_name: w.image_name, disposition: w.disposition, disposition_tier: w.disposition_tier, riven_meta: w.riven_meta || null });
      fst.stats = (data.ideal || []).map((x) => ({ tag: x.tag, value: Math.round(x.ideal * 10) / 10, curse: !!x.isCurse }));
      renderPick(); renderStatEditor(); renderPreview();
    };
  };
  draw();
}
