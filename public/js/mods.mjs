// public/js/mods.mjs — onglet « Mods » : collection de TOUS les mods du jeu, triable par
// catégorie, avec possession par mod (3 états : manquant / possédé / maxé). Feuille du graphe
// front (importe core.mjs seul). Données : GET /api/mods/collection ; toggle : PUT /api/mods/:id.
// Auto-détection impossible (le profil public Warframe n'expose pas l'inventaire de mods) → saisie
// manuelle ; l'import de profil coche seulement les mods ÉQUIPÉS repérés (cf. routes/account.mjs).

import { $, $$, api, esc, showModCard, debounce, toast, modCardBase, IMG_BASE, initials, wikiUrl } from './core.mjs';

const RAR_KEY = { Common: 'common', Uncommon: 'uncommon', Rare: 'rare', Legendary: 'legendary' };
// Cycle de possession au clic sur le bouton d'état : manquant → possédé → maxé → manquant.
const NEXT_STATE = { missing: 'owned', owned: 'maxed', maxed: 'missing' };
const stateOf = (m) => (m.maxed ? 'maxed' : m.owned ? 'owned' : 'missing');

let mods = [];        // catalogue complet + possession
let categories = [];  // [{key,label}] ordre d'affichage (serveur)
let loaded = false;
// Tuile « Riven » du rail : PAS une catégorie de mod (rivens = table user_riven dédiée, aucun
// mod n'a `categories.includes('riven')`) → état d'affichage à part, jamais persisté
// (localStorage ne garde que le dernier filtre de catégorie DE MOD). rivenCount vient d'un fetch
// séparé (l'inventaire de rivens n'est pas dans /api/mods/collection).
let rivenActive = false;
let rivenCount = null;
const filter = {
  cat: localStorage.getItem('wf_mods_cat') || '',       // '' = toutes
  own: localStorage.getItem('wf_mods_own') || '',       // '' | owned | missing | maxed
  q: '',
};

export async function loadMods() {
  if (!loaded) {
    try {
      const d = await api('/api/mods/collection');
      mods = d.mods || [];
      categories = d.categories || [];
      loaded = true;
    } catch { toast('Could not load your mods.'); return; }
    wireOnce();
  }
  // Compte de la tuile Riven : hors du fetch mods (table à part), refait à chaque ouverture de
  // l'onglet (léger, et reflète un riven ajouté/retiré depuis la dernière visite).
  api('/api/rivens').then((d) => { rivenCount = (d.items || []).length; renderRail(); }).catch(() => {});
  render();
}

function wireOnce() {
  const search = $('#modsSearch');
  search.value = filter.q;
  search.addEventListener('input', debounce(() => { filter.q = search.value.trim().toLowerCase(); renderGrid(); }, 160));

  $('#modsOwnFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    filter.own = b.dataset.v;
    localStorage.setItem('wf_mods_own', filter.own);
    syncSeg();
    renderGrid();
  });

  // Rail de catégories : délégation (boutons rendus par renderRail). La tuile Riven (dernière) ne
  // filtre pas la grille : elle bascule tout le pane sur la collection de rivens (#modsRivenPane,
  // possédée par app.js — mods.mjs ne peut pas importer rivens.mjs, cf. règle des feuilles) via
  // l'événement 'mods:railcat' ; toute AUTRE catégorie ferme cette vue si elle était ouverte.
  $('#modsRail').addEventListener('click', (e) => {
    const b = e.target.closest('.modx-cat'); if (!b) return;
    rivenActive = b.dataset.cat === 'riven';
    if (!rivenActive) {
      filter.cat = b.dataset.cat;
      localStorage.setItem('wf_mods_cat', filter.cat);
    }
    render();
    document.dispatchEvent(new CustomEvent('mods:railcat', { detail: { cat: rivenActive ? 'riven' : filter.cat } }));
  });

  // Grille : clic carte = voir le mod en grand (lightbox) ; bouton d'état = cycle possession
  // (contrôle SÉPARÉ, stoppe la propagation pour ne pas aussi ouvrir la lightbox).
  syncSeg(); // reflète le filtre restauré du localStorage

  const grid = $('#modsGrid');
  grid.addEventListener('click', onGridClick);
  grid.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('modx-card')) {
      e.preventDefault(); openCard(e.target);
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('modx-state-btn')) {
      e.preventDefault(); e.stopPropagation(); cycleCard(e.target.closest('.modx-card'));
    }
  });
}

function onGridClick(e) {
  const stateBtn = e.target.closest('.modx-state-btn');
  if (stateBtn) { e.stopPropagation(); cycleCard(stateBtn.closest('.modx-card')); return; }
  const card = e.target.closest('.modx-card');
  if (card) openCard(card);
}

function openCard(card) {
  const m = mods.find((x) => x.id === +card.dataset.id);
  if (m) showModCard({ name: m.name, card: modCardBase(m) + 'Mod.png', image: m.image_name, wiki: m.wiki_url || wikiUrl(m.name), acqId: m.id });
}

async function cycleCard(card) {
  const id = +card.dataset.id;
  const m = mods.find((x) => x.id === id); if (!m) return;
  const next = NEXT_STATE[stateOf(m)];
  const prev = { owned: m.owned, maxed: m.maxed };
  // Optimiste : on peint tout de suite, on rétablit si le serveur refuse.
  m.owned = next !== 'missing';
  m.maxed = next === 'maxed';
  paintCard(card, m);
  renderRail(); renderStat();
  try {
    await api(`/api/mods/${id}`, { method: 'PUT', body: { state: next } });
  } catch {
    Object.assign(m, prev);
    paintCard(card, m); renderRail(); renderStat();
    toast('Could not save that mod.');
    return;
  }
  // Sous le filtre de possession, un mod peut sortir de la vue (ex. « Missing » → coché possédé).
  if (filter.own && !passesOwn(m)) renderGrid();
}

// ---- Filtrage ----
function passesOwn(m) {
  if (filter.own === 'owned') return m.owned;
  if (filter.own === 'missing') return !m.owned;
  if (filter.own === 'maxed') return m.maxed;
  return true;
}
function passes(m) {
  if (filter.cat && !m.categories.includes(filter.cat)) return false;
  if (filter.q && !m.name.toLowerCase().includes(filter.q)
    && !(m.description || '').toLowerCase().includes(filter.q)) return false;
  return passesOwn(m);
}

// ---- Rendu ----
function render() { renderRail(); renderStat(); renderGrid(); }

function renderStat() {
  const total = mods.length;
  const owned = mods.filter((m) => m.owned).length;
  const maxed = mods.filter((m) => m.maxed).length;
  const pct = total ? Math.round((owned / total) * 100) : 0;
  const host = $('#modsStat');
  host.replaceChildren(
    statCell(`${owned}`, `/ ${total} owned`, 'owned'),
    statCell(`${maxed}`, 'maxed', ''),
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

// Signature : chaque catégorie = un pavé avec compteur possédé/total + jauge d'énergie remplie
// (owned/total) ; clic = filtre. Écho des barres de complétion de l'orbiter (Home).
function renderRail() {
  const host = $('#modsRail');
  // Un mod peut compter dans PLUSIEURS catégories (ex. compat PRIMARY → rifle+shotgun+sniper+bow)
  // → la somme des totaux par catégorie dépasse le nombre de mods distincts (attendu).
  const counts = new Map();
  for (const m of mods) {
    for (const cat of m.categories) {
      const c = counts.get(cat) || { owned: 0, total: 0 };
      c.total++; if (m.owned) c.owned++;
      counts.set(cat, c);
    }
  }
  const frag = document.createDocumentFragment();
  frag.appendChild(railCell({ key: '', label: 'All' }, { owned: mods.filter((m) => m.owned).length, total: mods.length }));
  for (const cat of categories) {
    const c = counts.get(cat.key);
    if (!c || !c.total) continue; // catégorie sans mod dans le catalogue → masquée
    frag.appendChild(railCell(cat, c));
  }
  frag.appendChild(rivenRailCell());
  host.replaceChildren(frag);
}
function railCell(cat, c) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'modx-cat' + (!rivenActive && filter.cat === cat.key ? ' on' : '');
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
  b.title = `${cat.label} — ${c.owned} of ${c.total} owned`;
  return b;
}
// Tuile Riven, dernière du rail : pas de fraction ni de jauge (les rivens n'ont pas de « total du
// catalogue » à compléter, contrairement aux mods) — juste le compte de la collection.
function rivenRailCell() {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'modx-cat' + (rivenActive ? ' on' : '');
  b.dataset.cat = 'riven';
  const lab = document.createElement('span'); lab.className = 'modx-cat-l'; lab.textContent = 'Riven';
  const num = document.createElement('span'); num.className = 'modx-cat-n'; num.textContent = rivenCount == null ? '…' : String(rivenCount);
  b.append(lab, num);
  b.title = 'Log and grade your rivens';
  return b;
}

function renderGrid() {
  const grid = $('#modsGrid');
  const list = mods.filter(passes);
  $('#modsEmpty').hidden = list.length > 0;
  const frag = document.createDocumentFragment();
  for (const m of list) frag.appendChild(cardEl(m));
  grid.replaceChildren(frag);
}

function cardEl(m) {
  const card = document.createElement('div');
  card.className = 'modx-card';
  card.dataset.id = m.id;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');

  // Carte COMPLÈTE (portrait wiki « <Nom>Mod.png »), pas juste l'illustration carrée — même
  // source/repli qu'acquisition.mjs acqModCardImg. image_name (art carré, SANS nom/cadre peints
  // dedans — juste la vignette gameplay) sert de secours si la carte wiki manque (~8 mods sans
  // wiki_url, page wiki introuvable) ; initiales si les deux échouent. **Piège vérifié** : le
  // repli est carré ET la boîte `.modx-art` est carrée → `object-fit:contain` le remplit BORD À
  // BORD (aucun letterboxing, contrairement à la carte portrait) → rendu qui semble « cassé »
  // (pas de cadre/nom, capture gameplay plein cadre) malgré un fetch 200 réussi. Distingué par la
  // classe `.is-illustration` (retrait visuel + nom en légende, cf. CSS) — la vraie carte n'a PAS
  // besoin de texte, son propre visuel porte déjà le nom.
  card.title = m.name; // tooltip a11y dans tous les cas
  const art = document.createElement('div'); art.className = 'modx-art';
  const fb = document.createElement('span'); fb.className = 'img-fb'; fb.textContent = initials(m.name);
  art.appendChild(fb);
  const im = document.createElement('img');
  im.loading = 'lazy'; im.alt = m.name;
  const base = modCardBase(m);
  im.src = IMG_BASE + base + 'Mod.png';
  im.onload = () => art.classList.add('has-img');
  im.onerror = () => {
    // Le tiret n'est PAS toujours gardé côté wiki (incohérent d'une page à l'autre — vérifié :
    // « Anti-Grav Array » le garde, « Anti-V » non). 2e essai SANS tiret avant de renoncer à la
    // carte complète (attrape ce résidu sans avoir à deviner lequel des deux à l'avance).
    if (base.includes('-') && im.dataset.step !== 'nohyphen') {
      im.dataset.step = 'nohyphen'; im.src = IMG_BASE + base.replace(/-/g, '') + 'Mod.png'; return;
    }
    if (m.image_name && im.dataset.step !== 'fallback') {
      im.dataset.step = 'fallback'; art.classList.add('is-illustration'); im.src = IMG_BASE + m.image_name;
    } else im.remove();
  };
  art.appendChild(im);
  // Légende visible SEULEMENT en repli illustration (`.is-illustration`, cf. CSS) — la vraie
  // carte porte déjà son nom peint dedans, la redire ferait doublon.
  const cap = document.createElement('span'); cap.className = 'modx-fb-name'; cap.textContent = m.name;
  art.appendChild(cap);
  card.appendChild(art);

  // Barre d'état (possession) SOUS l'image, pas dessus — la carte a déjà sa propre bordure
  // peinte dans l'illustration wiki, une pastille superposée l'aurait doublée. Contrôle DÉDIÉ,
  // distinct du clic carte (qui ouvre la lightbox) : texte clair (Missing/Owned/Maxed), cliquable.
  // Vrai <button> DANS un div[role=button] (jamais <button> dans <button>, cf. règles HTML projet).
  const stateBtn = document.createElement('button');
  stateBtn.type = 'button'; stateBtn.className = 'modx-state-btn';
  const dot = document.createElement('span'); dot.className = 'modx-state-dot';
  const lab = document.createElement('span'); lab.className = 'modx-state-lab';
  stateBtn.append(dot, lab);
  card.appendChild(stateBtn);

  paintCard(card, m);
  return card;
}

// Applique l'état visuel (classes rareté + possession) à une carte déjà montée. Le nom n'est plus
// rendu en texte libre (la carte du mod le porte déjà visuellement, cf. `title`/`alt`) mais l'état
// de possession reste explicite en texte dans `.modx-state-btn` (Missing/Owned/Maxed), qui pilote
// aussi le cycle au clic.
function paintCard(card, m) {
  card.className = 'modx-card ' + (RAR_KEY[m.rarity] ? 'r-' + RAR_KEY[m.rarity] : 'r-common')
    + ' is-' + stateOf(m);
  const btn = card.querySelector('.modx-state-btn');
  if (btn) {
    const label = m.maxed ? 'Maxed' : m.owned ? 'Owned' : 'Missing';
    btn.querySelector('.modx-state-lab').textContent = label;
    btn.title = 'Click to change';
    btn.setAttribute('aria-label', `${m.name}: ${label}. Click to change.`);
  }
}

function syncSeg() {
  $$('#modsOwnFilter button').forEach((b) => b.classList.toggle('on', b.dataset.v === filter.own));
}
