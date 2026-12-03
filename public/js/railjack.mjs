// Généré par découpage de app.js (cf. CLAUDE.md « Architecture front »).
import {
  $, esc, api, toast, modDrain, polarityCost, auraBonus, POLARITIES, POLARITY_ICON, polarityImg,
  // Tuile de rack + carte de mod de l'ARSENAL, partagées : le Plexus est un build, il doit se
  // lire ET se peupler comme les autres (rack = plaque compacte, picker = carte complète). Elles
  // vivent dans core.mjs — cette feuille ne peut pas importer app.js. `family` leur est passée en
  // donnée : toujours null ici (aucun mod Plexus n'a de famille de cadre — vérifié).
  modTileHTML, wireCardArt, modCardHTML, modTileCost, confirmDialog, IMG_BASE, initials, imgTile,
} from './core.mjs';

// ============ RAILJACK ============
// Vue « console tactique » : un schéma top-down du vaisseau (SVG inline) avec des
// stations cliquables (armements + équipage) qui ouvrent un éditeur dans le panneau de
// droite. Composants de coque et rack Plexus en dessous. Tout est sauvegardé par compte
// (PUT /api/railjack, validé serveur via cleanRailjack). Accent cyan « hologramme » propre
// à cette page.
//
// GRAMMAIRE DE LA PAGE : le panneau de droite est l'ÉDITEUR DE TOUT. On sélectionne une
// station (armement, équipage), un système ou un slot du Plexus, et le panneau devient son
// éditeur. Pas de modale : les pickers du build creator ont leur guerre de z-index
// (cf. CLAUDE.md), celui du Plexus n'en a pas besoin — il tient dans le panneau.
let rjCatalog = null;
let rjConfig = null;
// Panneau de stats du vaisseau (2026-09-07, demandé) — calculé SERVEUR (src/railjack-stats.mjs,
// a besoin des tables rj_component), la feuille ne fait que le mettre en forme. Recalculé côté
// serveur à chaque GET/PUT ; le front se contente de reprendre `data.shipStats` sans jamais
// recalculer lui-même (évite de porter une 2e copie de la formule de roll de composant).
let rjShipStats = null;
// Armes Primary/Secondary/Melee possédées, pour le picker d'arme personnelle d'équipage
// (2026-09-07, demandé « leurs armes ») — PAS dans `rjCatalog` (mémoïsé serveur, partagé entre
// tous les joueurs) : la possession, elle, est propre à chaque compte, resynchronisée à chaque
// GET/PUT (cf. routes/railjack.mjs).
let rjCrewWeaponOptions = [];
let rjSelected = null;        // {type:'arm'|'comp'|'plexus', key} | {type:'crew', idx} | null
let rjSaveT = null;
const rjNodeEls = {};         // id station ('arm:turret','crew:0'…) → bouton sur le schéma
const rjCompEls = {};         // clé composant → carte système
const RJ_CYAN = '#5fd0e0';

// Stations posées sur le schéma (positions en % du cadre, calées sur le viewBox 300×460).
// Chaque station est CENTRÉE sur un point de la coque (elle « tient » sur le vaisseau) et
// occupe une BANDE VERTICALE distincte (≥ ~11 % d'écart) : deux pastilles ne partagent jamais
// la même ligne, donc aucune ne peut en chevaucher une autre, même avec un nom d'équipage long
// (le nom reste borné par CSS + ellipse). C'est ce qui remplace l'ancrage latéral précédent.
// Poste latéral du Gunner (2026-09-07, demandé « n'oublie pas la turret manquante… celle du
// gunner » puis re-précisé « les 2 tourelles passagers doivent être et sont les mêmes à
// l'utilisation » — UN SEUL poste `gunnerTurret`, pas 2, cf. src/railjack.mjs) : posé sur un des
// AILERONS du schéma (`.rj-fins`, déjà dessinés de part et d'autre de la coque) plutôt que sur la
// coque centrale — c'est visuellement l'endroit du vaisseau qui correspond à un poste LATÉRAL,
// contrairement au Nose Turret/Ordnance/Artillerie qui vivent tous sur l'axe central (x:50).
const RJ_NODES = [
  { id: 'arm:artillery', type: 'arm', key: 'artillery', x: 50, y: 7 },
  { id: 'arm:turret', type: 'arm', key: 'turret', x: 50, y: 19 },
  { id: 'crew:0', type: 'crew', idx: 0, x: 38, y: 31 },
  { id: 'arm:gunnerTurret', type: 'arm', key: 'gunnerTurret', x: 78, y: 46 },
  { id: 'arm:ordnance', type: 'arm', key: 'ordnance', x: 50, y: 58 },
  { id: 'crew:1', type: 'crew', idx: 1, x: 58, y: 70 },
  { id: 'crew:2', type: 'crew', idx: 2, x: 50, y: 85 },
];
const RJ_ROMAN = ['I', 'II', 'III', 'IV', 'V'];

async function loadRailjack() {
  // Déjà chargé : les deux panneaux sont dans le DOM (la sous-nav ne fait que les montrer) et
  // `rjConfig` fait foi localement (chaque modification est PUT dès la frappe). Re-fetcher à
  // chaque bascule Ship↔Plexus coûterait 155 Ko et effacerait la sélection en cours.
  if (rjCatalog && rjConfig && $('#rjStage')) return;
  try {
    const data = await api('/api/railjack');
    rjCatalog = data.catalog;
    rjConfig = data.config;
    rjCrewWeaponOptions = data.crewWeaponOptions || [];
    rjShipStats = data.shipStats || null;
    renderRailjack();
  } catch (e) {
    $('#railjackContainer').innerHTML = `<p class="empty">Couldn't load your Railjack. ${esc(e.message)}</p>`;
  }
}

// Accès config (toujours bien formée côté serveur, mais on reste défensif).
const rjArm = (key) => (rjConfig.armaments && rjConfig.armaments[key]) || null;
const rjComp = (key) => (rjConfig.components && rjConfig.components[key]) || null;
const rjCrew = (idx) => (rjConfig.crew && rjConfig.crew[idx]) || null;
const rjRole = (k) => rjCatalog.roles.find((r) => r.key === k) || null;
const rjTrait = (k) => rjCatalog.traits.find((t) => t.key === k) || null;
const rjPlexus = () => (rjConfig.plexus ||= { mods: {}, polarities: {} });
const rjEmptyComp = () => Object.fromEntries(rjCatalog.competencies.map((c) => [c.key, 0]));
const rjCompSum = (comp) => rjCatalog.competencies.reduce((s, c) => s + (comp?.[c.key] || 0), 0);
// Un membre est « posté » s'il a un nom, un rôle, un trait, au moins un point ou une arme
// personnelle (= règle serveur cleanCrew). Évite qu'un slot vidé (nom effacé) reste visuellement
// « rempli » avant rechargement.
const rjCrewFilled = (c) => !!(c && (c.name || c.role || c.trait || rjCompSum(c.comp) > 0 || c.weaponItemId));

// ---------- Catalogue : ce qui EXISTE se lit dans les lignes servies ----------
// La disponibilité (quelle maison fabrique quoi, jusqu'à quel MK) n'est pas ré-encodée ici :
// elle se DÉDUIT des variantes réellement servies par /api/railjack. Une seule vérité (la base,
// remplie du wiki), donc pas de règle front à re-synchroniser à chaque ajout du jeu.
// Postes latéraux du Gunner (poolKey) : aucune ligne catalogue à leur propre nom, elles
// interrogent celles du slot canonique dont elles partagent le catalogue (cf. src/railjack.mjs).
const rjArmPoolKey = (slotKey) => rjCatalog.armSlots.find((s) => s.key === slotKey)?.poolKey || slotKey;
const rjVariants = (slotKey, model) => (rjCatalog.armaments || []).filter((a) => a.arm_slot === rjArmPoolKey(slotKey) && a.family === model);
const rjHousesFor = (slotKey, model) => [...new Set(rjVariants(slotKey, model).map((a) => a.house))];
const rjMksFor = (slotKey, model, house) => rjVariants(slotKey, model).filter((a) => a.house === house).map((a) => a.mk).filter(Boolean);
// La variante concrète correspondant à ce qui est monté ({model,house,mk}) — porte les stats.
function rjArmVariant(slotKey) {
  const v = rjArm(slotKey);
  if (!v) return null;
  return rjVariants(slotKey, v.model).find((a) => a.house === v.house && (a.mk || null) === (v.mk || null)) || null;
}
const rjArmSlot = (key) => rjCatalog.armSlots.find((s) => s.key === key);

// ---------- Sauvegarde (debounce) ----------
function rjSetStatus(state) {
  const el = $('#rjStatus'); if (!el) return;
  el.className = 'rj-status ' + state;
  el.textContent = { saving: 'Saving…', saved: 'All changes saved', error: "Couldn't save — retry" }[state] || '';
}
function rjQueueSave() {
  rjSetStatus('saving');
  clearTimeout(rjSaveT);
  rjSaveT = setTimeout(rjFlushSave, 550);
}
async function rjFlushSave() {
  try {
    const data = await api('/api/railjack', { method: 'PUT', body: rjConfig });
    rjCrewWeaponOptions = data.crewWeaponOptions || rjCrewWeaponOptions;
    rjShipStats = data.shipStats || rjShipStats;
    rjRenderShipStats();
    rjSetStatus('saved');
  } catch (e) { rjSetStatus('error'); toast(e.message); }
}

// ---------- Schéma SVG du vaisseau (top-down, nez vers le haut) ----------
function rjShipMarkup() {
  const hull = 'M150,22 C160,40 166,52 168,72 L178,120 L188,170 C196,196 200,206 198,222 '
    + 'L190,272 L176,320 L170,352 L192,360 L188,426 L160,418 L156,372 L150,384 '
    + 'L144,372 L140,418 L112,426 L108,360 L130,352 L124,320 L110,272 '
    + 'L102,222 C100,206 104,196 112,170 L122,120 L132,72 C134,52 140,40 150,22 Z';
  return `<svg class="rj-ship" viewBox="0 0 300 460" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="rjHull" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#1d2d34"/><stop offset="0.55" stop-color="#13212765"/><stop offset="1" stop-color="#0b1418"/>
      </linearGradient>
      <radialGradient id="rjEngine" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stop-color="#9af0fa"/><stop offset="0.45" stop-color="#5fd0e0"/><stop offset="1" stop-color="#5fd0e000"/>
      </radialGradient>
    </defs>
    <g class="rj-fins">
      <path d="M186,178 L252,236 L182,250 Z" fill="url(#rjHull)" stroke="${RJ_CYAN}" stroke-width="1.1" stroke-opacity="0.5"/>
      <path d="M114,178 L48,236 L118,250 Z" fill="url(#rjHull)" stroke="${RJ_CYAN}" stroke-width="1.1" stroke-opacity="0.5"/>
    </g>
    <path class="rj-hull" d="${hull}" fill="url(#rjHull)" stroke="${RJ_CYAN}" stroke-width="1.6" stroke-linejoin="round"/>
    <g class="rj-panels" stroke="${RJ_CYAN}" stroke-opacity="0.22" fill="none" stroke-width="1">
      <path d="M150,44 L150,360"/>
      <path d="M124,150 L176,150"/><path d="M116,210 L184,210"/><path d="M126,300 L174,300"/>
      <path d="M150,92 m-15,0 a15,19 0 1,0 30,0 a15,19 0 1,0 -30,0"/>
    </g>
    <ellipse class="rj-thruster" cx="126" cy="404" rx="12" ry="16" fill="url(#rjEngine)"/>
    <ellipse class="rj-thruster" cx="174" cy="404" rx="12" ry="16" fill="url(#rjEngine)"/>
  </svg>`;
}

// ---------- Rendu de la vue ----------
function renderRailjack() {
  const cont = $('#railjackContainer');
  for (const k in rjNodeEls) delete rjNodeEls[k];
  for (const k in rjCompEls) delete rjCompEls[k];
  cont.innerHTML = `
    <div class="rj-head">
      <span class="rj-eyebrow">◇ Tactical overview</span>
      <span class="rj-status" id="rjStatus"></span>
      <button type="button" class="btn ghost small rj-export" id="rjExport">⤓ Export config</button>
    </div>
    <div class="rj-console">
      <div class="bstat rj-stats-col" id="rjShipStats"></div>
      <div class="rj-stage" id="rjStage">${rjShipMarkup()}<div class="rj-nodes" id="rjNodes"></div></div>
      <div class="rj-side">
        <aside class="rj-panel" id="rjPanel" aria-live="polite"></aside>
        <div class="rj-systems">
          <div class="rj-systems-head">Ship systems</div>
          <div class="rj-systems-row" id="rjSystems"></div>
        </div>
      </div>
    </div>`;

  // Stations sur le schéma.
  const host = $('#rjNodes');
  RJ_NODES.forEach((n, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rj-node ' + (n.type === 'crew' ? 'rj-crew' : 'rj-arm');
    b.style.left = n.x + '%'; b.style.top = n.y + '%';   // CSSOM (CSP : pas de style inline)
    b.style.setProperty('--i', i);                       // décalage d'allumage (power-on)
    b.addEventListener('click', () => rjSelect(n.type === 'crew' ? { type: 'crew', idx: n.idx } : { type: 'arm', key: n.key }));
    rjNodeEls[n.id] = b;
    host.appendChild(b);
    rjPaintNode(n);
  });

  // Composants de coque (sélectionnent le panneau de droite).
  const sys = $('#rjSystems');
  rjCatalog.compSlots.forEach((slot) => {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = 'rj-sys';
    c.addEventListener('click', () => rjSelect({ type: 'comp', key: slot.key }));
    rjCompEls[slot.key] = c;
    sys.appendChild(c);
    rjPaintComp(slot.key);
  });

  rjRenderPlexus();
  rjRenderShipStats();
  $('#rjExport').addEventListener('click', rjExport);
  rjWireDocClose();

  // Animation d'allumage (sauf si l'utilisateur préfère réduire les animations).
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    requestAnimationFrame(() => $('#rjStage').classList.add('rj-on'));
  } else { $('#rjStage').classList.add('rj-on'); }

  rjRenderPanel();
  rjSetStatus(rjConfigIsEmpty() ? '' : 'saved');
}

function rjConfigIsEmpty() {
  const a = Object.values(rjConfig.armaments).some(Boolean);
  const c = Object.values(rjConfig.components).some(Boolean);
  const cr = rjConfig.crew.some(Boolean);
  const p = Object.keys(rjPlexus().mods).length > 0;
  return !a && !c && !cr && !p;
}

// Met à jour l'aspect d'une station sur le schéma (libellé + état rempli/vide + actif).
function rjPaintNode(n) {
  const el = rjNodeEls[n.id]; if (!el) return;
  let ic, tx, filled, aria;
  if (n.type === 'arm') {
    const slot = rjArmSlot(n.key);
    const v = rjArm(n.key);
    filled = !!v;
    ic = v ? '◆' : '◇';
    tx = v ? v.model : slot.label;
    aria = `${slot.label}: ${v ? rjArmLabel(v) : 'empty'}`;
  } else {
    const v = rjCrew(n.idx);
    const role = v && v.role ? rjRole(v.role) : null;
    filled = rjCrewFilled(v);
    ic = role ? role.code : (v && v.name ? '●' : '＋');
    tx = v && v.name ? v.name : (role ? role.key : `Crew ${RJ_ROMAN[n.idx]}`);
    aria = `Crew ${RJ_ROMAN[n.idx]}: ${filled ? `${role ? role.key : 'unassigned'}${v.name ? ' — ' + v.name : ''}` : 'empty'}`;
  }
  el.classList.toggle('filled', filled);
  el.classList.toggle('active', rjIsSelected(n.type === 'crew' ? { type: 'crew', idx: n.idx } : { type: 'arm', key: n.key }));
  el.title = aria;
  el.setAttribute('aria-label', aria);
  el.innerHTML = `<span class="rj-node-ic">${esc(ic)}</span><span class="rj-node-tx">${esc(tx)}</span>`;
}
// Nom lisible d'un armement monté. L'artillerie n'a ni maison ni palier : « Sigma Tunguska
// Cannon MK null » n'a aucun sens, on n'affiche que son nom.
function rjArmLabel(v) {
  if (!v) return '';
  return v.mk ? `${v.house} ${v.model} MK ${v.mk}` : v.model;
}
function rjPaintComp(key) {
  const el = rjCompEls[key]; if (!el) return;
  const slot = rjCatalog.compSlots.find((s) => s.key === key);
  const v = rjComp(key);
  el.classList.toggle('filled', !!v);
  el.classList.toggle('active', rjIsSelected({ type: 'comp', key }));
  el.innerHTML = `<span class="rj-sys-name">${esc(slot.label)}</span>`
    + (v ? `<span class="rj-sys-val">${esc(v.house)} · MK ${esc(v.mk)}</span>` : `<span class="rj-sys-val off">Not installed</span>`);
}
function rjIsSelected(sel) {
  if (!rjSelected || !sel || rjSelected.type !== sel.type) return false;
  return sel.type === 'crew' ? rjSelected.idx === sel.idx : rjSelected.key === sel.key;
}

// ---------- Sélection d'une station → éditeur dans le panneau ----------
function rjSelect(sel) {
  rjSelected = rjIsSelected(sel) ? null : sel; // re-clic = referme
  rjPaintAll();
  rjRenderPanel();
}
function rjPaintAll() {
  RJ_NODES.forEach(rjPaintNode);
  Object.keys(rjCompEls).forEach(rjPaintComp);
  rjPaintPlexusSlots();
}

// Clic en dehors de l'éditeur (hors d'une station, d'un système, d'un slot Plexus ou du
// panneau) → on referme la sélection et on revient au loadout global. L'écouteur teste
// l'ascendance de la cible : le clic qui SÉLECTIONNE une station bulle aussi jusqu'ici mais
// reste « dans » .rj-node, donc ne déclenche pas de désélection (pas de bidouille de timing).
let rjDocWired = false;
function rjWireDocClose() {
  if (rjDocWired) return;
  rjDocWired = true;
  // Phase de CAPTURE (true) : on évalue la cible AVANT les handlers de contrôle (chips/select),
  // qui reconstruisent le panneau et détacheraient l'élément cliqué — `closest('.rj-panel')`
  // renverrait alors null et provoquerait une désélection à tort. En capture, le DOM est intact.
  document.addEventListener('click', (e) => {
    if (!rjSelected) return;
    if (e.target.closest('.rj-panel, .rj-node, .rj-sys, .mtile, .subnav, .modlb, .cardpeek')) return;
    rjSelect(rjSelected); // désélectionne (toggle off) → rjRenderPanel affiche le résumé
  }, true);
}

// Panneau « Ship stats »/« Battle mod » (2026-09-07, demandé « ajouter une colonne stats comme
// sur le screenshot, même modèle que les colonnes de stats du site ») : réutilise LITTÉRALEMENT
// les classes du readout de build (`.bstat-sec`/`.bstat-sechead`/`.bstat-grid`/`.bstat-row`/
// `.bstat-lab`/`.bstat-val`, cf. public/js/buildstats.mjs) — même grammaire visuelle, zéro CSS
// neuf pour la structure elle-même. `rjShipStats` (calculé serveur, `src/railjack-stats.mjs`)
// n'existe que si `GET /api/railjack` a répondu — jamais rendu avant.
const RJ_SHIP_ROWS = [
  ['health', 'Hull', 0, ''], ['armor', 'Armor', 0, ''], ['shield', 'Shield', 0, ''],
  ['forgeCapacity', 'Forge Capacity', 0, ''], ['engineSpeed', 'Speed', 0, 'm/s'],
  ['engineBoost', 'Boost Speed', 2, 'x'], ['shieldRecharge', 'Shield Recharge', 1, '%/s'],
  ['shieldRechargeDelay', 'Shield Recharge Delay', 1, 's'],
];
const RJ_BATTLE_ROWS = [['strength', 'Strength'], ['duration', 'Duration'], ['range', 'Range']];
// `v` = nombre, OU `{min,max}` quand le roll exact du composant n'est pas connu (posé à la main,
// jamais importé) — jamais un point deviné dans ce 2e cas, la fourchette elle-même est affichée.
function rjStatVal(v, decimals, suffix) {
  if (v == null) return '—';
  const r = (n) => (decimals ? (Math.round(n * 10 ** decimals) / 10 ** decimals) : Math.round(n));
  if (typeof v === 'object') return `${r(v.min)}–${r(v.max)}${suffix}`;
  return `${r(v)}${suffix}`;
}
function rjRenderShipStats() {
  const el = $('#rjShipStats'); if (!el || !rjShipStats) return;
  const shipRows = RJ_SHIP_ROWS.map(([key, label, dec, suffix]) =>
    `<div class="bstat-row"><span class="bstat-lab">${esc(label)}</span><span class="bstat-val">${esc(rjStatVal(rjShipStats.ship[key], dec, suffix))}</span></div>`
  ).join('');
  const battleRows = RJ_BATTLE_ROWS.map(([key, label]) =>
    `<div class="bstat-row"><span class="bstat-lab">${esc(label)}</span><span class="bstat-val">${esc(rjStatVal(rjShipStats.battle[key], 0, '%'))}</span></div>`
  ).join('');
  el.innerHTML = `
    <div class="bstat-sec">
      <div class="bstat-sechead"><span>Railjack</span></div>
      <div class="bstat-grid">${shipRows}</div>
    </div>
    <div class="bstat-sec">
      <div class="bstat-sechead"><span>Battle mod</span></div>
      <div class="bstat-grid">${battleRows}</div>
    </div>`;
}

// Le panneau de droite ne sert plus QUE la console Ship (armement/système/équipage). Le Plexus
// n'a plus de panneau : son picker est un POPUP (modal partagé avec le build creator), comme
// demandé — cf. rjPaintPlexusSlots + les ponts `rj:pick`/`rj:polarity`/`rj:rank` dans app.js.
function rjRenderPanel() {
  const p = $('#rjPanel'); if (!p) return;
  if (!rjSelected || rjSelected.type === 'plexus') rjRenderSummary(p);
  else if (rjSelected.type === 'arm') rjRenderArmEditor(p, rjSelected.key);
  else if (rjSelected.type === 'comp') rjRenderCompEditor(p, rjSelected.key);
  else if (rjSelected.type === 'crew') rjRenderCrewEditor(p, rjSelected.idx);
}

// Panneau par défaut : lecture rapide du chargement. Généralisé pour servir aussi la vue
// read-only d'un profil public (config/catalog d'un autre joueur passés en paramètre) :
// `opts.readonly` ne change que l'invite (« inspecter » au lieu de « éditer »).
function rjRenderSummary(p, config = rjConfig, catalog = rjCatalog, opts = {}) {
  const ro = !!opts.readonly;
  // Test « membre posté » basé sur le catalog passé (pas le global rjCatalog) → le résumé
  // read-only fonctionne même si l'onglet Railjack interactif n'a jamais été ouvert.
  const filled = (c) => !!(c && (c.name || c.role || c.trait || c.weaponItemId || catalog.competencies.reduce((s, k) => s + (c.comp?.[k.key] || 0), 0) > 0));
  const armCount = Object.values(config.armaments).filter(Boolean).length;
  const sysCount = Object.values(config.components).filter(Boolean).length;
  const crewCount = config.crew.filter(filled).length;
  const roster = config.crew.map((c, i) => {
    if (!filled(c)) return `<li class="rj-roster-row off"><span class="rj-roster-slot">${RJ_ROMAN[i]}</span><span>Empty station</span></li>`;
    const role = c.role ? (catalog.roles.find((r) => r.key === c.role) || null) : null;
    const trait = c.trait ? (catalog.traits || []).find((t) => t.key === c.trait) : null;
    // Détail des compétences (et non la somme) : code + 5 pips lus seuls.
    const grid = catalog.competencies.map((comp) => {
      const v = c.comp?.[comp.key] || 0;
      const pips = Array.from({ length: catalog.compMax }, (_, k) => `<span class="rj-mini-pip${k < v ? ' on' : ''}"></span>`).join('');
      return `<span class="rj-mini-comp"><b>${esc(comp.code)}</b><span class="rj-mini-pips">${pips}</span></span>`;
    }).join('');
    // Bonus chiffrés par compétence notée (>0) : libellé + effet du rang « en toutes lettres »
    // (même barème que l'éditeur et l'export) — répond à « +25 % de quoi ? ».
    const bonus = catalog.competencies.filter((comp) => (c.comp?.[comp.key] || 0) > 0).map((comp) => {
      const v = c.comp[comp.key];
      const eff = comp.effects.map((e) => `${e.sign}${e.values[v]}${e.unit} ${e.stat}`).join(' · ');
      return `<li class="rj-roster-bonus"><b>${esc(comp.label)}</b><span>${esc(eff)}</span></li>`;
    }).join('');
    return `<li class="rj-roster-card">
      <div class="rj-roster-top"><span class="rj-roster-slot">${RJ_ROMAN[i]}</span>`
      + `<span class="rj-roster-name">${esc(c.name || 'Unnamed')}</span>`
      + `<span class="rj-roster-role">${role ? esc(role.key) : 'No role'}</span></div>`
      + `<div class="rj-mini-grid">${grid}</div>`
      + (bonus ? `<ul class="rj-roster-bonuses">${bonus}</ul>` : '')
      + (trait ? `<p class="rj-roster-trait">${esc(trait.text)}</p>` : '')
      + (c.weaponItem ? `<p class="rj-roster-weapon">⚔ ${esc(c.weaponItem.name)}</p>` : '') + '</li>';
  }).join('');
  p.className = 'rj-panel';
  p.innerHTML = `
    <div class="rj-panel-default">
      <h3 class="rj-panel-h">Loadout readout</h3>
      <div class="rj-readout">
        <div class="rj-readout-cell"><span class="rj-readout-n">${armCount}<small>/${catalog.armSlots.length}</small></span><span class="rj-readout-l">Armaments</span></div>
        <div class="rj-readout-cell"><span class="rj-readout-n">${crewCount}<small>/3</small></span><span class="rj-readout-l">Crew posted</span></div>
        <div class="rj-readout-cell"><span class="rj-readout-n">${sysCount}<small>/4</small></span><span class="rj-readout-l">Systems</span></div>
      </div>
      <ul class="rj-roster">${roster}</ul>
      <p class="rj-hint">${ro ? 'Select a station to inspect its loadout.' : 'Select a station on the hull to fit a weapon or post a crew member.'}</p>
    </div>`;
}

// Chips réutilisables (maison / MK / rôle / trait).
function rjChipRow(label, opts, current, onPick, cls = '') {
  const row = document.createElement('div');
  row.className = 'rj-chips ' + cls;
  const lab = document.createElement('span'); lab.className = 'rj-chips-lab'; lab.textContent = label;
  row.appendChild(lab);
  const box = document.createElement('div'); box.className = 'rj-chips-box';
  opts.forEach((o) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rj-chip' + (o.key === current ? ' on' : '');
    b.textContent = o.label;
    if (o.title) b.dataset.tip = o.title;
    if (o.disabled) b.disabled = true;
    b.addEventListener('click', () => onPick(o.key));
    box.appendChild(b);
  });
  row.appendChild(box);
  return row;
}

// ---------- Stats d'armement ----------
const rjPct = (v) => (v == null ? '—' : `${(v * 100).toFixed(v * 100 % 1 ? 1 : 0)}%`);
const rjNum = (v, suffix = '') => (v == null ? '—' : `${Math.round(v * 100) / 100}${suffix}`);
// Panneau de stats d'une variante d'armement. Volontairement en NUANCES DE CYAN et non en
// couleurs de type de dégâts : la page est une console mono-accent, y verser 13 teintes de
// dégâts casserait sa lecture. Le TYPE est écrit, la barre ne dit que la proportion.
function rjArmStatsHTML(row) {
  if (!row || !row.stats) return '<p class="rj-hint">No stats on file for this variant.</p>';
  const s = row.stats;
  const a = (s.attacks || [])[0];
  if (!a) return '<p class="rj-hint">No stats on file for this variant.</p>';
  const dmg = Object.entries(a.damage || {}).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
  const total = a.total || dmg.reduce((t, [, v]) => t + v, 0);
  const bars = dmg.map(([type, v]) => `
    <div class="rj-dmg-row">
      <span class="rj-dmg-type">${esc(type)}</span>
      <span class="rj-dmg-bar"><i data-pct="${total ? Math.round(v / total * 100) : 0}"></i></span>
      <span class="rj-dmg-val">${rjNum(v)}</span>
    </div>`).join('');
  const cells = [
    ['Total damage', rjNum(total)],
    ['Crit chance', rjPct(a.crit)],
    ['Crit multiplier', a.critMult == null ? '—' : `${rjNum(a.critMult)}×`],
    ['Status chance', rjPct(a.status)],
    ['Fire rate', rjNum(a.fireRate, '/s')],
    // Une tourelle n'a pas de chargeur : sa jauge est de la CHALEUR, dépensée par tir
    // (`ammoCost`) et dissipée passivement. On garde les mots du jeu.
    [s.ammoType === 'Heat Accretion' ? 'Heat capacity' : 'Magazine', rjNum(s.magazine)],
    [s.ammoType === 'Heat Accretion' ? 'Heat per shot' : 'Ammo per shot', rjNum(a.ammoCost)],
    [s.reloadStyle === 'Regenerate/Cooldown' ? 'Cooldown' : 'Reload', rjNum(s.reload, 's')],
  ].filter(([, v]) => v !== '—');
  const grid = cells.map(([l, v]) => `<div class="rj-stat"><span class="rj-stat-l">${esc(l)}</span><span class="rj-stat-v">${esc(v)}</span></div>`).join('');
  const fo = a.falloff;
  const meta = [
    a.shotType && `${esc(a.shotType)}`,
    s.trigger && `${esc(s.trigger)} trigger`,
    a.multishot > 1 && `${a.multishot}× multishot`,
    // Le falloff dit à quelle distance la tourelle cesse de faire mal : c'est la stat qui
    // décide de la portée utile, elle mérite d'être lisible en clair, pas en JSON.
    fo && `Damage falls off ${rjNum(fo.StartRange)}m → ${rjNum(fo.EndRange)}m (−${Math.round((fo.Reduction || 0) * 100)}%)`,
  ].filter(Boolean);
  return `<div class="rj-stats">
      <div class="rj-dmg">${bars}</div>
      <div class="rj-stat-grid">${grid}</div>
      ${meta.length ? `<p class="rj-stat-meta">${meta.join(' · ')}</p>` : ''}
    </div>`;
}
// Les largeurs de barre viennent de data-pct (CSP : pas de style="" dans l'HTML — CSSOM only).
function rjWireBars(root) {
  root.querySelectorAll('.rj-dmg-bar > i, .rj-range-fill').forEach((el) => {
    el.style.width = (el.dataset.pct || 0) + '%';
    if (el.dataset.left) el.style.marginLeft = el.dataset.left + '%';
  });
}

function rjRenderArmEditor(p, key) {
  const slot = rjArmSlot(key);
  const v = rjArm(key);
  p.className = 'rj-panel rj-edit';
  const opts = `<option value="">— Empty —</option>` + slot.models.map((m) =>
    `<option value="${esc(m.name)}" ${v && v.model === m.name ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  const model = v ? slot.models.find((m) => m.name === v.model) : null;
  p.innerHTML = `
    <div class="rj-edit-head"><span class="rj-edit-kicker">Armament</span>
      <h3 class="rj-panel-h">${esc(slot.label)}</h3>
      <p class="rj-edit-sub">${esc(slot.sub)}</p></div>
    <label class="rj-field"><span class="rj-field-lab">Model</span>
      <select id="rjModelSel">${opts}</select></label>
    <p class="rj-model-desc" id="rjModelDesc">${model ? esc(model.desc) : 'No weapon fitted in this mount.'}</p>
    <div class="rj-house-wrap" id="rjHouseWrap"></div>
    <div id="rjArmStats"></div>`;
  p.querySelector('#rjModelSel').addEventListener('change', (e) => {
    const m = e.target.value;
    if (!m) rjConfig.armaments[key] = null;
    else {
      const cur = rjArm(key) || {};
      // Un changement de modèle peut invalider la maison/le MK montés (le Milati n'existe qu'en
      // Sigma, le Sigma ne monte pas au MK IV) : on retombe sur ce qui existe pour CE modèle
      // plutôt que de garder un couple impossible que le serveur corrigerait dans notre dos.
      const houses = rjHousesFor(key, m);
      const house = houses.includes(cur.house) ? cur.house : houses[0] || 'Sigma';
      const mks = rjMksFor(key, m, house);
      const mk = mks.includes(cur.mk) ? cur.mk : mks[mks.length - 1] || null;
      rjConfig.armaments[key] = { model: m, house, mk };
    }
    rjPaintNode(RJ_NODES.find((n) => n.id === 'arm:' + key));
    rjRenderArmEditor(p, key); // reconstruit (affiche/masque maison+MK + desc + stats)
    rjQueueSave();
  });
  // L'artillerie est fixe (un seul canon, ni maison ni palier) : pas de chips à proposer.
  if (v && !slot.fixed) {
    const wrap = p.querySelector('#rjHouseWrap');
    const houses = rjHousesFor(key, v.model).map((h) => ({
      key: h, label: h, title: (rjCatalog.houses.find((x) => x.key === h) || {}).desc,
    }));
    const mks = rjMksFor(key, v.model, v.house).map((m) => ({ key: m, label: 'MK ' + m }));
    wrap.appendChild(rjChipRow('House', houses, v.house, (h) => {
      // La maison change → le palier monté peut ne plus exister (Sigma n'a pas de MK IV).
      const avail = rjMksFor(key, v.model, h);
      const mk = avail.includes(v.mk) ? v.mk : avail[avail.length - 1] || null;
      rjConfig.armaments[key] = { ...rjArm(key), house: h, mk };
      rjPaintNode(RJ_NODES.find((n) => n.id === 'arm:' + key));
      rjRenderArmEditor(p, key);
      rjQueueSave();
    }));
    if (mks.length > 1) wrap.appendChild(rjChipRow('Tier', mks, v.mk, (m) => {
      rjConfig.armaments[key] = { ...rjArm(key), mk: m };
      rjPaintNode(RJ_NODES.find((n) => n.id === 'arm:' + key));
      rjRenderArmEditor(p, key);
      rjQueueSave();
    }));
    const h = rjCatalog.houses.find((x) => x.key === v.house);
    if (h) { const d = document.createElement('p'); d.className = 'rj-model-desc'; d.textContent = h.desc; wrap.appendChild(d); }
  }
  if (v) {
    const row = rjArmVariant(key);
    const box = p.querySelector('#rjArmStats');
    box.innerHTML = `<div class="rj-stats-head"><span class="rj-field-lab">Stats</span>`
      + (row?.wiki_url ? `<a class="rj-wiki" href="${esc(row.wiki_url)}" target="_blank" rel="noopener">Wiki ↗</a>` : '')
      + `</div>${rjArmStatsHTML(row)}`;
    rjWireBars(box);
  }
}

// ---------- Composants ----------
// Une épave se tire AU HASARD dans une fourchette : la stat d'un composant n'est pas un chiffre
// mais un intervalle. La barre le montre — c'est le fait le plus utile de la page composants
// (« ce que ta pièce PEUT valoir »), et rien d'autre dans l'app ne fonctionne comme ça.
// L'échelle est commune à toutes les maisons d'un même palier pour CETTE stat : les fourchettes
// se comparent donc à l'œil, ce qui est exactement la question qu'on se pose (« quelle maison
// pour mon réacteur ? »).
function rjCompStatsHTML(key, house, mk) {
  const rows = (rjCatalog.components || []).filter((c) => c.comp_slot === key && c.mk === mk);
  const mine = rows.find((c) => c.house === house);
  if (!mine || !mine.stats.length) return '<p class="rj-hint">No stats on file for this tier.</p>';
  // Échelle par stat : le max de toutes les maisons de ce palier (0 → max).
  const scale = new Map();
  for (const r of rows) for (const s of r.stats) {
    const k = (s.group || '') + '|' + s.label;
    scale.set(k, Math.max(scale.get(k) || 0, s.max || 0));
  }
  let group = null, out = '';
  for (const s of mine.stats) {
    if (s.group !== group) { group = s.group; if (group) out += `<div class="rj-range-group">${esc(group)}</div>`; }
    const top = scale.get((s.group || '') + '|' + s.label) || 0;
    const lo = top ? Math.max(0, (s.min || 0) / top * 100) : 0;
    const hi = top ? Math.max(1.5, ((s.max || 0) - (s.min || 0)) / top * 100) : 0;
    out += `<div class="rj-range">
      <span class="rj-range-l">${esc(s.label)}</span>
      <span class="rj-range-track"><i class="rj-range-fill" data-left="${lo.toFixed(1)}" data-pct="${hi.toFixed(1)}"></i></span>
      <span class="rj-range-v">${esc(s.raw)}</span>
    </div>`;
  }
  const traits = mine.traits || [];
  return `<div class="rj-ranges">${out}</div>`
    + (traits.length
      ? `<div class="rj-traits"><span class="rj-field-lab">MK III unique traits</span>
           <p class="rj-hint">A salvaged Mk III rolls ONE of these.</p>
           <ul class="rj-trait-list">${traits.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`
      : '');
}

function rjRenderCompEditor(p, key) {
  const slot = rjCatalog.compSlots.find((s) => s.key === key);
  const v = rjComp(key);
  p.className = 'rj-panel rj-edit';
  p.innerHTML = `
    <div class="rj-edit-head"><span class="rj-edit-kicker">Ship system</span>
      <h3 class="rj-panel-h">${esc(slot.label)}</h3>
      <p class="rj-edit-sub">${esc(slot.sub)}</p></div>
    <div class="rj-house-wrap" id="rjHouseWrap"></div>
    <div id="rjCompStats"></div>
    <div class="rj-edit-foot">${v ? `<button type="button" class="btn ghost small" id="rjCompClear">Remove ${esc(slot.label.toLowerCase())}</button>` : '<span class="rj-hint">Pick a house to install this system.</span>'}</div>`;
  const wrap = p.querySelector('#rjHouseWrap');
  const houses = rjCatalog.houses.map((h) => ({ key: h.key, label: h.key, title: h.desc }));
  // Les composants s'arrêtent au MK III : pas de MK IV côté coque (vérifié wiki).
  const mks = rjCatalog.compMks.map((m) => ({ key: m, label: 'MK ' + m }));
  const patch = (obj) => {
    rjConfig.components[key] = { house: 'Sigma', mk: 'III', ...rjComp(key), ...obj };
    rjPaintComp(key);
    rjRenderCompEditor(p, key);
    rjQueueSave();
  };
  wrap.appendChild(rjChipRow('House', houses, v ? v.house : null, (h) => patch({ house: h })));
  wrap.appendChild(rjChipRow('Tier', mks, v ? v.mk : null, (m) => patch({ mk: m })));
  if (v) {
    const h = rjCatalog.houses.find((x) => x.key === v.house);
    if (h) { const d = document.createElement('p'); d.className = 'rj-model-desc'; d.textContent = h.desc; wrap.appendChild(d); }
    const box = p.querySelector('#rjCompStats');
    box.innerHTML = `<div class="rj-stats-head"><span class="rj-field-lab">Roll range</span></div>${rjCompStatsHTML(key, v.house, v.mk)}`;
    rjWireBars(box);
  }
  const clr = p.querySelector('#rjCompClear');
  if (clr) clr.addEventListener('click', () => { rjConfig.components[key] = null; rjPaintComp(key); rjRenderCompEditor(p, key); rjQueueSave(); });
}

// ---------- Équipage ----------
// Compétences les mieux notées (ex æquo compris). Un Elite Crewmate tire son trait dans CE
// vivier : le jeu conditionne le trait à la compétence dominante.
function rjTopComps(c) {
  const sum = rjCompSum(c?.comp);
  if (!sum) return [];
  const max = Math.max(...rjCatalog.competencies.map((k) => c.comp?.[k.key] || 0));
  return rjCatalog.competencies.filter((k) => (c.comp?.[k.key] || 0) === max).map((k) => k.key);
}
function rjRenderCrewEditor(p, idx) {
  const c = rjCrew(idx);
  p.className = 'rj-panel rj-edit';
  p.innerHTML = `
    <div class="rj-edit-head"><span class="rj-edit-kicker">Crew station ${RJ_ROMAN[idx]}</span>
      <h3 class="rj-panel-h">Crew member</h3></div>
    <div class="rj-elites" id="rjElites"></div>
    <label class="rj-field"><span class="rj-field-lab">Name</span>
      <input type="text" id="rjCrewName" maxlength="40" placeholder="e.g. Cy" value="${c ? esc(c.name) : ''}"></label>
    <div class="rj-role-wrap" id="rjRoleWrap"></div>
    <p class="rj-role-desc" id="rjRoleDesc"></p>
    <div class="rj-comp-head"><span class="rj-field-lab">Competencies</span>
      <span class="rj-comp-total" id="rjCompTotal"></span></div>
    <div class="rj-comp-list" id="rjCompList"></div>
    <div class="rj-trait-wrap" id="rjTraitWrap"></div>
    <div class="rj-weapon-wrap" id="rjWeaponWrap"></div>
    <div class="rj-edit-foot">${c ? '<button type="button" class="btn ghost small" id="rjCrewClear">Clear station</button>' : '<span class="rj-hint">Set a name, role or competency to post a crew member.</span>'}</div>`;

  // Préréglages : les Elite Crewmates uniques (recrutables hors Ticker) arrivent avec des
  // compétences et un trait IMPOSÉS — les retaper à la main serait absurde.
  const el = p.querySelector('#rjElites');
  el.innerHTML = '<span class="rj-field-lab">Unique elite crew</span>';
  const ebox = document.createElement('div'); ebox.className = 'rj-elite-box';
  rjCatalog.elites.forEach((e) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'rj-elite';
    b.innerHTML = `<b>${esc(e.name)}</b><span>${esc(e.from)}</span>`;
    b.dataset.tip = `${e.desc}\n${(rjTrait(e.trait) || {}).text || ''}`;
    b.addEventListener('click', () => {
      rjConfig.crew[idx] = { name: e.name, role: rjCrew(idx)?.role || null, trait: e.trait, comp: { ...rjEmptyComp(), ...e.comp } };
      rjPaintNode(RJ_NODES.find((n) => n.id === 'crew:' + idx));
      rjRenderCrewEditor(p, idx);
      rjQueueSave();
    });
    ebox.appendChild(b);
  });
  el.appendChild(ebox);

  // Nom (création paresseuse du membre au 1er caractère).
  p.querySelector('#rjCrewName').addEventListener('input', (e) => {
    const cur = rjCrew(idx) || { name: '', role: null, trait: null, comp: rjEmptyComp() };
    cur.name = e.target.value; rjConfig.crew[idx] = cur;
    rjPaintNode(RJ_NODES.find((n) => n.id === 'crew:' + idx));
    rjQueueSave();
  });

  // Rôle.
  const roleWrap = p.querySelector('#rjRoleWrap');
  const roleOpts = rjCatalog.roles.map((r) => ({ key: r.key, label: r.key, title: r.desc }));
  const repaintRole = () => {
    roleWrap.innerHTML = '';
    const cc = rjCrew(idx);
    roleWrap.appendChild(rjChipRow('Role', roleOpts, cc ? cc.role : null, (rk) => {
      const cur = rjCrew(idx) || { name: '', role: null, trait: null, comp: rjEmptyComp() };
      cur.role = cur.role === rk ? null : rk; rjConfig.crew[idx] = cur;
      rjPaintNode(RJ_NODES.find((n) => n.id === 'crew:' + idx));
      repaintRole();
      const r = cur.role ? rjRole(cur.role) : null;
      p.querySelector('#rjRoleDesc').textContent = r ? r.desc : '';
      if (!p.querySelector('#rjCrewClear')) rjRenderCrewEditor(p, idx); // fait apparaître « Clear station »
      rjQueueSave();
    }, 'rj-roles'));
  };
  repaintRole();
  const rsel = c && c.role ? rjRole(c.role) : null;
  p.querySelector('#rjRoleDesc').textContent = rsel ? rsel.desc : '';

  rjRenderComps(p, idx);
  rjRenderTraits(p, idx);
  rjRenderWeapon(p, idx);
  if (c) p.querySelector('#rjCrewClear').addEventListener('click', () => {
    rjConfig.crew[idx] = null;
    rjPaintNode(RJ_NODES.find((n) => n.id === 'crew:' + idx));
    rjRenderCrewEditor(p, idx);
    rjQueueSave();
  });
}

// Trait d'élite = le PASSIF du membre. Un élite recruté chez Ticker le TIRE parmi ceux de sa
// compétence dominante : ceux-là sont mis en avant. Mais les traits hors dominante restent
// CHOISISSABLES, et ce n'est pas un relâchement — les Elite Crewmates uniques sont écrits à la
// main par DE et s'écartent de la règle (Latrox Une domine en Repair et porte un trait
// d'Endurance, vérifié wiki). Cette page est un tracker : elle doit pouvoir noter l'équipage
// qu'on a VRAIMENT, pas seulement celui que la règle autorise. D'où : on signale, on n'interdit
// pas. Idem pour un trait devenu hors-dominante après redistribution des points — jamais effacé
// en douce.
function rjRenderTraits(p, idx) {
  const wrap = p.querySelector('#rjTraitWrap'); if (!wrap) return;
  const c = rjCrew(idx);
  const top = rjTopComps(c);
  const label = (k) => rjCatalog.competencies.find((x) => x.key === k)?.label || k;
  wrap.innerHTML = '<div class="rj-comp-head"><span class="rj-field-lab">Elite trait</span></div>'
    + `<p class="rj-hint">Ticker elites roll a trait from their highest competency${top.length ? ` — ${top.map(label).join(' or ')} here` : ''}. Unique elites can carry any of them.</p>`;
  const list = document.createElement('div'); list.className = 'rj-trait-picks';
  rjCatalog.traits.forEach((t) => {
    const onRoll = top.includes(t.comp);
    const on = c?.trait === t.key;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rj-trait-pick' + (on ? ' on' : '') + (onRoll || on ? '' : ' off');
    b.innerHTML = `<span class="rj-trait-comp">${esc(label(t.comp))}</span><span class="rj-trait-tx">${esc(t.text)}</span>`;
    if (!onRoll) b.dataset.tip = `Ticker elites roll this one only with ${label(t.comp)} highest`;
    b.addEventListener('click', () => {
      const cur = rjCrew(idx) || { name: '', role: null, trait: null, comp: rjEmptyComp() };
      cur.trait = cur.trait === t.key ? null : t.key;
      rjConfig.crew[idx] = cur;
      if (!p.querySelector('#rjCrewClear')) return rjRenderCrewEditor(p, idx), rjQueueSave();
      rjRenderTraits(p, idx);
      rjQueueSave();
    });
    list.appendChild(b);
  });
  wrap.appendChild(list);
}

// Arme personnelle assignée au membre (2026-09-07, demandé « leurs armes ») : n'importe quelle
// arme Primary/Secondary/Melee POSSÉDÉE (`rjCrewWeaponOptions`, chargée par compte, cf.
// routes/railjack.mjs `crewWeaponOptions`) — recherche + clic pour assigner, chip avec image pour
// l'arme en cours + bouton de retrait. `weaponItem` (affichage) est posé EN LOCAL au moment du
// clic (déjà connu depuis `rjCrewWeaponOptions`, aucune requête à attendre) — le serveur ne le
// renvoie que via `weaponItemId` + une résolution FRAÎCHE au prochain fetch (jamais persisté tel
// quel, cf. `resolveCrewDisplay`/routes/railjack.mjs).
function rjRenderWeapon(p, idx) {
  const wrap = p.querySelector('#rjWeaponWrap'); if (!wrap) return;
  wrap.innerHTML = '<div class="rj-comp-head"><span class="rj-field-lab">Personal weapon</span></div>';
  const c = rjCrew(idx);
  if (c && c.weaponItemId && c.weaponItem) {
    const chip = document.createElement('div'); chip.className = 'rj-weapon-chip';
    chip.appendChild(imgTile(c.weaponItem, 'rj-weapon-img'));
    const meta = document.createElement('div'); meta.className = 'rj-weapon-meta';
    meta.innerHTML = `<b>${esc(c.weaponItem.name)}</b><span>${esc(c.weaponItem.category)}</span>`;
    chip.appendChild(meta);
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'rj-weapon-x'; x.textContent = '×';
    x.setAttribute('aria-label', 'Remove weapon');
    x.addEventListener('click', () => {
      const cur = rjCrew(idx); if (!cur) return;
      cur.weaponItemId = null; delete cur.weaponItem;
      rjConfig.crew[idx] = cur;
      rjPaintNode(RJ_NODES.find((n) => n.id === 'crew:' + idx));
      rjRenderWeapon(p, idx);
      rjQueueSave();
    });
    chip.appendChild(x);
    wrap.appendChild(chip);
    return;
  }
  const search = document.createElement('input');
  search.type = 'search'; search.className = 'rj-weapon-search'; search.placeholder = 'Search an owned weapon…';
  const results = document.createElement('div'); results.className = 'rj-weapon-results';
  const assign = (w) => {
    const cur = rjCrew(idx) || { name: '', role: null, trait: null, comp: rjEmptyComp() };
    cur.weaponItemId = w.id; cur.weaponItem = w;
    rjConfig.crew[idx] = cur;
    rjPaintNode(RJ_NODES.find((n) => n.id === 'crew:' + idx));
    if (!p.querySelector('#rjCrewClear')) { rjRenderCrewEditor(p, idx); rjQueueSave(); return; }
    rjRenderWeapon(p, idx);
    rjQueueSave();
  };
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    results.innerHTML = '';
    if (!q) return;
    const matches = rjCrewWeaponOptions.filter((w) => w.name.toLowerCase().includes(q)).slice(0, 8);
    if (!matches.length) { results.innerHTML = '<p class="rj-hint">No owned weapon matches.</p>'; return; }
    matches.forEach((w) => {
      const row = document.createElement('button');
      row.type = 'button'; row.className = 'rj-weapon-opt';
      row.appendChild(imgTile(w, 'rj-weapon-img'));
      const meta = document.createElement('span'); meta.innerHTML = `<b>${esc(w.name)}</b><span>${esc(w.category)}</span>`;
      row.appendChild(meta);
      row.addEventListener('click', () => assign(w));
      results.appendChild(row);
    });
  });
  wrap.appendChild(search);
  wrap.appendChild(results);
  if (!rjCrewWeaponOptions.length) {
    const hint = document.createElement('p'); hint.className = 'rj-hint';
    hint.textContent = 'No owned Primary/Secondary/Melee weapon found.';
    wrap.appendChild(hint);
  }
}

function rjRenderComps(p, idx) {
  const list = p.querySelector('#rjCompList');
  list.innerHTML = '';
  rjCatalog.competencies.forEach((comp) => {
    const row = document.createElement('div'); row.className = 'rj-comp-row';
    row.innerHTML = `<span class="rj-comp-lab"><b>${esc(comp.code)}</b> ${esc(comp.label)}</span>`;
    const pips = document.createElement('div'); pips.className = 'rj-pips'; pips.dataset.tip = comp.desc;
    const cur = () => (rjCrew(idx)?.comp?.[comp.key]) || 0;
    for (let n = 1; n <= rjCatalog.compMax; n++) {
      const pip = document.createElement('button');
      pip.type = 'button'; pip.className = 'rj-pip'; pip.dataset.n = n;
      pip.setAttribute('aria-label', `${comp.label} ${n}`);
      pip.addEventListener('click', () => {
        const c = rjCrew(idx) || { name: '', role: null, trait: null, comp: rjEmptyComp() };
        c.comp = c.comp || rjEmptyComp();
        c.comp[comp.key] = c.comp[comp.key] === n ? n - 1 : n; // re-clic sur la valeur courante = -1
        rjConfig.crew[idx] = c;
        paintPips();
        rjPaintNode(RJ_NODES.find((nn) => nn.id === 'crew:' + idx));
        rjUpdateCompTotal(p, idx);
        // Le vivier de traits dépend de la compétence dominante : il bouge avec les points.
        rjRenderTraits(p, idx);
        if (!p.querySelector('#rjCrewClear')) rjRenderCrewEditor(p, idx);
        rjQueueSave();
      });
      pips.appendChild(pip);
    }
    // Ce que RAPPORTE le rang courant, en toutes lettres : c'est la question qu'on se pose en
    // posant un point (« +25 % de quoi ? »), et le jeu ne le dit qu'en infobulle.
    const eff = document.createElement('span'); eff.className = 'rj-comp-eff';
    const paintEff = () => {
      const v = cur();
      eff.textContent = comp.effects
        .map((e) => `${e.sign}${e.values[v]}${e.unit} ${e.stat}`)
        .join(' · ');
      eff.classList.toggle('off', v === 0);
    };
    const paintPips = () => {
      const v = cur();
      [...pips.children].forEach((el, i) => el.classList.toggle('on', i < v));
      paintEff();
    };
    paintPips();
    row.appendChild(pips);
    row.appendChild(eff);
    list.appendChild(row);
  });
  rjUpdateCompTotal(p, idx);
}
function rjUpdateCompTotal(p, idx) {
  const el = p.querySelector('#rjCompTotal'); if (!el) return;
  const sum = rjCompSum(rjCrew(idx)?.comp);
  el.textContent = `Σ ${sum} / ${rjCatalog.compBudget}`;
  el.classList.toggle('over', sum > rjCatalog.compBudget);
}

// ---------- Plexus (le « build » du Railjack) ----------
// 8 Integrated + 1 Aura consomment la capacité ; les 3 Battle et 3 Tactical n'en consomment
// aucune (leur base_drain vaut 0). Le Plexus arrive avec un Orokin Reactor DÉJÀ posé : la
// capacité n'est donc pas un toggle comme dans le build creator — 30 × 2 = 60, plus l'Aura.
const rjPlexSlot = (key) => rjCatalog.plexusSlots.find((s) => s.key === key);
const rjPlexMod = (id) => (rjCatalog.plexusMods || []).find((m) => m.id === id) || null;
const rjPlexMax = (mod) => (mod && mod.fusion_limit > 0 ? mod.fusion_limit : 5);
// Polarité EFFECTIVE d'un slot : celle posée à la Forma, sinon la native du Plexus.
const rjPlexPol = (key) => rjPlexus().polarities[key] || rjCatalog.plexusNativePolarities[key] || null;

// Un slot du Plexus dans la forme qu'attend `modTileHTML` (celle du rack d'arsenal).
// `free` : Battle/Tactical ne consomment aucune capacité → pas de badge de coût.
function rjTileSlot(slot) {
  const e = rjPlexus().mods[slot.key];
  const mod = e ? rjPlexMod(e.id) : null;
  return {
    slot: slot.key === 'aura' ? 'aura' : slot.key, // 'aura' est LE nom que modTileCost attend
    mod, rank: e ? e.rank : 0, polarity: rjPlexPol(slot.key),
    label: slot.kind === 'aura' ? 'Aura' : (slot.tier || 'Integrated'),
    family: null,
    stats: mod ? rjPlexEffect(mod, e.rank) : '',
    // Battle/Tactical = abilities gratuites ET non polarisables en jeu : ni coût, ni Forma.
    free: slot.kind === 'battle' || slot.kind === 'tactical',
    noPolarity: slot.kind === 'battle' || slot.kind === 'tactical',
  };
}

function rjPlexModFits(mod, slot) {
  if (slot.kind === 'integrated') return mod.plexus_type === 'integrated' && !(mod.base_drain < 0);
  if (slot.kind === 'aura') return mod.plexus_type === 'integrated' && mod.base_drain < 0;
  return mod.plexus_type === slot.kind && mod.plexus_group === slot.tier;
}
// Capacité : {used, total}. Miroir de la règle du build creator — le réacteur double la BASE,
// l'Aura s'ajoute APRÈS (cf. wireCapGauges dans app.js).
function rjPlexCapacity() {
  const mods = rjPlexus().mods;
  let used = 0, bonus = 0;
  for (const slot of rjCatalog.plexusSlots) {
    const e = mods[slot.key]; if (!e) continue;
    const mod = rjPlexMod(e.id); if (!mod) continue;
    // Battle/Tactical ne coûtent rien : leur drain est nul, mais on ne s'y fie pas — leur
    // GENRE est ce qui décide, pas un chiffre qui pourrait changer.
    if (slot.kind === 'battle' || slot.kind === 'tactical') continue;
    const drain = modDrain(mod.base_drain, mod.fusion_limit, e.rank);
    if (slot.kind === 'aura') bonus += auraBonus(drain, rjPlexPol(slot.key), mod.polarity);
    else used += polarityCost(drain, rjPlexPol(slot.key), mod.polarity);
  }
  return { used, total: rjCatalog.plexusBaseCapacity * 2 + bonus };
}
// Effet du mod AU RANG choisi (level_stats indexé par rang) — même règle que modEffectText du
// build creator : tout lecteur d'effet passe par le rang, jamais par max_stats en direct.
// level_stats NULL (base non ré-enrichie) → repli silencieux sur max_stats.
function rjPlexEffect(mod, rank) {
  const tiers = mod?.level_stats;
  if (Array.isArray(tiers) && tiers.length) {
    const i = Math.min(Math.max(rank ?? rjPlexMax(mod), 0), Math.min(rjPlexMax(mod), tiers.length - 1));
    return tiers[i] || mod.max_stats || '';
  }
  return mod?.max_stats || '';
}

function rjRenderPlexus() {
  const host = $('#rjPlexus'); if (!host) return;
  // Découpage calé sur l'écran d'arsenal (demandé) : Aura seule et centrée en haut (comme le slot
  // Exilus, `.mrack-special`), les 8 Integrated dans la grille 4-col (`.mrack`) avec la jauge de
  // capacité segmentée `.mcap` juste en dessous ; puis Battle et Tactical en grilles identiques.
  // Battle/Tactical réutilisent `.mrack` pour garder EXACTEMENT la même taille de tuile partout.
  // Les 3 groupes sont posés CÔTE À CÔTE (`.rj-plex-cols`, demandé) : empilés, le pane large
  // laissait un vide béant à droite et repoussait Battle/Tactical loin sous la ligne de flottaison.
  host.innerHTML = `
    <div class="rj-plex-head">
      <p class="rj-edit-sub">Click a slot to pick a mod — it opens the same picker as the arsenal, then jumps to the next empty slot. Right-click a mod to remove it. Integrated mods take rank and Forma; Battle and Tactical abilities take rank only (no Forma in-game).</p>
    </div>
    <div class="rj-plex-cols">
      <section class="rj-plex-group is-int">
        <div class="rj-plex-gh"><h3 class="rj-panel-h">Integrated</h3><p class="rj-edit-sub">Passive bonuses for you and your crew. The aura buffs the whole squad and gives capacity back; all of these spend capacity.</p></div>
        <div class="mrack-special" data-kind="aura"></div>
        <div class="mrack" data-kind="integrated"></div>
        <div class="mcap" id="rjCap"><span class="mcap-label">Capacity</span><div class="mcap-track"><div class="mcap-fill"></div></div><span class="mcap-n"></span></div>
      </section>
      <section class="rj-plex-group is-ab">
        <div class="rj-plex-ab-body">
          <div class="rj-plex-gh"><h3 class="rj-panel-h">Battle</h3><p class="rj-edit-sub">Abilities cast from the pilot seat. No capacity cost, no Forma.</p></div>
          <div class="mrack" data-kind="battle"></div>
        </div>
      </section>
      <section class="rj-plex-group is-ab">
        <div class="rj-plex-ab-body">
          <div class="rj-plex-gh"><h3 class="rj-panel-h">Tactical</h3><p class="rj-edit-sub">Abilities cast from the Tactical menu. No capacity cost, no Forma.</p></div>
          <div class="mrack" data-kind="tactical"></div>
        </div>
      </section>
    </div>`;
  rjPaintPlexusSlots();
}

// Slots d'un genre donné, dans l'ordre d'affichage. `integrated` EXCLUT l'aura (rangée à part).
function rjSlotsOfKind(kind) {
  if (kind === 'aura') return rjCatalog.plexusSlots.filter((s) => s.kind === 'aura');
  return rjCatalog.plexusSlots.filter((s) => s.kind === kind);
}
// Prochain slot VIDE après `fromKey`, en bouclant sur l'ordre complet du rack (aura → 8 integrated
// → 3 battle → 3 tactical). Renvoie null si plus rien à remplir (miroir de nextEmptyModSlot de
// l'arsenal). Sert au chaînage : équiper un mod saute au slot vide suivant sans fermer le picker.
function rjNextEmptySlot(fromKey) {
  const order = rjCatalog.plexusSlots.map((s) => s.key);
  const start = order.indexOf(fromKey);
  if (start < 0) return null;
  for (let i = 1; i <= order.length; i++) {
    const key = order[(start + i) % order.length];
    if (key === fromKey) return null;
    if (!rjPlexus().mods[key]) return key;
  }
  return null;
}

// (Re)peint tout le rack : MÊME tuile que l'arsenal, en mode ÉDITABLE (modTileHTML readonly=false)
// → chip de polarité + chip de rang au-dessus de chaque plaque, plaque cliquable, « + » sur les
// vides, exactement comme le build creator. Un re-render complet suffit (15 tuiles, chaque
// changement passe déjà par un PUT).
function rjPaintPlexusSlots() {
  const host = $('#rjPlexus'); if (!host) return;
  for (const kind of ['aura', 'integrated', 'battle', 'tactical']) {
    const row = host.querySelector(`[data-kind="${kind}"]`);
    if (!row) continue;
    row.innerHTML = rjSlotsOfKind(kind).map((sl) => modTileHTML(rjTileSlot(sl), false, null)).join('');
    row.querySelectorAll('.mtile').forEach((el) => {
      el.classList.toggle('active', false);
      rjWirePlexusTile(el);
    });
  }
  wireCardArt(host);
  rjPaintCap();
  rjCenterAbilityRacks(host);
}

// Centre verticalement les racks Battle/Tactical (1 seule rangée) sur le rack Integrated (2
// rangées + Aura, demandé 2026-08-06 : « au milieu de celui de gauche »). Un centrage par flexbox
// pur (marges auto sur toute la hauteur du groupe, en-tête+Aura+2 rangées+jauge de capacité)
// tombait plus haut que le vrai centre visuel des TUILES (la jauge de capacité, fine, pèse peu
// mais compte pour moitié de sa hauteur dans le calcul, décalant tout vers le haut) — mesure
// directe du centre du bloc `.mrack` d'Integrated (les tuiles seules, sans Aura ni jauge) puis
// `transform:translateY` sur chaque rack Battle/Tactical pour aligner SON centre dessus. Mesure en
// JS (pas de CSS statique) car la hauteur d'Integrated varie avec le nombre de rangées de mods.
// L'en-tête (titre+description) SUIT le même déplacement (demandé « mets le texte juste au-dessus »
// — sinon il restait pinglé en haut du header d'Integrated pendant que ses tuiles descendaient au
// milieu, texte et tuiles se retrouvaient loin l'un de l'autre) : en-tête+rack partagent un même
// wrapper `.rj-plex-ab-body` déplacé D'UN SEUL BLOC (pas 2 transforms séparés) — sinon le filet
// séparateur du groupe (bordure posée sur ce même wrapper, cf. style.css) suivait le texte/rack
// alors que la boîte du groupe restait à sa position naturelle, désynchronisant le trait de son
// contenu (bug signalé, séparateur flottant loin du bloc Battle/Tactical visible).
function rjCenterAbilityRacks(host) {
  const ref = host.querySelector('[data-kind="integrated"]');
  if (!ref) return;
  const refRect = ref.getBoundingClientRect();
  const refCenter = refRect.top + refRect.height / 2;
  host.querySelectorAll('.rj-plex-ab-body').forEach((body) => {
    const rack = body.querySelector('.mrack');
    if (!rack) return;
    body.style.transform = '';
    const rect = rack.getBoundingClientRect();
    const delta = refCenter - (rect.top + rect.height / 2);
    body.style.transform = delta ? `translateY(${Math.round(delta)}px)` : '';
  });
}

// Jauge de capacité `.mcap` (même barre segmentée que l'arsenal). 60 = Orokin Reactor intégré au
// Plexus (30 × 2), + le bonus d'Aura. Fill en CSSOM (`--pct`), jamais de style="" inline (CSP).
function rjPaintCap() {
  const cap = $('#rjCap'); if (!cap) return;
  const { used, total } = rjPlexCapacity();
  const pct = Math.min(100, Math.round((used / Math.max(1, total)) * 100));
  cap.classList.toggle('over', used > total);
  const fill = cap.querySelector('.mcap-fill'); if (fill) fill.style.setProperty('--pct', pct + '%');
  const n = cap.querySelector('.mcap-n'); if (n) n.textContent = `${used} / ${total}`;
  cap.dataset.tip = `Orokin Reactor is built into the Plexus: ${rjCatalog.plexusBaseCapacity} × 2, plus the aura's bonus.`;
}

// Câble une tuile du rack (édition). Toute l'interaction lourde (modal de picker, popovers de
// polarité/rang) vit dans app.js : on la déclenche par ÉVÉNEMENT (la feuille ne peut pas importer
// app.js). Les callbacks mutent rjConfig ici puis repeignent + sauvegardent.
function rjWirePlexusTile(el) {
  const key = el.dataset.slot;
  const slot = rjPlexSlot(key);
  el.draggable = false; // pas de drag&drop sur le rack Plexus (l'arsenal l'a, pas nécessaire ici)

  // Clic sur la plaque (pas sur un chip) → picker en POPUP (modal partagé avec l'arsenal).
  el.addEventListener('click', (e) => { if (!e.target.closest('button')) rjOpenPlexusPicker(key); });
  el.addEventListener('keydown', (e) => {
    if (e.target.closest('button')) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); rjOpenPlexusPicker(key); }
  });
  // Clic droit sur une tuile pleine → retire le mod (garde la polarité, comme l'arsenal).
  el.addEventListener('contextmenu', (e) => {
    if (!el.classList.contains('filled')) return;
    e.preventDefault();
    delete rjPlexus().mods[key];
    rjPaintPlexusSlots();
    rjQueueSave();
  });
  // Chip de polarité (Forma) — le Plexus SE FORMA (wiki : « can be given Forma and Omni Forma »).
  const polBtn = el.querySelector('.mtile-pol-btn');
  if (polBtn) polBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    document.dispatchEvent(new CustomEvent('rj:polarity', { detail: {
      anchor: polBtn, current: rjPlexPol(key), slotKey: key,
      onPick: (pol) => {
        if (pol) rjPlexus().polarities[key] = pol; else delete rjPlexus().polarities[key];
        rjPaintPlexusSlots();
        rjQueueSave();
      },
    } }));
  });
  // Chip de rang.
  const rankBtn = el.querySelector('.mtile-rank-btn');
  if (rankBtn) rankBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const cur = rjPlexus().mods[key]; if (!cur) return;
    const mod = rjPlexMod(cur.id);
    document.dispatchEvent(new CustomEvent('rj:rank', { detail: {
      anchor: rankBtn, current: cur.rank, maxRank: rjPlexMax(mod),
      onPick: (rank) => {
        rjPlexus().mods[key].rank = rank;
        rjPaintPlexusSlots();
        rjQueueSave();
      },
    } }));
  });
}

// Ouvre le picker (POPUP) pour un slot. Options = les mods du catalogue qui vont dans CE slot ;
// commit = équipe/retire, puis chaîne sur le slot vide suivant SANS fermer (valeur true), miroir
// exact de openModSlotPicker de l'arsenal.
function rjOpenPlexusPicker(key) {
  const slot = rjPlexSlot(key);
  const free = slot.kind === 'battle' || slot.kind === 'tactical';
  const cur = rjPlexus().mods[key];
  const curMod = cur ? rjPlexMod(cur.id) : null;
  const options = (rjCatalog.plexusMods || []).filter((m) => rjPlexModFits(m, slot));
  document.dispatchEvent(new CustomEvent('rj:pick', { detail: {
    slotKey: key,
    // slot passé à modTileCost : 'aura' donne le bonus de capacité ; les autres, le coût normal.
    costSlot: slot.kind === 'aura' ? 'aura' : key,
    label: slot.label,
    free,
    defaultPolarity: rjPlexPol(key),
    options,
    // `current` dans la forme que le modal attend ({mod:{...}}) pour la barre « Remove ».
    current: curMod ? { mod: curMod } : null,
    commit: (sel) => {
      if (sel) rjPlexus().mods[key] = { id: sel.option.id, rank: sel.rank };
      else delete rjPlexus().mods[key];
      rjPaintPlexusSlots();
      rjQueueSave();
      // Après un ÉQUIPEMENT seulement : enchaîne sur le prochain slot vide (le modal ne se ferme
      // pas — il se re-render sur ce nouveau slot).
      if (sel) {
        const next = rjNextEmptySlot(key);
        if (next) { rjOpenPlexusPicker(next); return true; }
      }
      return false;
    },
  } }));
}

// ---------- Export : config PNG (image officielle + récap armements/systèmes/équipage) ----------
function rjRoundRect(c, X, Y, w, h, r) {
  c.beginPath();
  c.moveTo(X + r, Y); c.arcTo(X + w, Y, X + w, Y + h, r); c.arcTo(X + w, Y + h, X, Y + h, r);
  c.arcTo(X, Y + h, X, Y, r); c.arcTo(X, Y, X + w, Y, r); c.closePath();
}
async function rjExport() {
  // Mods du Plexus inclus AU CHOIX : on demande APRÈS le clic (le Plexus est un sous-onglet à part,
  // on peut vouloir n'exporter que le vaisseau). Question posée seulement s'il y a des mods à inclure.
  const hasPlex = rjCatalog.plexusSlots.some((s) => rjPlexus().mods[s.key]);
  const inclPlex = hasPlex
    ? await confirmDialog('Include your Plexus mods in the exported image?',
        { title: 'Export Railjack config', confirmLabel: 'Include Plexus', cancelLabel: 'Ship only', danger: false })
    : false;
  const btn = $('#rjExport'); if (btn) btn.disabled = true;
  try {
    const C = { bg: '#0b1216', panel: '#10191e', line: '#22323a', cyan: '#5fd0e0', cyanDim: '#2a6b78',
      gold: '#c8a040', text: '#e8d8a8', prime: '#e8c870', muted: '#9a8a68', faint: '#6a5e44' };
    const SANS = 'Inter, system-ui, sans-serif', MONO = 'ui-monospace, "Cascadia Code", monospace';
    const W = 1000, PAD = 44, bannerH = 300, HEAD_H = 46, ROW = 34, GAP = 30;
    const arm = rjCatalog.armSlots, sys = rjCatalog.compSlots, comps = rjCatalog.competencies;

    // Image officielle (même origine → canvas non « tainté », export PNG possible).
    let img = null;
    try { img = new Image(); img.src = '/icons/railjack.png'; await img.decode(); } catch { img = null; }

    // Rack Plexus dessiné À L'IDENTIQUE de la vue player / de l'écran d'édition : Aura centrée en
    // haut (comme le slot Exilus), 8 Integrated en 2 lignes de 4, puis Battle et Tactical ; les
    // slots VIDES sont des tuiles vacantes (grille d'édition), pas omis. Icônes des mods posés
    // préchargées depuis /img (même origine → canvas non tainté).
    const loadImg = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
    const plexEntry = (s) => { const e = rjPlexus().mods[s.key]; const mod = e ? rjPlexMod(e.id) : null; return { label: s.label, mod, rank: e ? e.rank : 0, pol: rjPlexPol(s.key), maxRank: mod ? rjPlexMax(mod) : 0 }; };
    const plexGroups = inclPlex ? {
      aura: rjCatalog.plexusSlots.filter((s) => s.kind === 'aura').map(plexEntry),
      integrated: rjCatalog.plexusSlots.filter((s) => s.kind === 'integrated').map(plexEntry),
      battle: rjCatalog.plexusSlots.filter((s) => s.kind === 'battle').map(plexEntry),
      tactical: rjCatalog.plexusSlots.filter((s) => s.kind === 'tactical').map(plexEntry),
    } : null;
    const PLEX_COLS = 4, pGap = 14, pTileH = 100, pIcon = 60, pSubH = 30;
    const pTileW = (W - 2 * PAD - (PLEX_COLS - 1) * pGap) / PLEX_COLS;
    const pRowH = pTileH + pGap;
    const plexIcon = new Map(), polIcon = new Map();
    if (plexGroups) {
      const all = [].concat(...Object.values(plexGroups));
      const filledMods = all.filter((p) => p.mod && p.mod.image_name);
      const imgs = await Promise.all(filledMods.map((p) => loadImg(IMG_BASE + p.mod.image_name)));
      filledMods.forEach((p, i) => plexIcon.set(p.mod.id, imgs[i]));
      // Icônes de polarité (Forma effective / native du slot) : chargées depuis /icons (même
      // origine). Slots VIDES compris — la polarité vit sur le slot, pas sur le mod.
      const pols = [...new Set(all.filter((p) => p.pol && POLARITY_ICON[p.pol]).map((p) => p.pol))];
      const pimgs = await Promise.all(pols.map((pol) => loadImg('/icons/polarities/' + POLARITY_ICON[pol])));
      pols.forEach((pol, i) => polIcon.set(pol, pimgs[i]));
    }
    // Bloc Plexus : Aura (1) + Integrated (2 lignes) + sous-titre+Battle (1) + sous-titre+Tactical (1).
    const plexBlockH = plexGroups
      ? pRowH + Math.ceil(plexGroups.integrated.length / PLEX_COLS) * pRowH + 2 * (pSubH + pRowH)
      : 0;

    // Compétences notées (>0) d'un membre = ses bonus chiffrés (libellé + pips + effet du rang).
    const crewActive = (c) => comps.filter((cp) => (c.comp?.[cp.key] || 0) > 0);
    // Une CARTE par membre : en-tête (nom/rôle/Σ) + filet + 1 ligne par compétence notée (label +
    // pips en ligne + effet) + trait. Une seule grille de colonnes → propre (fini le pavé de pips
    // pleine largeur détaché du bloc d'effets, signalé « pas propre »).
    const CREW_ROW = 21, CARD_PAD = 15;
    const crewCardH = (c) => CARD_PAD + 24 + 10 + crewActive(c).length * CREW_ROW + (c.trait ? 22 : 0) + CARD_PAD;
    let H = bannerH + 26 + (HEAD_H + arm.length * ROW + GAP) + (HEAD_H + sys.length * ROW + GAP) + HEAD_H;
    rjConfig.crew.forEach((c) => { H += rjCrewFilled(c) ? crewCardH(c) + 12 : 42; });
    if (plexGroups) H += GAP + HEAD_H + plexBlockH;
    H = Math.round(H + GAP + 50);

    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const x = cv.getContext('2d');
    x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
    x.textBaseline = 'alphabetic';

    // Banner : image en « cover » + dégradé sombre vers le bas + titre.
    x.save(); x.beginPath(); x.rect(0, 0, W, bannerH); x.clip();
    if (img) {
      const sc = Math.max(W / img.width, bannerH / img.height);
      x.drawImage(img, (W - img.width * sc) / 2, (bannerH - img.height * sc) / 2, img.width * sc, img.height * sc);
    } else { x.fillStyle = C.panel; x.fillRect(0, 0, W, bannerH); }
    const g = x.createLinearGradient(0, 0, 0, bannerH);
    g.addColorStop(0, 'rgba(11,18,22,.10)'); g.addColorStop(.55, 'rgba(11,18,22,.45)'); g.addColorStop(1, 'rgba(11,18,22,.97)');
    x.fillStyle = g; x.fillRect(0, 0, W, bannerH); x.restore();
    x.fillStyle = C.cyan; x.font = '600 13px ' + MONO; x.fillText('◇ RAILJACK CONFIG', PAD, bannerH - 70);
    x.fillStyle = '#ffffff'; x.font = '800 50px ' + SANS; x.fillText('Railjack', PAD, bannerH - 28);
    x.fillStyle = C.muted; x.font = '500 14px ' + MONO; x.textAlign = 'right';
    x.fillText(new Date().toLocaleDateString(), W - PAD, bannerH - 28); x.textAlign = 'left';

    let y = bannerH + 26;
    const heading = (label) => {
      x.fillStyle = C.cyan; x.font = '600 13px ' + MONO; x.fillText(label.toUpperCase(), PAD, y + 14);
      x.strokeStyle = C.line; x.lineWidth = 1; x.beginPath(); x.moveTo(PAD, y + 26); x.lineTo(W - PAD, y + 26); x.stroke();
      y += HEAD_H;
    };
    const row = (label, value, on) => {
      x.fillStyle = C.muted; x.font = '500 15px ' + SANS; x.fillText(label, PAD, y + 21);
      x.fillStyle = on ? C.prime : C.faint; x.font = '600 15px ' + SANS; x.textAlign = 'right';
      x.fillText(value, W - PAD, y + 21); x.textAlign = 'left'; y += ROW;
    };
    // Tronque au ellipsis pour tenir dans `maxW` (le font doit être posé AVANT l'appel — il sert
    // aussi à la mesure — puis reste posé pour le fillText du caller).
    const clipTxt = (s, maxW) => {
      s = String(s); if (x.measureText(s).width <= maxW) return s;
      while (s.length > 1 && x.measureText(s + '…').width > maxW) s = s.slice(0, -1);
      return s + '…';
    };
    // Nom du mod sur ≤ `maxLines` lignes (le font doit être posé AVANT — sert aussi à la mesure) :
    // évite les « Indomitabl… » là où le nom tient en 2 lignes dans la tuile.
    const wrapName = (s, maxW, maxLines = 2) => {
      const words = String(s).split(/\s+/); const lines = []; let cur = '';
      for (const w of words) {
        const t = cur ? cur + ' ' + w : w;
        if (x.measureText(t).width <= maxW || !cur) cur = t;
        else if (lines.length < maxLines - 1) { lines.push(cur); cur = w; }
        else { cur = clipTxt(cur + ' ' + w, maxW); break; }
      }
      if (cur) lines.push(cur);
      return lines.map((l) => (x.measureText(l).width > maxW ? clipTxt(l, maxW) : l));
    };

    heading('Armaments');
    arm.forEach((s) => { const v = rjArm(s.key); row(s.label, v ? rjArmLabel(v) : '— Not fitted', !!v); });
    y += GAP;
    heading('Ship systems');
    sys.forEach((s) => { const v = rjComp(s.key); row(s.label, v ? `${v.house} · MK ${v.mk}` : '— Not installed', !!v); });
    y += GAP;

    heading('Crew');
    rjConfig.crew.forEach((c, i) => {
      const slot = RJ_ROMAN[i];
      if (!rjCrewFilled(c)) {
        x.fillStyle = C.cyan; x.font = '700 15px ' + MONO; x.fillText(slot, PAD + 2, y + 20);
        x.fillStyle = C.faint; x.font = '500 14px ' + SANS; x.fillText('Empty station', PAD + 38, y + 20);
        y += 42; return;
      }
      const ch = crewCardH(c);
      // Carte du membre (fond + filet + coins arrondis, comme le readout).
      rjRoundRect(x, PAD, y, W - 2 * PAD, ch, 10); x.fillStyle = C.panel; x.fill();
      x.strokeStyle = C.line; x.lineWidth = 1; x.stroke();
      const iX = PAD + 18; let cy = y + CARD_PAD;
      // En-tête : slot · nom · rôle, Σ à droite.
      x.fillStyle = C.cyan; x.font = '700 15px ' + MONO; x.fillText(slot, iX, cy + 15);
      const nameTxt = c.name || 'Unnamed';
      const nX = iX + x.measureText(slot).width + 14; // après le chiffre romain, largeur réelle (III > I)
      x.fillStyle = C.prime; x.font = '700 16px ' + SANS; x.fillText(nameTxt, nX, cy + 15);
      const role = c.role ? rjRole(c.role) : null;
      if (role) { const nw = x.measureText(nameTxt).width; x.fillStyle = C.cyan; x.font = '600 12px ' + MONO; x.fillText('· ' + role.key, nX + nw + 12, cy + 15); }
      x.fillStyle = C.gold; x.font = '600 13px ' + MONO; x.textAlign = 'right';
      x.fillText(`Σ ${rjCompSum(c.comp)} / ${rjCatalog.compBudget}`, W - PAD - 18, cy + 15); x.textAlign = 'left';
      cy += 24;
      // Filet, puis un TABLEAU : une ligne par compétence notée = libellé + pips en ligne + effet.
      const active = crewActive(c);
      x.strokeStyle = C.line; x.lineWidth = 1; x.beginPath(); x.moveTo(iX, cy + 5); x.lineTo(W - PAD - 18, cy + 5); x.stroke();
      cy += 15;
      const PIPS_X = iX + 92, EFF_X = iX + 174;
      active.forEach((comp) => {
        const v = c.comp[comp.key];
        const eff = comp.effects.map((e) => `${e.sign}${e.values[v]}${e.unit} ${e.stat}`).join(' · ');
        x.fillStyle = C.cyan; x.font = '600 10px ' + MONO; x.fillText(comp.label.toUpperCase(), iX, cy + 3);
        for (let p = 0; p < 5; p++) {
          rjRoundRect(x, PIPS_X + p * 13, cy - 5, 10, 8, 2);
          x.fillStyle = p < v ? C.cyan : '#16242a'; x.fill();
          x.strokeStyle = p < v ? C.cyan : C.cyanDim; x.lineWidth = 1; x.stroke();
        }
        x.fillStyle = C.prime; x.font = '500 13px ' + SANS; x.fillText(eff, EFF_X, cy + 3);
        cy += CREW_ROW;
      });
      const tr = c.trait ? rjTrait(c.trait) : null;
      if (tr) { cy += 2; x.fillStyle = C.cyan; x.font = '500 12px ' + SANS; x.fillText('◆ ' + tr.text, iX, cy + 4); }
      y += ch + 12;
    });

    if (plexGroups) {
      y += GAP;
      const { used, total } = rjPlexCapacity();
      heading(`Plexus — ${used}/${total} capacity`);
      // Une tuile : mod posé (icône + nom + rang) OU slot vide (tuile vacante pointillée + « + »).
      const PS = 15; // taille de l'icône de polarité (coin haut-droit).
      const drawTile = (tx, ty, p) => {
        const ix = tx + 14, iy = ty + (pTileH - pIcon) / 2;
        const txt = ix + pIcon + 14;
        // Icône de polarité (Forma effective / native du slot) en coin haut-droit — dessinée MÊME
        // sur un slot VIDE (la polarité vit sur le slot, pas sur le mod). SVG = silhouette noire →
        // forcée en blanc via le filtre du contexte (équivalent du CSS `brightness(0) invert(1)`).
        const pi = p.pol && polIcon.get(p.pol);
        const drawPol = () => {
          if (!pi) return;
          const svg = POLARITY_ICON[p.pol] && POLARITY_ICON[p.pol].endsWith('.svg');
          if (svg) x.filter = 'brightness(0) invert(1)';
          x.drawImage(pi, tx + pTileW - 12 - PS, ty + 12, PS, PS); x.filter = 'none';
        };
        if (p.mod) {
          rjRoundRect(x, tx, ty, pTileW, pTileH, 8); x.fillStyle = C.panel; x.fill();
          x.strokeStyle = C.line; x.lineWidth = 1; x.stroke();
          const ic = plexIcon.get(p.mod.id);
          rjRoundRect(x, ix, iy, pIcon, pIcon, 6); x.save(); x.clip();
          if (ic) x.drawImage(ic, ix, iy, pIcon, pIcon);
          else {
            x.fillStyle = '#16242a'; x.fillRect(ix, iy, pIcon, pIcon);
            x.fillStyle = C.faint; x.font = '700 20px ' + SANS; x.textAlign = 'center';
            x.fillText(initials(p.mod.name), ix + pIcon / 2, iy + pIcon / 2 + 7); x.textAlign = 'left';
          }
          x.restore();
          x.strokeStyle = C.cyanDim; x.lineWidth = 1; rjRoundRect(x, ix, iy, pIcon, pIcon, 6); x.stroke();
          drawPol();
          const tw = tx + pTileW - (pi ? PS + 16 : 12) - txt; // laisse la place à l'icône de polarité
          x.fillStyle = C.cyan; x.font = '600 10px ' + MONO; x.fillText(clipTxt(p.label.toUpperCase(), tw), txt, ty + 28);
          const nameW = tx + pTileW - 12 - txt;
          x.fillStyle = C.prime; x.font = '700 15px ' + SANS;
          wrapName(p.mod.name, nameW, 2).forEach((ln, li) => x.fillText(ln, txt, ty + 50 + li * 18));
          // Rang en PIPS (comme la tuile du rack) : maxRank pips, allumés jusqu'à `rank`.
          const maxR = p.maxRank || 5, gap = 3;
          const pw = Math.max(4, Math.min(11, (Math.min(nameW, 132) - (maxR - 1) * gap) / maxR)), ph = 5, py = ty + 84;
          for (let i = 0; i < maxR; i++) {
            rjRoundRect(x, txt + i * (pw + gap), py, pw, ph, 2);
            x.fillStyle = i < p.rank ? C.cyan : '#1b2a30'; x.fill();
          }
        } else {
          // Slot vide = tuile vacante (bordure pointillée) + libellé + la POLARITÉ du slot s'il en a.
          x.save(); x.setLineDash([5, 4]); x.strokeStyle = C.line; x.lineWidth = 1;
          rjRoundRect(x, tx, ty, pTileW, pTileH, 8); x.stroke(); x.restore();
          drawPol();
          x.fillStyle = C.faint; x.font = '600 10px ' + MONO;
          x.fillText(clipTxt(p.label.toUpperCase(), pTileW - 28 - (pi ? PS + 8 : 0)), tx + 14, ty + 28);
        }
      };
      // Aura centrée en haut (comme le slot Exilus au-dessus du rack).
      drawTile(PAD + (W - 2 * PAD - pTileW) / 2, y, plexGroups.aura[0]); y += pRowH;
      // 8 Integrated, 4 par ligne.
      plexGroups.integrated.forEach((p, i) => drawTile(PAD + (i % PLEX_COLS) * (pTileW + pGap), y + Math.floor(i / PLEX_COLS) * pRowH, p));
      y += Math.ceil(plexGroups.integrated.length / PLEX_COLS) * pRowH;
      // Battle puis Tactical (3 chacun, une ligne), sous leur sous-titre.
      const subGroup = (label, entries) => {
        x.fillStyle = C.cyan; x.font = '600 11px ' + MONO; x.fillText(label.toUpperCase(), PAD, y + 16); y += pSubH;
        entries.forEach((p, i) => drawTile(PAD + i * (pTileW + pGap), y, p));
        y += pRowH;
      };
      subGroup('Battle', plexGroups.battle);
      subGroup('Tactical', plexGroups.tactical);
    }

    y += GAP - 8;
    x.strokeStyle = C.line; x.lineWidth = 1; x.beginPath(); x.moveTo(PAD, y); x.lineTo(W - PAD, y); x.stroke();
    x.fillStyle = C.muted; x.font = '500 13px ' + MONO; x.fillText('Warframe Buddy', PAD, y + 24);

    await new Promise((resolve) => cv.toBlob((blob) => {
      if (!blob) { toast('Export failed'); return resolve(); }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'railjack-loadout.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('Config exported');
      resolve();
    }, 'image/png'));
  } catch (e) { toast('Export failed'); }
  finally { if (btn) btn.disabled = false; }
}

export { loadRailjack, rjShipMarkup, rjRenderSummary, rjArmLabel, RJ_NODES, RJ_ROMAN };
