// duviri.mjs — onglet Duviri : carte interactive (pan/zoom) + Spirale des humeurs live.
// FEUILLE : n'importe que core.mjs (jamais app.js ni une autre feuille).
//
// Données : `GET /api/duviri` → { map, spiral }. La carte vient de `meta.duviri_map` (page de
// données `Map:Duviri` du wiki, normalisée par src/duviri-map.mjs à l'enrich) ; l'humeur vient
// du même cache de cycles que l'onglet Alerts. Le suivi de collection (fragments, somachords,
// tablettes Zariman) est authentifié : `GET /api/duviri/progress`, `PUT /api/duviri/marker/:key`.
//
// Deux partis pris de rendu :
//   - Les marqueurs sont positionnés en POURCENTAGE du plateau (le serveur les convertit depuis
//     les coordonnées du wiki), donc indépendants de la taille d'image servie et du zoom.
//   - Le zoom est une transformation CSS unique sur le plateau + une variable `--dv-z` que les
//     marqueurs contre-appliquent : ils gardent leur taille à l'écran sans qu'on touche à 470
//     éléments à chaque cran de molette.

import { $, $$, esc, api, toast, IMG_BASE, WIKI_BASE, debounce } from './core.mjs';

// ---------- Humeurs de la Spirale ----------
// Ordre in-game (cycle ORDONNÉ à 5 états, pas une bascule) : le serveur renvoie l'état courant,
// l'ordre donne le suivant. La teinte n'est pas décorative — à Duviri le monde entier se recolore
// avec l'humeur, et c'est elle qui pilote quelles ressources poussent.
const MOOD_ORDER = ['joy', 'anger', 'envy', 'sorrow', 'fear'];
const MOODS = {
  joy:    { label: 'Joy',    color: '#e0b45a', glyph: '✦' },
  anger:  { label: 'Anger',  color: '#c85440', glyph: '▲' },
  envy:   { label: 'Envy',   color: '#6aa860', glyph: '◆' },
  sorrow: { label: 'Sorrow', color: '#5588b0', glyph: '▾' },
  fear:   { label: 'Fear',   color: '#9070b8', glyph: '◈' },
};

// Symboles curatés par catégorie (2026-08-28, demandé « jamais d'images, un symbole différent
// par ressource, en légende comme sur la carte ») : le `symbol` du wiki est incohérent (souvent
// vide, parfois un chiffre/lettre sans rapport — ex. Eevani="1", Silphsela="A", copiés tels quels
// depuis la donnée brute) et TOUTES les catégories de farm (Ueymag, Tasoma…) en sont dépourvues.
// Reprend le vocabulaire de glyphes abstraits déjà établi dans l'app (cf. MOODS ci-dessus) plutôt
// que des émojis figuratifs — silhouettes volontairement DIFFÉRENTES entre elles (cercle plein/
// creux, carré, triangles, croix, étoile, hexagone) pour rester distinguables à 16-22px même sans
// lire le nom, en plus de la couleur de catégorie déjà unique. N'écrase QUE les catégories sans
// symbole exploitable ; les autres (fragments A-J, emoji du wiki déjà distincts) gardent le leur.
// Glyphes ✦▲◆▾◈ RÉSERVÉS aux humeurs de la Spirale (MOODS ci-dessus) — jamais réutilisés ici.
const CATEGORY_SYMBOL = {
  ueymag: '●',
  tasoma: '▲', // en 2 variantes en jeu (Extract/Spore) → un seul marqueur de carte, un seul glyphe
  eevani: '✳',
  connla_sprout: '✤',
  yao_shrub: '▶',
  silphsela: '✚',
  dracroot: '▽',
  kovnik: '⬡',
  saggen_pearl: '○',
  shop: '❖',      // Acrithis
  somachord: '♪',
  1: '▤',          // Zariman Tablets (id numérique brut du wiki)
  // Le wiki fournit un émoji couleur (🐟🦉🎶🐐🤖) pour ces 5 — HORS de la plage BMP standard
  // (U+1F3xx+), qui casse en tofu (carré vide) sans police d'émoji dédiée installée (vérifié :
  // absente de ce harnais Chromium headless, un risque réel pour un déploiement minimal aussi).
  // Remplacés par des glyphes Dingbats/Symboles divers (BMP, universellement supportés comme
  // texte) — cohérent aussi avec l'aspect « glyphe abstrait » du reste de l'app.
  fishing: '♓',
  puzzle: '◨',
  puzzle_coop: '◧',
  shawzin: '♫',
  herding: '⚹',
  npc: '◉',
};
// `CATEGORY_SYMBOL` d'abord (curation ci-dessus), sinon le `symbol` du wiki (fragments A-J, emoji
// déjà distincts type 🦉🐟), sinon un losange neutre — jamais un marqueur vide.
function catSymbol(c) { return CATEGORY_SYMBOL[c.id] || c.symbol || '◆'; }

const LS_HIDDEN = 'wf_dv_hidden';   // catégories décochées
const LS_MOODONLY = 'wf_dv_moodonly'; // « ce qui pousse maintenant » seulement

// État du module (rechargé à chaque ouverture d'onglet, gardé entre deux rendus).
let data = null;            // { map, spiral }
let collected = new Set();  // clés de marqueurs ramassés
let hidden = new Set();     // catégories masquées
let moodOnly = false;
let query = '';
let selected = null;        // clé du marqueur ouvert dans le panneau
let markerEls = new Map();  // clé → élément DOM
let timer = null;
let lastExpiryReload = 0;   // throttle anti-boucle du refetch sur expiry (cf. startTimer)

// Vue : translation en pixels + facteur de zoom sur le plateau.
const view = { x: 0, y: 0, z: 1, side: 0 };
const MIN_Z = 1;
const MAX_Z = 8;
// Le fond arrive en 2048px (léger, premier rendu) ; au premier zoom appuyé on tire la vignette
// 3000px (4,9 Mo) et on l'échange une fois CHARGÉE (jamais avant : un src remplacé à chaud
// blanchit le plateau le temps du téléchargement).
const HIRES_Z = 1.8;
let hiresAsked = false;

function readSet(key) {
  try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); } catch { return new Set(); }
}

// ---------- Chargement ----------
export async function loadDuviri() {
  const wrap = $('#duviriContainer');
  if (!wrap) return;
  hidden = readSet(LS_HIDDEN);
  moodOnly = localStorage.getItem(LS_MOODONLY) === '1';
  if (!data) wrap.innerHTML = '<p class="empty">Loading Duviri…</p>';
  try {
    data = await api('/api/duviri');
  } catch (e) {
    wrap.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
    return;
  }
  // Le suivi de collection est personnel : un échec ne doit pas emporter la carte, qui est
  // publique. `fetch` brut plutôt qu'`api()` : un 401 y déclencherait le handler global de
  // session expirée (retour à l'écran de connexion) alors qu'ici, sans session, la carte doit
  // simplement s'afficher sans coches.
  collected = new Set();
  try {
    const r = await fetch('/api/duviri/progress', { cache: 'no-store' });
    if (r.ok) collected = new Set((await r.json()).collected || []);
  } catch { /* carte en lecture seule */ }
  render();
}

export function stopDuviriTimer() {
  if (timer) { clearInterval(timer); timer = null; }
}

// ---------- Rendu ----------
function render() {
  const wrap = $('#duviriContainer');
  const map = data?.map;
  if (!map || !map.markers?.length) {
    wrap.innerHTML = '<p class="empty">The Duviri map has not been imported yet. Run the catalogue enrich to pull it from the wiki.</p>';
    return;
  }
  const mood = data.spiral?.state && MOODS[data.spiral.state] ? data.spiral.state : null;
  hiresAsked = false; // le <img> est recréé en 2048px : le prochain zoom appuyé re-tirera la HD.

  wrap.innerHTML = `
    <div class="dv-board" id="dvBoard">
      ${statbarHTML(map, mood)}
      <div class="dv-layout">
        <aside class="dv-side">
          ${spiralHTML(mood)}
          ${railHTML(map)}
        </aside>
        <section class="dv-mapwrap">
          <div class="dv-tools">
            <input type="search" id="dvSearch" class="dv-search" placeholder="Search this map" autocomplete="off">
            <label class="switch energy dv-check"><input type="checkbox" id="dvMoodOnly"${moodOnly ? ' checked' : ''}><span></span> Growing now</label>
            <div class="dv-zoom">
              <span class="mkuva-steps">
                <button type="button" class="mkuva-step" id="dvZoomOut" data-op="minus" aria-label="Zoom out"></button>
                <button type="button" class="mkuva-step" id="dvZoomIn" data-op="plus" aria-label="Zoom in"></button>
              </span>
              <button type="button" class="btn small ghost" id="dvReset">Reset view</button>
            </div>
          </div>
          <div class="dv-map" id="dvMap">
            <div class="dv-canvas" id="dvCanvas">
              <img class="dv-img" id="dvImg" alt="Map of Duviri" draggable="false"
                   src="${esc(IMG_BASE + encodeURIComponent(map.imageFile || map.image || ''))}">
              <div class="dv-markers" id="dvMarkers"></div>
            </div>
            <div class="dv-pop" id="dvPop" hidden></div>
            <p class="dv-hint">Drag to pan · scroll to zoom · click a marker for details</p>
          </div>
        </section>
      </div>
    </div>`;

  // Teinte de l'humeur : une seule variable, portée par le board — elle irrigue le cadran, le
  // cadre de la carte et le halo des points disponibles maintenant.
  const board = $('#dvBoard');
  board.style.setProperty('--mood', mood ? MOODS[mood].color : 'var(--energy)');

  buildMarkers(map);
  wireMap();
  wireRail();
  wireTools();
  applyFilters();
  fitView();
  startTimer();
}

// Les glyphes de police (✦▲◆▾◈) n'ont jamais donné une taille/forme cohérente ni un centrage
// fiable, quelle que soit la technique essayée (dominant-baseline, bbox-centrage, correction de
// centroïde) : ce sont 5 caractères Unicode de familles DIFFÉRENTES (Dingbats vs Formes
// Géométriques), dessinés par la police avec des poids/proportions qui ne se répondent pas entre
// eux — aucun recentrage a posteriori ne peut réparer une incohérence DE DESSIN. Remplacés par 5
// formes DESSINÉES ici, dans le MÊME gabarit (rayon `s` proportionnel au cercle qui les porte) et
// TOUTES à symétrie de rotation (triangle équilatéral, losange, étoile 4 branches) — pour une
// forme à symétrie de rotation d'ordre ≥2 autour d'un point, ce point EST son centre de masse par
// construction géométrique (résultat général, pas une approximation) : aucune mesure ni correction
// après coup n'est nécessaire, le centrage et la taille sont exacts dès l'écriture des coordonnées.
function moodGlyphSVG(mood, cx, cy, r, color) {
  const s = r * 0.5; // rayon du symbole = moitié du rayon du cercle, identique pour les 5 humeurs
  const pt = (deg, rad) => {
    const a = (deg * Math.PI) / 180;
    return [cx + rad * Math.sin(a), cy - rad * Math.cos(a)]; // 0° = plein haut, sens horaire
  };
  const poly = (pts) => pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  if (mood === 'anger') { // triangle équilatéral pointe en haut
    return `<polygon points="${poly([pt(0, s), pt(120, s), pt(240, s)])}" fill="${color}"/>`;
  }
  if (mood === 'sorrow') { // triangle équilatéral pointe en bas
    return `<polygon points="${poly([pt(180, s), pt(60, s), pt(300, s)])}" fill="${color}"/>`;
  }
  if (mood === 'envy') { // losange plein
    return `<polygon points="${poly([pt(0, s), pt(90, s), pt(180, s), pt(270, s)])}" fill="${color}"/>`;
  }
  if (mood === 'fear') { // losange creux + petit losange plein concentrique (◈)
    const outer = poly([pt(0, s), pt(90, s), pt(180, s), pt(270, s)]);
    const inner = poly([pt(0, s * 0.42), pt(90, s * 0.42), pt(180, s * 0.42), pt(270, s * 0.42)]);
    return `<polygon points="${outer}" fill="none" stroke="${color}" stroke-width="${(s * 0.16).toFixed(2)}"/>`
      + `<polygon points="${inner}" fill="${color}"/>`;
  }
  // joy : étoile à 4 branches (rayons externe/interne alternés tous les 45°)
  const inner = s * 0.38;
  const pts = [];
  for (let i = 0; i < 8; i++) pts.push(pt(i * 45, i % 2 === 0 ? s : inner));
  return `<polygon points="${poly(pts)}" fill="${color}"/>`;
}

// Compteurs : collection, points affichés, humeur courante et temps restant.
function statbarHTML(map, mood) {
  const total = map.collectibleTotal || 0;
  const got = countCollected(map);
  const m = mood ? MOODS[mood] : null;
  return `
    <div class="statbar">
      <div class="stat owned"><div class="n">${got}<span class="dv-of">/${total}</span></div><div class="l">Collectibles found</div></div>
      <div class="stat"><div class="n" id="dvShown">${map.markers.length}</div><div class="l">Points on screen</div></div>
      <div class="stat dv-stat-mood"><div class="n" id="dvMoodName">${m ? esc(m.label) : '—'}</div><div class="l">Current spiral</div></div>
      <div class="stat"><div class="n dv-countdown" id="dvNext" data-expiry="${data.spiral?.expiry ? esc(data.spiral.expiry) : ''}">—</div><div class="l">Next mood in</div></div>
    </div>`;
}

function countCollected(map) {
  const catSet = new Set(map.categories.filter((c) => c.collectible).map((c) => c.id));
  let n = 0;
  for (const mk of map.markers) if (catSet.has(mk.cat) && collected.has(mk.key)) n++;
  return n;
}

// SIGNATURE de l'onglet : le cadran de la Spirale. Les 5 humeurs sur un anneau, dans l'ordre du
// cycle, l'humeur courante allumée et reliée à la suivante — la Spirale de Duviri est un cycle,
// pas une bascule, et c'est ce que la forme doit dire. Chaque humeur garde sa teinte : le joueur
// apprend la couleur autant que le mot.
function spiralHTML(mood) {
  const R = 62, CX = 76, CY = 76;
  const idx = mood ? MOOD_ORDER.indexOf(mood) : -1;
  const pt = (i) => {
    const a = (-90 + i * 72) * Math.PI / 180;
    return [CX + R * Math.cos(a), CY + R * Math.sin(a)];
  };
  const nodes = MOOD_ORDER.map((k, i) => {
    const [x, y] = pt(i);
    const on = i === idx;
    const next = idx >= 0 && i === (idx + 1) % 5;
    const c = MOODS[k].color;
    const r = on ? 15 : 10;
    return `
      <g class="dv-node${on ? ' is-now' : ''}${next ? ' is-next' : ''}" data-mood="${k}">
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${on ? c : 'rgba(20,18,12,.9)'}" stroke="${c}" stroke-width="${on ? 2 : 1.2}"/>
        ${moodGlyphSVG(k, x, y, r, on ? '#0d0c08' : c)}
      </g>`;
  }).join('');
  const ring = MOOD_ORDER.map((_, i) => {
    const [x1, y1] = pt(i); const [x2, y2] = pt((i + 1) % 5);
    const live = idx >= 0 && i === idx;
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
              class="dv-arc${live ? ' is-live' : ''}"/>`;
  }).join('');
  const m = mood ? MOODS[mood] : null;
  return `
    <div class="dv-spiral">
      <h3 class="dv-side-h">The Spiral</h3>
      <svg viewBox="0 0 152 152" class="dv-dial" role="img" aria-label="Duviri mood spiral">
        ${ring}${nodes}
      </svg>
      <p class="dv-spiral-now">${m ? `<span>${esc(m.label)}</span> rules Duviri` : 'Spiral unavailable'}</p>
      <p class="dv-spiral-sub">${m ? `Then ${esc(MOODS[MOOD_ORDER[(MOOD_ORDER.indexOf(mood) + 1) % 5]].label)}` : 'Cycle data could not be reached'}</p>
    </div>`;
}

// Rail des catégories : filtre ET progression. Une catégorie cochable affiche sa fraction et une
// jauge ; les autres, leur nombre de points. Un clic bascule sa visibilité sur la carte.
function railHTML(map) {
  const rows = map.categories.map((c) => {
    const keys = map.markers.filter((mk) => mk.cat === c.id);
    const got = c.collectible ? keys.filter((mk) => collected.has(mk.key)).length : 0;
    const off = hidden.has(c.id);
    const pct = c.collectible && keys.length ? Math.round((got / keys.length) * 100) : 0;
    return `
      <button type="button" class="dv-cat${off ? ' is-off' : ''}${c.collectible ? ' is-coll' : ''}" data-cat="${esc(c.id)}"
              aria-pressed="${off ? 'false' : 'true'}">
        <span class="dv-cat-dot" data-color="${esc(c.color || '#c8a040')}">${esc(catSymbol(c))}</span>
        <span class="dv-cat-body">
          <span class="dv-cat-name">${esc(c.name)}</span>
          ${c.collectible
            ? `<span class="dv-cat-bar"><i data-pct="${pct}"></i></span>`
            : ''}
        </span>
        <span class="dv-cat-n">${c.collectible ? `${got}/${keys.length}` : keys.length}</span>
      </button>`;
  }).join('');
  return `
    <div class="dv-rail">
      <h3 class="dv-side-h">Points of interest</h3>
      <div class="dv-cats" id="dvCats">${rows}</div>
      <div class="dv-rail-foot">
        <button type="button" class="btn small ghost" id="dvAll">Show all</button>
        <button type="button" class="btn small ghost" id="dvNone">Hide all</button>
      </div>
    </div>`;
}

// ---------- Marqueurs ----------
// Construits en DOM (pas en HTML) : position et couleur passent par le CSSOM — la CSP interdit
// tout attribut style="" (cf. règles du projet).
function buildMarkers(map) {
  const layer = $('#dvMarkers');
  markerEls = new Map();
  const catById = new Map(map.categories.map((c) => [c.id, c]));
  const frag = document.createDocumentFragment();
  for (const mk of map.markers) {
    const cat = catById.get(mk.cat);
    if (!cat) continue;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'dv-mk' + (cat.collectible ? ' is-coll' : '') + (collected.has(mk.key) ? ' is-found' : '');
    el.dataset.key = mk.key;
    el.dataset.cat = mk.cat;
    el.title = mk.title;
    el.style.left = mk.x + '%';
    el.style.top = mk.y + '%';
    el.style.setProperty('--mk', cat.color || 'var(--energy)');
    el.textContent = catSymbol(cat);
    frag.append(el);
    markerEls.set(mk.key, el);
  }
  layer.replaceChildren(frag);
  paintBars();
}

// Jauges du rail : largeur posée par CSSOM depuis data-pct (jamais style="" en HTML).
function paintBars() {
  $$('#dvCats .dv-cat-bar i').forEach((i) => { i.style.width = (i.dataset.pct || 0) + '%'; });
  $$('#dvCats .dv-cat-dot').forEach((d) => { d.style.setProperty('--dot', d.dataset.color); });
}

// Filtres : catégorie masquée, humeur du moment, recherche. Un seul passage, classes seulement.
function applyFilters() {
  const map = data.map;
  const mood = data.spiral?.state || null;
  const q = query.trim().toLowerCase();
  let shown = 0;
  for (const mk of map.markers) {
    const el = markerEls.get(mk.key);
    if (!el) continue;
    let ok = !hidden.has(mk.cat);
    if (ok && moodOnly && mk.moods && mood && !mk.moods.includes(mood)) ok = false;
    if (ok && q) ok = mk.title.toLowerCase().includes(q) || (mk.desc || '').toLowerCase().includes(q);
    el.classList.toggle('is-hidden', !ok);
    if (ok) shown++;
  }
  const n = $('#dvShown');
  if (n) n.textContent = shown;
}

// ---------- Pan / zoom ----------
// Plateau carré (la carte du wiki est 1:1), transformé avec origine coin haut-gauche : le zoom
// à la molette garde le point sous le curseur en place (world = (p − T) / z).
function applyView() {
  const canvas = $('#dvCanvas');
  if (!canvas) return;
  canvas.style.width = view.side + 'px';
  canvas.style.height = view.side + 'px';
  canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
  canvas.style.setProperty('--dv-z', view.z);
  // Vue d'ensemble : 470 points à taille pleine se recouvrent et noient la carte. En deçà de
  // ~1,7× ils tombent en pastilles nues (sans pictogramme) — on lit la répartition, pas le détail.
  $('#dvMap')?.classList.toggle('is-far', view.z < 1.7);
  if (view.z >= HIRES_Z) loadHiRes();
}

// Échange le fond contre sa version 3000px, une seule fois, et seulement quand l'image est
// entièrement téléchargée (préchargement hors DOM puis affectation du src : le navigateur ressert
// alors son propre cache, aucun clignotement).
function loadHiRes() {
  if (hiresAsked) return;
  const file = data?.map?.imageFileHi;
  const img = $('#dvImg');
  if (!file || !img) return;
  hiresAsked = true;
  const src = IMG_BASE + encodeURIComponent(file);
  const pre = new Image();
  pre.onload = () => { const el = $('#dvImg'); if (el) el.src = src; };
  pre.src = src;
}

// Garde toujours le plateau en contact avec le cadre : impossible de « perdre » la carte.
function clampView() {
  const vp = $('#dvMap');
  if (!vp) return;
  const w = vp.clientWidth, h = vp.clientHeight;
  const s = view.side * view.z;
  const margin = Math.min(w, h) * 0.25;
  view.x = Math.min(w - margin, Math.max(margin - s, view.x));
  view.y = Math.min(h - margin, Math.max(margin - s, view.y));
}

function fitView() {
  const vp = $('#dvMap');
  if (!vp) return;
  view.side = Math.min(vp.clientWidth, vp.clientHeight);
  view.z = 1;
  view.x = (vp.clientWidth - view.side) / 2;
  view.y = (vp.clientHeight - view.side) / 2;
  applyView();
}

function zoomAt(px, py, factor) {
  const z2 = Math.min(MAX_Z, Math.max(MIN_Z, view.z * factor));
  if (z2 === view.z) return;
  const wx = (px - view.x) / view.z;
  const wy = (py - view.y) / view.z;
  view.z = z2;
  view.x = px - wx * z2;
  view.y = py - wy * z2;
  clampView();
  applyView();
}

function wireMap() {
  const vp = $('#dvMap');
  const canvas = $('#dvCanvas');

  // Rafale de molette coalescée à UNE frame (bug réel corrigé, signalé « les icônes sautent
  // pendant le zoom ») : un trackpad envoie des dizaines de `wheel` avant le prochain repaint —
  // appeler zoomAt() à chacun enchaîne écriture (transform) puis lecture de layout (clampView)
  // sans laisser le navigateur peindre entre les deux, et avec 470 marqueurs en contre-échelle
  // `--dv-z` ça se voyait (un cran de retard visible). On accumule facteur+point visé, un seul
  // zoomAt() par frame quel que soit le nombre d'évènements bruts. `.is-zooming` (retiré ~180ms
  // après le dernier cran) rend le plateau à un calque composité le temps de la rafale seulement
  // — crisp au repos, fluide pendant le geste (même parti pris que `.is-dragging`).
  let zoomRaf = null, zoomFactor = 1, zoomPt = null, zoomEndT = null;
  vp.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = vp.getBoundingClientRect();
    zoomPt = [e.clientX - r.left, e.clientY - r.top];
    zoomFactor *= e.deltaY < 0 ? 1.18 : 1 / 1.18;
    vp.classList.add('is-zooming');
    clearTimeout(zoomEndT);
    zoomEndT = setTimeout(() => vp.classList.remove('is-zooming'), 180);
    if (!zoomRaf) {
      zoomRaf = requestAnimationFrame(() => {
        zoomAt(zoomPt[0], zoomPt[1], zoomFactor);
        zoomFactor = 1;
        zoomRaf = null;
      });
    }
  }, { passive: false });

  // Pan à la souris comme au doigt (pointer events) ; un déplacement franc annule le clic pour
  // ne pas ouvrir un marqueur en fin de glissé. Même coalescence par frame que la molette.
  let drag = null;
  let panRaf = null, panDX = 0, panDY = 0;
  vp.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.dv-pop')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    vp.setPointerCapture(e.pointerId);
    vp.classList.add('is-dragging');
  });
  vp.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = e.clientX; drag.y = e.clientY;
    panDX += dx; panDY += dy;
    if (!panRaf) {
      panRaf = requestAnimationFrame(() => {
        view.x += panDX; view.y += panDY;
        panDX = 0; panDY = 0;
        clampView();
        applyView();
        panRaf = null;
      });
    }
  });
  const endDrag = (e) => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    canvas.dataset.moved = drag.moved > 6 ? '1' : '';
    drag = null;
    vp.classList.remove('is-dragging');
  };
  vp.addEventListener('pointerup', endDrag);
  vp.addEventListener('pointercancel', endDrag);

  canvas.addEventListener('click', (e) => {
    const mk = e.target.closest('.dv-mk');
    if (!mk || canvas.dataset.moved === '1') return;
    openMarker(mk.dataset.key);
  });

  window.addEventListener('resize', debounce(() => { if ($('#dvMap')) { fitView(); } }, 200));
}

function wireRail() {
  $('#dvCats').addEventListener('click', (e) => {
    const b = e.target.closest('.dv-cat');
    if (!b) return;
    const cat = b.dataset.cat;
    if (hidden.has(cat)) hidden.delete(cat); else hidden.add(cat);
    localStorage.setItem(LS_HIDDEN, JSON.stringify([...hidden]));
    b.classList.toggle('is-off', hidden.has(cat));
    b.setAttribute('aria-pressed', hidden.has(cat) ? 'false' : 'true');
    applyFilters();
  });
  const setAll = (off) => {
    hidden = off ? new Set(data.map.categories.map((c) => c.id)) : new Set();
    localStorage.setItem(LS_HIDDEN, JSON.stringify([...hidden]));
    $$('#dvCats .dv-cat').forEach((b) => {
      b.classList.toggle('is-off', off);
      b.setAttribute('aria-pressed', off ? 'false' : 'true');
    });
    applyFilters();
  };
  $('#dvAll').addEventListener('click', () => setAll(false));
  $('#dvNone').addEventListener('click', () => setAll(true));
}

function wireTools() {
  const s = $('#dvSearch');
  s.addEventListener('input', debounce(() => { query = s.value; applyFilters(); }, 150));
  $('#dvMoodOnly').addEventListener('change', (e) => {
    moodOnly = e.target.checked;
    localStorage.setItem(LS_MOODONLY, moodOnly ? '1' : '0');
    applyFilters();
  });
  const vpCenter = () => {
    const vp = $('#dvMap');
    return [vp.clientWidth / 2, vp.clientHeight / 2];
  };
  $('#dvZoomIn').addEventListener('click', () => zoomAt(...vpCenter(), 1.4));
  $('#dvZoomOut').addEventListener('click', () => zoomAt(...vpCenter(), 1 / 1.4));
  $('#dvReset').addEventListener('click', () => { fitView(); closePop(); });
}

// ---------- Panneau de détail ----------
function markerByKey(key) {
  return data.map.markers.find((m) => m.key === key) || null;
}

function openMarker(key) {
  const mk = markerByKey(key);
  if (!mk) return;
  const cat = data.map.categories.find((c) => c.id === mk.cat);
  const pop = $('#dvPop');
  selected = key;
  const isColl = !!cat?.collectible;
  const got = collected.has(key);
  const moodLine = mk.moods
    ? `<p class="dv-pop-mood">Grows during ${mk.moods.map((m) => esc(MOODS[m]?.label || m)).join(', ')}</p>`
    : '';
  pop.innerHTML = `
    <button type="button" class="dv-pop-x" id="dvPopX" aria-label="Close">✕</button>
    <p class="dv-pop-cat">${esc(cat?.name || mk.cat)}</p>
    <h4 class="dv-pop-t">${esc(mk.title)}</h4>
    ${mk.desc ? `<p class="dv-pop-d">${esc(mk.desc)}</p>` : ''}
    ${moodLine}
    ${mk.img ? `<img class="dv-pop-img" src="${esc(IMG_BASE + encodeURIComponent(mk.img))}" alt="In-game view of ${esc(mk.title)}" loading="lazy">` : ''}
    <div class="dv-pop-foot">
      ${isColl ? `<button type="button" class="btn small${got ? ' ghost' : ''}" id="dvFound">${got ? 'Found — undo' : 'Mark as found'}</button>` : ''}
      ${mk.wiki ? `<a class="dv-pop-wiki" href="${esc(WIKI_BASE + encodeURIComponent(mk.wiki.replace(/\s/g, '_')))}" target="_blank" rel="noopener">Wiki ↗</a>` : ''}
    </div>`;
  pop.hidden = false;
  $('#dvPopX').addEventListener('click', closePop);
  const f = $('#dvFound');
  if (f) f.addEventListener('click', () => toggleFound(key));
  for (const [k, el] of markerEls) el.classList.toggle('is-sel', k === key);
}

function closePop() {
  const pop = $('#dvPop');
  if (pop) { pop.hidden = true; pop.innerHTML = ''; }
  selected = null;
  for (const el of markerEls.values()) el.classList.remove('is-sel');
}

async function toggleFound(key) {
  const want = !collected.has(key);
  // Optimiste : la carte réagit au clic, on remet en état si le serveur refuse.
  if (want) collected.add(key); else collected.delete(key);
  markerEls.get(key)?.classList.toggle('is-found', want);
  refreshCounts();
  if (selected === key) openMarker(key);
  try {
    await api(`/api/duviri/marker/${encodeURIComponent(key)}`, { method: 'PUT', body: { collected: want } });
  } catch (e) {
    if (want) collected.delete(key); else collected.add(key);
    markerEls.get(key)?.classList.toggle('is-found', !want);
    refreshCounts();
    if (selected === key) openMarker(key);
    toast(e.message);
  }
}

// Met à jour les compteurs sans reconstruire la carte (le rendu complet perdrait la vue).
function refreshCounts() {
  const map = data.map;
  // Portée AU BOARD : les vues des autres onglets restent dans le DOM (masquées), et plusieurs
  // ont un `.stat.owned` — un sélecteur global mettait à jour le compteur de l'Arsenal (bug vécu).
  const stat = $('#dvBoard .stat.owned .n');
  if (stat) stat.innerHTML = `${countCollected(map)}<span class="dv-of">/${map.collectibleTotal || 0}</span>`;
  for (const c of map.categories) {
    if (!c.collectible) continue;
    const btn = $(`#dvCats .dv-cat[data-cat="${CSS.escape(c.id)}"]`);
    if (!btn) continue;
    const keys = map.markers.filter((mk) => mk.cat === c.id);
    const got = keys.filter((mk) => collected.has(mk.key)).length;
    btn.querySelector('.dv-cat-n').textContent = `${got}/${keys.length}`;
    const bar = btn.querySelector('.dv-cat-bar i');
    if (bar) bar.style.width = (keys.length ? Math.round((got / keys.length) * 100) : 0) + '%';
  }
}

// ---------- Compte à rebours de l'humeur ----------
// L'humeur tourne toutes les 2 h. À l'expiration on refetch (le serveur a l'état suivant) plutôt
// que de deviner côté client : la Spirale garde ainsi une seule source de vérité.
// Bug réel corrigé (signalé « tous les éléments interactifs clignotent ») : si l'expiry renvoyée
// par le serveur est DÉJÀ périmée (glitch amont warframestat resté bloqué sur une valeur passée —
// vérifié en direct, 3 requêtes de suite renvoient EXACTEMENT la même expiry périmée), `loadDuviri()`
// re-render la carte ENTIÈRE (légende + marqueurs + boutons), `startTimer()` relance `tick()`
// AUSSITÔT, qui revoit `left<=0` avec la même valeur périmée → reload → boucle serrée = flash continu
// de toute la page. Throttle : un refetch sur expiry au plus 1 fois toutes les 15 s, jamais en rafale.
function startTimer() {
  stopDuviriTimer();
  const tick = () => {
    const el = $('#dvNext');
    if (!el) return stopDuviriTimer();
    // `expiry` du cycle = timestamp en millisecondes (même forme que les cartes d'Alerts).
    const exp = +el.dataset.expiry || 0;
    if (!exp) { el.textContent = '—'; return; }
    const left = exp - Date.now();
    if (left <= 0) {
      el.textContent = 'now';
      const now = Date.now();
      if (now - lastExpiryReload > 15000) { lastExpiryReload = now; loadDuviri(); }
      return;
    }
    const h = Math.floor(left / 3600000);
    const m = Math.floor((left % 3600000) / 60000);
    const s = Math.floor((left % 60000) / 1000);
    el.textContent = h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s).padStart(2, '0')}s`;
  };
  tick();
  timer = setInterval(tick, 1000);
}
