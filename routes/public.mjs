// routes/public.mjs — routes lisibles SANS authentification : /api/meta, /api/versions,
// /api/alerts, /api/bounties. (/api/config et /api/auth sont traités en amont dans server.mjs.)
// N'écrit une réponse que si seg[0] correspond ; sinon le dispatcher poursuit vers la barrière
// d'authentification.

import { eraRelicTiers } from '../src/fissures.mjs';
import { relicValue } from '../src/relic-value.mjs';
import { mapThumbName, MAP_THUMB_HI } from '../src/duviri-map.mjs';
import { baseWeaponKey } from '../public/js/riven-meta.mjs';

// Le Circuit annonce des Warframes/armes Incarnon déjà possédées ou non (demandé) : `getCircuit()`
// est un cache GLOBAL (30 min, partagé entre users) → jamais muter ses objets, on reconstruit
// des tableaux neufs avec `owned` par requête, propre à l'utilisateur courant (`owned:false`
// systématique côté invité/non connecté, sans requête). Normal (Warframes) → `owned` = possédée
// (`user_item.owned`). Steel Path (armes Incarnon Genesis) → « possédé » n'a de sens que si
// l'ADAPTATEUR est EN POCHE (`user_item.incarnon_owned` — récompense Circuit déjà réclamée,
// PAS le simple fait de détenir l'arme de base : signalé sur capture, Dual Toxocyst « Owned »
// ON mais Incarnon Genesis « Not installed » ≠ possédée côté Circuit). `incarnon_owned` couvre
// aussi le cas installé (la route PUT /items/:id/incarnon force owned=1 dès installed=1, cf.
// routes/catalog.mjs) : sans lui, un adaptateur farmé-mais-pas-encore-posé réapparaissait « à
// farmer » sur le Circuit alors qu'il n'y a plus rien à y récupérer pour cette arme (2e retour,
// « il faudrait avoir owned sur l'incarnon pour faire fonctionner l'autre feature »).
// Steel Path PARTAGÉ PAR FAMILLE (2026-09-06, signalé « le Braton n'est pas noté possédé car
// l'incarnon est sur le Braton Vandal ») : l'adaptateur Incarnon Genesis n'est PAS spécifique à
// UNE variante — DE le partage entre Braton/Braton Prime/Braton Vandal (même mécanique déjà
// vérifiée/documentée côté import d'inventaire, `collectBuiltWeaponUniqueNames`/EvolutionProgress,
// routes/account.mjs) : un joueur qui a posé son adaptateur sur la Vandal n'a plus rien à
// « refarmer » pour la variante nommée par la récompense Circuit. `baseWeaponKey` (déjà utilisée
// pour la même normalisation Prime/Vandal/Wraith/… côté rivens/import) regroupe par famille au
// lieu de comparer l'id EXACT de la récompense.
function annotateCircuitOwnership(db, user, circuit) {
  const normalOwned = (() => {
    const ids = (circuit.normal || []).map((r) => r.id).filter(Boolean);
    if (!user || !ids.length) return new Set();
    const placeholders = ids.map(() => '?').join(',');
    return new Set(db.prepare(
      `SELECT item_id FROM user_item WHERE user_id=? AND owned=1 AND item_id IN (${placeholders})`
    ).all(user.id, ...ids).map((r) => r.item_id));
  })();
  const hardOwnedFamilies = (() => {
    if (!user) return new Set();
    const rows = db.prepare(
      'SELECT i.name FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.incarnon_owned=1'
    ).all(user.id);
    return new Set(rows.map((r) => baseWeaponKey(r.name)));
  })();
  const normalList = (circuit.normal || []).map((r) => ({ ...r, owned: r.id != null && normalOwned.has(r.id) }));
  const hardList = (circuit.hard || []).map((r) => ({ ...r, owned: r.name != null && hardOwnedFamilies.has(baseWeaponKey(r.name)) }));
  return { ...circuit, normal: normalList, hard: hardList };
}

// Baro (Void Trader) : demandé, marquer les mods Primed déjà possédés comme le fait le Circuit
// ci-dessus. `getVoidTrader()` est aussi un cache GLOBAL (10 min, partagé) → même règle : jamais
// muter ses objets, reconstruire un tableau `primeMods` neuf avec `owned` par requête. Possession
// = `user_mod.owned` (page Mods de l'Arsenal, vrai depuis owned OU maxed — `m.owned` front est
// déjà `next!=='missing'`, cf. public/js/mods.mjs), résolue via `modId` posé serveur
// (voidTraderModImage, server.mjs) au moment où le manifeste est apparié à la table `mod`.
function annotateBaroOwnership(db, user, voidTrader) {
  if (!voidTrader || !Array.isArray(voidTrader.primeMods) || !voidTrader.primeMods.length) return voidTrader;
  const ids = voidTrader.primeMods.map((m) => m.modId).filter(Boolean);
  let owned = new Set();
  if (user && ids.length) {
    const placeholders = ids.map(() => '?').join(',');
    owned = new Set(db.prepare(
      `SELECT mod_id FROM user_mod WHERE user_id=? AND owned=1 AND mod_id IN (${placeholders})`
    ).all(user.id, ...ids).map((r) => r.mod_id));
  }
  return { ...voidTrader, primeMods: voidTrader.primeMods.map((m) => ({ ...m, owned: m.modId != null && owned.has(m.modId) })) };
}

export async function handle(ctx, req, res, seg, method, url, mainlineMajor, latest) {
  const {
    json, db, getUser, getMeta, getVersions, safeJsonArr,
    getArbitration, getCycles, computeSingleCycle, getCircuit, getVoidTrader, getBounties, getFissures, getResurgence, getMarketPrices,
    EXCALIBUR_PRIME_UNAME, excaliburPrimeHidden,
  } = ctx;

  // /api/meta — stats catalogue (public) + stats perso si connecté
  if (seg[0] === 'meta' && method === 'GET') {
    const user = getUser(req);
    // `stats.items`/`owned` alimentent le statbar « Cataloged items / Owned » (renderStats,
    // core.mjs) — c'est la complétion PERSO, pas juste une taille de catalogue : Excalibur Prime
    // masqué en sort donc aussi ici, pas seulement de Home (cf. hide_excalibur_prime).
    const hideExcal = user ? excaliburPrimeHidden(user.id) : false;
    const excalClause = hideExcal ? "AND i.unique_name != '" + EXCALIBUR_PRIME_UNAME + "'" : '';
    const stats = {
      items: db.prepare(`SELECT COUNT(*) c FROM item i WHERE 1=1 ${excalClause}`).get().c,
      versions: db.prepare('SELECT COUNT(*) c FROM game_version').get().c,
      owned: 0, configs: 0, helminthOwned: 0, incarnonUnlocked: 0, incarnonOwned: 0, incarnonTotal: 0, modular: 0,
    };
    stats.incarnonTotal = db.prepare('SELECT COUNT(*) c FROM item WHERE is_incarnon=1').get().c;
    if (user) {
      stats.owned = db.prepare(`SELECT COUNT(*) c FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.owned=1 ${excalClause}`).get(user.id).c;
      stats.configs = db.prepare('SELECT COUNT(*) c FROM config WHERE user_id=?').get(user.id).c;
      stats.configsWip = db.prepare("SELECT COUNT(*) c FROM config WHERE user_id=? AND (status='in_progress' OR status IS NULL)").get(user.id).c;
      stats.configsToBuild = db.prepare("SELECT COUNT(*) c FROM config WHERE user_id=? AND status='to_build'").get(user.id).c;
      stats.configsDone = db.prepare("SELECT COUNT(*) c FROM config WHERE user_id=? AND status='done'").get(user.id).c;
      stats.helminthOwned = db.prepare('SELECT COUNT(*) c FROM user_helminth WHERE user_id=? AND owned=1').get(user.id).c;
      stats.modular = db.prepare('SELECT COUNT(*) c FROM user_modular WHERE user_id=?').get(user.id).c;
      stats.incarnonOwned = db.prepare('SELECT COUNT(*) c FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.owned=1 AND i.is_incarnon=1').get(user.id).c;
      stats.incarnonUnlocked = db.prepare('SELECT COUNT(*) c FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.incarnon=1 AND i.is_incarnon=1').get(user.id).c;
    }
    return json(res, {
      enrichedAt: getMeta('enriched_at'), source: getMeta('source'),
      latestVersion: latest, mainlineMajor, stats,
    });
  }

  // /api/versions — lignes mainline/hotfix
  if (seg[0] === 'versions' && method === 'GET') {
    return json(res, { latest, mainlineMajor, lines: getVersions().lines });
  }

  // /api/alerts — alertes de jeu (arbitration + cycles open world, public).
  // Les deux sources sont indépendantes : l'échec de l'une n'invalide pas l'autre.
  if (seg[0] === 'alerts' && method === 'GET') {
    const [arb, cyc, cir, baro] = await Promise.allSettled([
      getArbitration(), getCycles(), getCircuit(), getVoidTrader(),
    ]);
    if (arb.status === 'rejected') console.error('arbitration fetch failed', arb.reason);
    if (cyc.status === 'rejected') console.error('cycles fetch failed', cyc.reason);
    if (cir.status === 'rejected') console.error('circuit fetch failed', cir.reason);
    if (baro.status === 'rejected') console.error('void trader fetch failed', baro.reason);
    const circuit = cir.status === 'fulfilled' ? cir.value : null;
    const voidTrader = baro.status === 'fulfilled' ? baro.value : null;
    return json(res, {
      arbitration: arb.status === 'fulfilled' ? arb.value : null,
      cycles: cyc.status === 'fulfilled' ? cyc.value : [],
      circuit: circuit ? annotateCircuitOwnership(db, getUser(req), circuit) : null,
      voidTrader: voidTrader ? annotateBaroOwnership(db, getUser(req), voidTrader) : null,
    }, 200, { 'Cache-Control': 'no-store' });
  }

  // /api/duviri — carte interactive de Duviri (catalogue) + humeur courante de la Spirale.
  // Bare GET uniquement, PUBLIC (consultable sans session, comme la liste de fissures) ; le suivi
  // de collection est authentifié (`/api/duviri/progress`, routes/duviri.mjs) et retombe sur la
  // barrière. La carte vit dans `meta.duviri_map` (écrite à l'enrich) : meta absente → `map:null`,
  // le front affiche « carte indisponible, relancer l'enrich » plutôt que de casser.
  // L'humeur vient du MÊME cache de cycles que l'onglet Alerts (aucun fetch supplémentaire).
  if (seg[0] === 'duviri' && !seg[1] && method === 'GET') {
    let map = null;
    try { map = JSON.parse(getMeta('duviri_map') || 'null'); } catch { map = null; }
    // Le front ne compose pas le nom de fichier lui-même : on lui donne les noms de VIGNETTE à
    // demander au proxy (l'original wiki fait 8 Mo, cf. mapThumbName / THUMB_RE côté serveur).
    // Deux définitions : `imageFile` au premier rendu, `imageFileHi` échangée à la volée par le
    // front dès qu'on zoome pour de bon (cf. MAP_THUMB_HI).
    if (map?.image) {
      map = { ...map, imageFile: mapThumbName(map.image), imageFileHi: mapThumbName(map.image, MAP_THUMB_HI) };
    }
    // La carte est LOCALE (meta) ; la spirale, elle, dépend du réseau. `getCycles()` peut prendre
    // jusqu'à ~20 s quand warframestat est injoignable (2 tentatives × 10 s avant son propre repli
    // mathématique) — sans garde, une simple coupure retenait toute la carte en otage. On lui
    // laisse 3 s ; passé ce délai on renvoie le cycle CALCULÉ localement (`computeSingleCycle`,
    // mêmes époques que le repli interne de getCycles) plutôt que rien : la Spirale est
    // déterministe, il n'y a aucune raison d'afficher « unavailable » pendant que le réseau traîne.
    // Le fetch continue en fond et remplit le cache → la requête suivante ressert la donnée live.
    let spiral = null;
    try {
      const cycles = await Promise.race([
        getCycles(),
        new Promise((r) => setTimeout(() => r(null), 3000)),
      ]);
      spiral = (cycles ? cycles.find((c) => c.key === 'duviri') : null) || computeSingleCycle('duviri');
    } catch (e) {
      console.error('duviri cycle fetch failed', e);
      spiral = computeSingleCycle('duviri');
    }
    return json(res, { map, spiral }, 200, { 'Cache-Control': 'no-store' });
  }

  // /api/fissures — Fissures Void (normales + Acier + Void Storms), publiques. Liste seule ;
  // les préférences par nœud (favori/masqué/tags) sont authentifiées (routes/fissures.mjs).
  // Bare GET uniquement : /api/fissures/prefs retombe sur la barrière → route authentifiée.
  if (seg[0] === 'fissures' && !seg[1] && method === 'GET') {
    try {
      return json(res, await getFissures(), 200, { 'Cache-Control': 'no-store' });
    } catch (e) {
      console.error('fissures fetch failed', e);
      return json(res, { eras: [], fissures: [], unavailable: true }, 200, { 'Cache-Control': 'no-store' });
    }
  }

  // /api/relics — reliques Void valorisées (onglet Relics, sous Fissures). Chaque relique porte
  // sa `value` (pic + espérance, en plat ET ducats — cf. src/relic-value.mjs) ; le plat vient du
  // cache warframe.market (pièces Prime, cf. relicPriceItems), les ducats du catalogue (statiques).
  // `missionsByTier` = missions actuellement ouvrables par tier (fissures live regroupées par tier
  // via eraRelicTiers, ex. une fissure Omnia sert Lith/Meso/Neo/Axi) → le front joint par `tier`.
  // Public, bare GET (tri/filtre vaulted côté client). fetchedAt/refreshing = fraîcheur des prix.
  if (seg[0] === 'relics' && !seg[1] && method === 'GET') {
    const mkt = getMarketPrices();
    const platOf = (name) => {
      const e = mkt.prices[name];
      return e && typeof e.plat === 'number' ? e.plat : null;
    };
    const rows = db.prepare('SELECT name, tier, vaulted, image_name, rewards FROM relic WHERE rewards IS NOT NULL ORDER BY name').all();
    const relics = rows.map((r) => ({
      name: r.name, tier: r.tier, vaulted: !!r.vaulted, image: r.image_name,
      value: relicValue(safeJsonArr(r.rewards), platOf),
    }));
    // Missions ouvrables par tier (fissures live). Échec de fissures → objet vide (non bloquant).
    const missionsByTier = {};
    try {
      const fz = await getFissures();
      for (const f of (fz && fz.fissures) || []) {
        const m = { nodeName: f.nodeName, planet: f.planet, missionType: f.missionType, era: f.era, steelPath: f.steelPath, storm: f.storm, minLevel: f.minLevel, maxLevel: f.maxLevel, expiry: f.expiry };
        for (const t of eraRelicTiers(f.era)) (missionsByTier[t] ||= []).push(m);
      }
    } catch (e) { console.error('relics fissures fetch failed', e); }
    return json(res, {
      relics, missionsByTier,
      prices: { fetchedAt: mkt.fetchedAt, refreshing: mkt.refreshing },
    }, 200, { 'Cache-Control': 'no-store' });
  }

  // /api/resurgence — rotation Prime Resurgence en cours (Varzia) : frames/armes/cosmétiques/
  // packs de l'offre du moment (prix Aya/Regal Aya réels), ses 6 reliques valorisées (même
  // relicValue que l'onglet Relics), et la fenêtre suivante (révélée seulement une fois son
  // teaser passé, comme en jeu — cf. getResurgence/src/prime-resurgence.mjs). Bare GET, PUBLIC
  // comme le Circuit (`annotateCircuitOwnership`) : `getResurgence()` est un cache GLOBAL (15 min,
  // partagé entre users) → jamais muter ses objets, on reconstruit `current.items` avec `owned`
  // PROPRE à l'utilisateur courant (`owned:false` en invité/non connecté, sans requête) pour la
  // case à cocher des cartes (format Arsenal Items, demandé). `id` = id `item`/`cosmetic` selon
  // `kind` ('frame'/'weapon' → user_item, 'cosmetic' → user_cosmetic) ; un « other » (ship deco/
  // bundle jamais catalogué) n'a pas d'id mais porte une `key` stable → user_resurgence_item
  // (table dédiée, cf. src/db.mjs, aucune FK catalogue possible pour ces objets).
  if (seg[0] === 'resurgence' && !seg[1] && method === 'GET') {
    try {
      const data = await getResurgence();
      if (!data) return json(res, { current: null, next: null, unavailable: true }, 200, { 'Cache-Control': 'no-store' });
      const user = getUser(req);
      const items = data.current.items || [];
      const catalogIds = items.filter((it) => it.id != null && (it.kind === 'frame' || it.kind === 'weapon')).map((it) => it.id);
      // Un « cosmetic_set » (bundle d'armure résolu vers ses vraies pièces, cf.
      // resolveArmorSetPieces) verse ses pieceIds dans le MÊME lookup qu'un cosmétique simple —
      // c'est littéralement user_cosmetic pour les deux, aucune raison d'avoir 2 requêtes.
      const cosmeticIds = [
        ...items.filter((it) => it.id != null && it.kind === 'cosmetic').map((it) => it.id),
        ...items.filter((it) => it.kind === 'cosmetic_set').flatMap((it) => it.pieceIds || []),
      ];
      const otherKeys = items.filter((it) => it.kind === 'other' && it.key).map((it) => it.key);
      // `user_item.owned` est un flag (une ligne peut exister avec owned=0, ex. notes seules) ;
      // `user_cosmetic`/`user_resurgence_item` n'ont PAS de colonne owned — présence de ligne =
      // possédé (cf. src/db.mjs).
      const ownedSet = (ids, table, col, whereOwned) => {
        if (!user || !ids.length) return new Set();
        const placeholders = ids.map(() => '?').join(',');
        return new Set(db.prepare(`SELECT ${col} FROM ${table} WHERE user_id=? ${whereOwned} AND ${col} IN (${placeholders})`)
          .all(user.id, ...ids).map((r) => r[col]));
      };
      const ownedItems = ownedSet(catalogIds, 'user_item', 'item_id', 'AND owned=1');
      const ownedCosmetics = ownedSet(cosmeticIds, 'user_cosmetic', 'cosmetic_id', '');
      const ownedOther = ownedSet(otherKeys, 'user_resurgence_item', 'item_key', '');
      const annotated = items.map((it) => {
        if (it.kind === 'frame' || it.kind === 'weapon') return it.id != null ? { ...it, owned: ownedItems.has(it.id) } : it;
        if (it.kind === 'cosmetic') return it.id != null ? { ...it, owned: ownedCosmetics.has(it.id) } : it;
        if (it.kind === 'cosmetic_set') {
          const ids = it.pieceIds || [];
          const ownedCount = ids.filter((id) => ownedCosmetics.has(id)).length;
          return { ...it, owned: ids.length > 0 && ownedCount === ids.length, ownedCount };
        }
        if (it.kind === 'other') return it.key ? { ...it, owned: ownedOther.has(it.key) } : it;
        return it;
      });
      return json(res, { ...data, current: { ...data.current, items: annotated } }, 200, { 'Cache-Control': 'no-store' });
    } catch (e) {
      console.error('resurgence fetch failed', e);
      return json(res, { current: null, next: null, unavailable: true }, 200, { 'Cache-Control': 'no-store' });
    }
  }

  // /api/cosmetics — DÉPLACÉ vers routes/cosmetics.mjs (AUTHED_ROUTES) le 2026-08-30 : la
  // possession par utilisateur (case à cocher Owned) rend la route mutante, elle ne peut plus
  // rester un bare GET public.

  // /api/bounties — bounties tournantes des 3 zones « modernes » (Zariman / Sanctum
  // Anatomica / Höllvania). Contenu non publié dans le worldstate (cf. getBounties) →
  // via l'oracle browse.wf. Public, comme /api/alerts.
  if (seg[0] === 'bounties' && method === 'GET') {
    try {
      return json(res, await getBounties(), 200, { 'Cache-Control': 'no-store' });
    } catch (e) {
      console.error('bounties fetch failed', e);
      return json(res, { expiry: null, zones: [], catalog: {}, unavailable: true }, 200, { 'Cache-Control': 'no-store' });
    }
  }
}
