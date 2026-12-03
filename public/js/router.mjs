// router.mjs — Grammaire d'URL (hash) de l'app. Module PUR : aucune dépendance, aucun accès
// au DOM ni à `location`. Parse et formate, rien d'autre → testable (test/router.test.mjs).
//
// Hash choisi plutôt que l'History API : le serveur (`server.mjs`) sert du statique + un
// dispatcher `/api` ; une vraie URL `/loadouts` exigerait un catch-all renvoyant index.html
// et risquerait la collision avec `/api`, `/img`, `/icons`. Le hash ne quitte jamais le client.
//
// Grammaire :
//   #build=<token>                 vue de build partagé (publique, court-circuite l'auth)
//   #players[/<username>]          annuaire des profils publics / dossier d'un joueur
//   #<tab>[/<sub>][?item=<id>]     onglet, sous-onglet, modale d'objet
//   #<tab>[/<sub>][?modular=<id|new>]
//
// L'URL dit OÙ on est, pas COMMENT ça s'affiche : filtres, tri, scroll restent en localStorage.

// Onglets et leurs sous-onglets valides (miroir de `.tab[data-tab]` / `[data-sub]` d'index.html).
export const ROUTE_TABS = {
  home: [],
  // Liches déplacé dans l'Arsenal (2026-08-28, demandé) : dernier sous-onglet, plus d'onglet
  // principal dédié.
  arsenal: ['items', 'loadouts', 'helminth', 'mods', 'arcanes', 'liches'],
  railjack: ['ship', 'plexus'],
  tasks: ['tasks', 'goals'],
  // Alerts : ex-page unique + jump-nav sticky → vrais sous-onglets routés (2026-08-28, demandé
  // « système de tabs équivalent »), groupés par fetch/mise en page existante plutôt qu'un par
  // section de l'ancienne nav. 3 sous-onglets → 2 (2026-08-29, demandé « fusionner Open World/
  // Arbitration/Bounties dans Alert ») : cycles = Open Worlds+Arbitration+Bounties (tournent tous
  // les 3, même esprit d'« événement qui cycle »), circuit = Circuit+Void Trader (items/mods, pas
  // un cycle temporel — nature différente, reste à part, cf. worldstate.mjs). 3e sous-onglet
  // « bounty-alerts » (2026-09-13, demandé « onglet dédié au paramétrage d'alerte de bounties ») :
  // règles utilisateur (zone/type de mission/objectif/palier minimum), distinct du board live —
  // même esprit que Fissures/Relics/Resurgence (3 sous-onglets, 1 domaine, panneaux séparés).
  alerts: ['cycles', 'bounty-alerts', 'circuit'],
  fissures: ['fissures', 'relics', 'resurgence'],
  duviri: [],
  syndicates: [],
  // Acquisition : Codex (recherche read-only d'origine) | Cosmetics (2026-08-29, demandé) — même
  // patron que fissures/alerts (sous-onglets routés, panes .ac-pane).
  acquisition: ['codex', 'cosmetics', 'glyphs'],
  admin: [],
};

const SHARE_RE = /^build=([a-f0-9]{16,64})$/;
const ID_RE = /^[1-9][0-9]{0,8}$/; // entier positif borné (pas de 0, pas de « 007 », pas d'overflow)

// Découpe « path?query » sans URL/URLSearchParams (le hash n'est pas une URL valide seule).
function splitQuery(s) {
  const i = s.indexOf('?');
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
}

function parseQuery(q) {
  const out = {};
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? '' : part.slice(i + 1);
    try { out[decodeURIComponent(k)] = decodeURIComponent(v); } catch { /* %-séquence cassée : ignorée */ }
  }
  return out;
}

// Modale portée par la query. `modular=new` = brouillon de création (aucun id encore).
function parseModal(q) {
  if (ID_RE.test(q.item || '')) return { type: 'item', id: Number(q.item) };
  if (q.modular === 'new') return { type: 'modular', id: 'new' };
  if (ID_RE.test(q.modular || '')) return { type: 'modular', id: Number(q.modular) };
  return null;
}

// hash (avec ou sans « # ») → route, ou null si vide/inconnu (l'appelant décide du repli).
export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;

  const share = raw.match(SHARE_RE);
  if (share) return { kind: 'share', token: share[1] };

  const [path, query] = splitQuery(raw);
  let segs;
  try { segs = path.split('/').filter(Boolean).map(decodeURIComponent); }
  catch { return null; } // %-séquence invalide → hash bricolé à la main, on ignore
  if (!segs.length) return null;

  if (segs[0] === 'players') return { kind: 'players', username: segs[1] || null };

  const tab = segs[0];
  if (!Object.hasOwn(ROUTE_TABS, tab)) return null;
  const subs = ROUTE_TABS[tab];
  const sub = subs.includes(segs[1]) ? segs[1] : null; // sous-onglet inconnu → ignoré, pas d'échec
  return { kind: 'app', tab, sub, modal: parseModal(parseQuery(query)) };
}

// route → hash canonique (« # » inclus). Route invalide → '#home' (jamais d'URL cassée écrite).
export function formatRoute(r) {
  if (!r) return '#home';
  if (r.kind === 'share') return `#build=${r.token}`;
  if (r.kind === 'players') return r.username ? `#players/${encodeURIComponent(r.username)}` : '#players';
  if (r.kind !== 'app' || !Object.hasOwn(ROUTE_TABS, r.tab)) return '#home';

  let h = '#' + r.tab;
  if (r.sub && ROUTE_TABS[r.tab].includes(r.sub)) h += '/' + r.sub;
  const m = r.modal;
  if (m && m.type === 'item' && ID_RE.test(String(m.id))) h += `?item=${m.id}`;
  if (m && m.type === 'modular') {
    if (m.id === 'new') h += '?modular=new';
    else if (ID_RE.test(String(m.id))) h += `?modular=${m.id}`;
  }
  return h;
}

// Deux routes désignent-elles le même endroit ? (comparaison sur le hash canonique)
export function sameRoute(a, b) { return formatRoute(a) === formatRoute(b); }
