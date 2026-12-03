// public/js/arcanes.mjs — onglet « Arcanes » : la console d'arcanes du jeu, adaptée au site.
// Feuille du graphe front (importe core.mjs seul). Données : GET /api/arcanes/collection ;
// écriture : PUT /api/arcanes/:id {rank}. Auto-détection impossible (même raison que les mods :
// le profil public Warframe n'expose pas l'inventaire) → saisie manuelle.
//
// Calé sur l'écran en jeu (capture utilisateur) : compteurs « Collected n/total » + « Upgraded
// n/total », filtres par catégorie, tri, et surtout la TUILE — médaillon plein, nom centré,
// rangée de losanges = le RANG. Le rang est donc suivi pour de vrai (0..arcane.max_rank, colonne
// user_arcane.rank) et pas réduit à un booléen « maxé » comme l'onglet Mods : c'est ce que la
// console montre, et « Upgraded » du jeu = rang max atteint.
//
// Deux gestes, comme en jeu : la tuile se collecte (présente/absente de la collection), les
// losanges portent le rang. Cliquer le losange n = rang n ; recliquer le dernier losange allumé
// redescend d'un rang (geste d'une notation par étoiles) ; cliquer un losange d'une arcane non
// collectée la collecte à ce rang.

import { $, $$, api, debounce, toast, arcaneImgSrc, initials, wikiUrl, enhanceSelect } from './core.mjs';

const RAR_KEY = { Common: 'common', Uncommon: 'uncommon', Rare: 'rare', Legendary: 'legendary' };
// Rang max de repli : `max_rank` NULL sur une base non ré-enrichie (colonne récente) → 5, le cas
// de loin majoritaire (140/166 à R5, 26 à R3), plutôt qu'une tuile sans losanges.
const maxRankOf = (a) => (Number.isInteger(a.max_rank) && a.max_rank > 0 ? a.max_rank : 5);
const collected = (a) => a.rank !== null;
const upgraded = (a) => a.rank !== null && a.rank >= maxRankOf(a);

let arcanes = [];
let categories = [];
let loaded = false;
const filter = {
  cat: localStorage.getItem('wf_arc_cat') || '',                 // '' = toutes
  own: localStorage.getItem('wf_arc_own') || '',                 // '' | missing | incomplete | upgraded
  sort: localStorage.getItem('wf_arc_sort') || 'name',           // name | rarity | rank
  q: '',
};

const RAR_ORDER = { Common: 1, Uncommon: 2, Rare: 3, Legendary: 4 };
const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name),
  // Rareté décroissante (Legendary d'abord) : l'ordre qui répond à « qu'est-ce que j'ai de rare ».
  rarity: (a, b) => (RAR_ORDER[b.rarity] || 0) - (RAR_ORDER[a.rarity] || 0) || a.name.localeCompare(b.name),
  // Rang décroissant, non collectées en dernier (rank null → -1).
  rank: (a, b) => (b.rank ?? -1) - (a.rank ?? -1) || a.name.localeCompare(b.name),
};

export async function loadArcanes() {
  if (!loaded) {
    try {
      const d = await api('/api/arcanes/collection');
      arcanes = d.arcanes || [];
      categories = d.categories || [];
      loaded = true;
    } catch { toast('Could not load your arcanes.'); return; }
    wireOnce();
  }
  render();
}

function wireOnce() {
  const search = $('#arcSearch');
  search.value = filter.q;
  search.addEventListener('input', debounce(() => { filter.q = search.value.trim().toLowerCase(); renderGrid(); }, 160));

  $('#arcOwnFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    filter.own = b.dataset.v;
    localStorage.setItem('wf_arc_own', filter.own);
    syncSeg();
    renderGrid();
  });

  const sort = $('#arcSort');
  sort.value = filter.sort;
  sort.addEventListener('change', () => {
    filter.sort = SORTS[sort.value] ? sort.value : 'name';
    localStorage.setItem('wf_arc_sort', filter.sort);
    renderGrid();
  });
  enhanceSelect(sort);

  $('#arcRail').addEventListener('click', (e) => {
    const b = e.target.closest('.modx-cat'); if (!b) return;
    filter.cat = b.dataset.cat;
    localStorage.setItem('wf_arc_cat', filter.cat);
    render();
  });

  syncSeg();

  const grid = $('#arcGrid');
  grid.addEventListener('click', onGridClick);
  grid.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('arcx-tile')) {
      e.preventDefault(); toggleCollected(e.target);
    }
  });

}

function onGridClick(e) {
  const pip = e.target.closest('.arcx-pip');
  if (pip) { setRankFromPip(pip.closest('.arcx-tile'), +pip.dataset.r); return; }
  // Le lien wiki (nom) vit dans la tuile : ne pas le confondre avec un clic « collecter ».
  if (e.target.closest('.arcx-name')) return;
  const tile = e.target.closest('.arcx-tile');
  if (tile) toggleCollected(tile);
}

const arcOf = (tile) => arcanes.find((x) => x.id === +tile.dataset.id);

// Tuile : collectée ↔ non collectée. Une arcane qu'on retire perd son rang (elle n'est plus là).
function toggleCollected(tile) {
  const a = arcOf(tile); if (!a) return;
  save(tile, a, collected(a) ? null : 0);
}

// Losange n : rang n. Recliquer le dernier losange allumé redescend à n-1 (sinon impossible de
// revenir au rang 0 une fois monté). Sur une arcane non collectée, le geste la collecte AU rang
// visé (raccourci : « je l'ai, et elle est à R3 »).
function setRankFromPip(tile, n) {
  const a = arcOf(tile); if (!a) return;
  save(tile, a, a.rank === n ? n - 1 : n);
}

// Écriture optimiste : on peint tout de suite, on rétablit si le serveur refuse.
async function save(tile, a, rank) {
  const prev = a.rank;
  a.rank = rank;
  paintTile(tile, a);
  renderRail(); renderStat();
  try {
    await api(`/api/arcanes/${a.id}`, { method: 'PUT', body: { rank } });
  } catch {
    a.rank = prev;
    paintTile(tile, a); renderRail(); renderStat();
    toast('Could not save that arcane.');
    return;
  }
  // Sous un filtre de collection, l'arcane peut sortir de la vue (ex. « Missing » → collectée).
  if (filter.own && !passesOwn(a)) renderGrid();
}

// ---- Filtrage ----
// « Incomplete » = le filtre du jeu, à la lettre : TOUT ce qui n'est pas au rang max — les non
// collectées COMPRISES (définition donnée par l'utilisateur). En jeu ça ne se voit pas : la console
// n'affiche que ce que tu possèdes, donc « non maxé » et « possédé non maxé » y sont la même chose.
// Le site, lui, montre les 166 → il faut trancher, et c'est la lecture littérale qui gagne.
// Missing (⊂ Incomplete) reste à part : « ce qu'il me manque » ≠ « ce qu'il me reste à monter ».
function passesOwn(a) {
  if (filter.own === 'missing') return !collected(a);
  if (filter.own === 'incomplete') return !upgraded(a);
  if (filter.own === 'upgraded') return upgraded(a);
  return true;
}
function passes(a) {
  if (filter.cat && a.category !== filter.cat) return false;
  if (filter.q && !a.name.toLowerCase().includes(filter.q)
    && !(a.description || '').toLowerCase().includes(filter.q)) return false;
  return passesOwn(a);
}

// ---- Rendu ----
function render() { renderRail(); renderStat(); renderGrid(); }

// Compteurs du jeu, mêmes mots : Collected (dans la collection) / Upgraded (au rang max).
function renderStat() {
  const total = arcanes.length;
  const coll = arcanes.filter(collected).length;
  const up = arcanes.filter(upgraded).length;
  const pct = total ? Math.round((coll / total) * 100) : 0;
  $('#arcStat').replaceChildren(
    statCell(`${coll}`, `/ ${total} collected`, 'owned'),
    statCell(`${up}`, `/ ${total} upgraded`, 'prime'),
    statCell(`${pct}%`, 'collection', ''),
  );
}
function statCell(n, label, mod) {
  const d = document.createElement('div');
  d.className = 'stat' + (mod ? ' ' + mod : '');
  const nn = document.createElement('div'); nn.className = 'n'; nn.textContent = n;
  const ll = document.createElement('div'); ll.className = 'l'; ll.textContent = label;
  d.append(nn, ll);
  return d;
}

// Rail : une arcane n'a qu'UNE catégorie (pas de transversale type Exilus) → la somme des totaux
// par catégorie retombe exactement sur le nombre d'arcanes.
function renderRail() {
  const counts = new Map();
  for (const a of arcanes) {
    const c = counts.get(a.category) || { owned: 0, total: 0 };
    c.total++; if (collected(a)) c.owned++;
    counts.set(a.category, c);
  }
  const frag = document.createDocumentFragment();
  frag.appendChild(railCell({ key: '', label: 'All' }, { owned: arcanes.filter(collected).length, total: arcanes.length }));
  for (const cat of categories) {
    const c = counts.get(cat.key);
    if (!c || !c.total) continue; // catégorie sans arcane au catalogue → masquée
    frag.appendChild(railCell(cat, c));
  }
  const host = $('#arcRail');
  host.replaceChildren(frag);
}
function railCell(cat, c) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'modx-cat' + (filter.cat === cat.key ? ' on' : '');
  b.dataset.cat = cat.key;
  const pct = c.total ? Math.round((c.owned / c.total) * 100) : 0;
  const lab = document.createElement('span'); lab.className = 'modx-cat-l'; lab.textContent = cat.label;
  const num = document.createElement('span'); num.className = 'modx-cat-n'; num.textContent = `${c.owned}/${c.total}`;
  const bar = document.createElement('span'); bar.className = 'modx-cat-bar';
  const fill = document.createElement('span'); fill.className = 'modx-cat-fill';
  fill.style.setProperty('--fill', pct + '%'); // CSSOM (CSP : pas de style="")
  if (pct >= 100) b.classList.add('full');
  bar.appendChild(fill);
  b.append(lab, num, bar);
  b.title = `${cat.label} — ${c.owned} of ${c.total} collected`;
  return b;
}

function renderGrid() {
  const list = arcanes.filter(passes).sort(SORTS[filter.sort] || SORTS.name);
  $('#arcEmpty').hidden = list.length > 0;
  const frag = document.createDocumentFragment();
  for (const a of list) frag.appendChild(tileEl(a));
  $('#arcGrid').replaceChildren(frag);
}

// Tuile façon console d'arcanes : médaillon, nom centré, EFFET, losanges de rang. Le jeu ne peint
// pas l'effet sur la tuile (il vit dans l'infobulle), le site SI : c'est l'info qu'on vient
// chercher, et une carte au survol la cachait derrière elle — losanges compris, donc plus
// cliquables (signalé). Div[role=button] et PAS <button> : les losanges sont de vrais boutons
// dedans (jamais <button> dans <button>).
function tileEl(a) {
  const tile = document.createElement('div');
  tile.dataset.id = a.id;
  tile.tabIndex = 0;
  tile.setAttribute('role', 'button');

  const art = document.createElement('div'); art.className = 'arcx-art';
  const fb = document.createElement('span'); fb.className = 'img-fb'; fb.textContent = initials(a.name);
  art.appendChild(fb);
  if (a.image_name) {
    const im = document.createElement('img');
    im.loading = 'lazy'; im.alt = '';
    im.src = arcaneImgSrc(a.image_name);
    im.onload = () => art.classList.add('has-img');
    im.onerror = () => im.remove();
    art.appendChild(im);
  }

  const nm = document.createElement('a');
  nm.className = 'arcx-name'; nm.textContent = a.name;
  nm.href = a.wiki_url || wikiUrl(a.name);
  nm.target = '_blank'; nm.rel = 'noopener noreferrer';
  nm.title = `${a.name} — open the wiki page`;

  // Effet au rang max (`arcane.description`, dernier palier) — l'info qu'on vient chercher.
  // `white-space:pre-line` : les effets sont multi-lignes (« On Energy Pickup: » + le détail), le
  // jeu les met sur 2 lignes aussi.
  const eff = document.createElement('p'); eff.className = 'arcx-eff';
  eff.textContent = (a.description || '').trim();

  const pips = document.createElement('div'); pips.className = 'arcx-pips';
  for (let i = 1; i <= maxRankOf(a); i++) {
    const p = document.createElement('button');
    p.type = 'button'; p.className = 'arcx-pip'; p.dataset.r = i;
    pips.appendChild(p);
  }

  tile.append(art, nm, eff, pips);
  paintTile(tile, a);
  return tile;
}

function paintTile(tile, a) {
  const rank = a.rank ?? 0;
  const max = maxRankOf(a);
  tile.className = 'arcx-tile ' + (RAR_KEY[a.rarity] ? 'r-' + RAR_KEY[a.rarity] : 'r-common')
    + (collected(a) ? (upgraded(a) ? ' is-upgraded' : ' is-collected') : ' is-missing');
  // Infobulle STYLÉE (2026-09-16, `.tip-pop` déjà générique sur `[data-tip]`, `white-space:pre-line`
  // restitue les vrais sauts de ligne) : l'effet est déjà dans la tuile, mais long il y est tronqué
  // (clamp CSS) → le tip porte le texte ENTIER, plus ce que fait le clic.
  const eff = (a.description || '').trim();
  tile.dataset.tip = `${a.name}${eff ? '\n\n' + eff : ''}\n\n${collected(a) ? `Rank ${rank}/${max} — click to remove from collection` : 'Not collected — click to collect'}`;
  tile.setAttribute('aria-label', collected(a)
    ? `${a.name}: collected, rank ${rank} of ${max}. Click to remove from collection.`
    : `${a.name}: not collected. Click to collect.`);
  tile.querySelectorAll('.arcx-pip').forEach((p) => {
    const n = +p.dataset.r;
    p.classList.toggle('on', n <= rank);
    p.title = `Set rank ${n === rank ? n - 1 : n}`;
    p.setAttribute('aria-label', `${a.name}: set rank ${n === rank ? n - 1 : n} of ${max}`);
  });
}

function syncSeg() {
  $$('#arcOwnFilter button').forEach((b) => b.classList.toggle('on', b.dataset.v === filter.own));
}
