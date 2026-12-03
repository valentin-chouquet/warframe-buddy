// routes/catalog.mjs — arsenal de l'utilisateur courant : /api/catalog, /api/items/*
// (fiche, possession, Incarnon, ajout de config), /api/acquisition/* (console « où & comment
// obtenir »), /api/syndicates (récap « qui vend quoi » de l'onglet Alerts). Toutes ces routes
// exigent une session (barrière posée dans server.mjs).

import { groupSyndicateWares, normName } from '../src/syndicates.mjs';
import { fusionLimitOf } from '../src/mod-compat.mjs';
import { modCategories, MOD_CATEGORIES, MOD_UNAVAILABLE } from '../src/mod-cats.mjs';
import { arcaneCategory, ARCANE_CATEGORIES } from '../src/arcane-cats.mjs';
import { mergeWeaponPassive } from '../src/weapon-passives.mjs';
import { mergeWarframePassive } from '../src/warframe-passives.mjs';

// Classe Primary/Secondary du Grip actuellement assemblé sur UN Kitgun donné (2026-08-31, demandé
// « ajouter un emplacement d'arme principale/secondaire ») — lue depuis `modular_part.grip_class`
// (précalculée à l'enrich, cf. kitgunGripClass/src/modular.mjs) via l'assemblage `modularId` DU
// REQUÉRANT SEUL (`user_id=?`, jamais celui d'un autre compte — même garde-fou que toute donnée
// user-scopée). null si `modularId` absent (picker ouvert sur un brouillon jamais sauvé, cf.
// `openModular` côté front), assemblage introuvable/pas à ce user, ou Grip pas encore choisi —
// `modularModCompatTags`/`modularArcaneCompatTagsForSlot` replient alors sur 'secondary'
// (comportement identique à avant ce correctif, jamais cassant).
function kitgunGripClassFor(db, safeJsonObj, userId, modularId) {
  if (!modularId) return null;
  const own = db.prepare("SELECT parts FROM user_modular WHERE id=? AND user_id=? AND kind='kitgun'").get(+modularId, userId);
  if (!own) return null;
  const un = (safeJsonObj(own.parts) || {}).Grip;
  if (!un) return null;
  const p = db.prepare("SELECT grip_class FROM modular_part WHERE unique_name=? AND kind='kitgun' AND part_slot='Grip'").get(un);
  return p ? p.grip_class : null;
}

// Résout la catégorie d'affichage de CHAQUE mod (onglet « Mods »), calée sur les filtres réels
// du menu mods in-game (cf. src/mod-cats.mjs). Seul cas nécessitant le catalogue `item` : les
// mods de type 'Companion Mod' dont compat est un nom propre de compagnon EXCLUSIF (Carrier,
// Smeeta Kavat…) — résolu en Robotic (Sentinel) vs Beast (Pet) via `item.category`. Le mapping
// nom→objet est reconstruit à chaque appel (rare, une fois par ouverture d'onglet).
function categorizeMods(db) {
  const items = db.prepare("SELECT base_name, name, category FROM item WHERE category IN ('Sentinel','Pet')").all();
  const byName = new Map(); // nom (lower) → 'Sentinel'|'Pet'
  for (const it of items) {
    for (const key of [it.base_name, it.name]) {
      const k = (key || '').trim().toLowerCase();
      if (k && !byName.has(k)) byName.set(k, it.category);
    }
  }
  // wiki_url : slug EXACT de la page wiki, requis par modCardBase (core.mjs) pour résoudre la
  // carte complète « <Nom>Mod.png » de façon fiable — l'heuristique de repli (dérivée du nom, cf.
  // modCardBase) rate certains mods (ponctuation/casse/ordre des mots non couverts par la regex),
  // faisant tomber sur l'illustration seule (image_name) au lieu de la carte. Même colonne
  // utilisée par acquisition.mjs (acqModCardImg), oubliée ici à la 1ʳᵉ passe de l'onglet Mods.
  const mods = db.prepare(`SELECT id,name,unique_name,image_name,rarity,compat,type,description,is_exilus,wiki_url
    FROM mod WHERE unique_name NOT IN (${[...MOD_UNAVAILABLE].map(() => '?').join(',')}) ORDER BY name COLLATE NOCASE`).all(...MOD_UNAVAILABLE);
  return mods.map((m) => {
    const ownerCategory = m.type === 'Companion Mod' ? (byName.get((m.compat || '').trim().toLowerCase()) || null) : null;
    const categories = modCategories(m.type, m.compat, !!m.is_exilus, ownerCategory);
    return { ...m, categories };
  });
}

// Collection Mods d'un utilisateur donné (catégories + possession) — factorisé pour être
// réutilisable en lecture seule sur un AUTRE utilisateur (profil admin, cf. routes/players.mjs).
export function modsCollectionFor(ctx, userId) {
  const cat = categorizeMods(ctx.db);
  const own = new Map(ctx.db.prepare('SELECT mod_id, maxed FROM user_mod WHERE user_id=? AND owned=1')
    .all(userId).map((r) => [r.mod_id, r.maxed]));
  const mods = cat.map((m) => ({ ...m, owned: own.has(m.id), maxed: own.get(m.id) === 1 }));
  return { categories: MOD_CATEGORIES, mods };
}

// Collection Arcanes d'un utilisateur donné (catégories + rang courant) — même esprit.
export function arcanesCollectionFor(ctx, userId) {
  const db = ctx.db;
  // Pas de carte wiki plate pour une arcane (c'est un médaillon, pas une carte de mod) → le
  // front compose sa tuile depuis image_name + rarity + description : rien à dériver ici.
  const rows = db.prepare(`SELECT id,name,image_name,rarity,type,game_type,max_rank,description,wiki_url
    FROM arcane ORDER BY name COLLATE NOCASE`).all();
  const own = new Map(db.prepare('SELECT arcane_id, rank FROM user_arcane WHERE user_id=?')
    .all(userId).map((r) => [r.arcane_id, r.rank]));
  // `game_type` (libellé du filtre in-game, passe wiki de l'enrich) est la source ; NULL sur une
  // arcane hors console du jeu → catégorie null → non renvoyée. Sur une base non ré-enrichie la
  // colonne est vide PARTOUT : on retomberait sur 0 arcane → repli sur `type` (WFCD) pour toute
  // la table, découpage approchant qui garde l'onglet utilisable (cf. src/arcane-cats.mjs).
  const hasGameType = rows.some((a) => a.game_type);
  const arcanes = [];
  for (const a of rows) {
    const category = arcaneCategory(hasGameType ? a.game_type : a.type);
    if (!category) continue;
    arcanes.push({
      id: a.id, name: a.name, image_name: a.image_name, rarity: a.rarity, max_rank: a.max_rank,
      description: a.description, wiki_url: a.wiki_url, category,
      rank: own.has(a.id) ? own.get(a.id) : null,
    });
  }
  return { categories: ARCANE_CATEGORIES, arcanes };
}

// Liste-blanche des noms d'offres RÉELLEMENT vendues par un vendeur (SynOfferBox du wiki), écrite
// en `meta.syndicate_offered_names` (JSON) à l'enrich → écarte le BRUIT de drop WFCD (mods
// génériques/precepts portant une location de syndicat sans y être vendus, cf. groupSyndicateWares).
// Mémoïsée sur la chaîne JSON brute : reconstruire le Set à chaque requête serait inutile, mais on
// invalide si l'enrich réécrit la clé. Meta absente (base non ré-enrichie) → null = aucun filtre.
let _offeredCache = { raw: null, set: null };
function syndicateOfferedSet(ctx) {
  const raw = ctx.getMeta ? ctx.getMeta('syndicate_offered_names') : null;
  if (!raw) return null;
  if (raw !== _offeredCache.raw) {
    let arr = null;
    try { arr = JSON.parse(raw); } catch { arr = null; }
    _offeredCache = { raw, set: Array.isArray(arr) && arr.length ? new Set(arr.map(normName)) : null };
  }
  return _offeredCache.set;
}

// Offres de syndicat à interroger sur warframe.market : MÊME ensemble que /api/syndicates (mêmes
// filtres tradable/bruit), réduit à `{name,kind,maxRank}`. Appelé par le refresh de fond de
// server.mjs (minuteur horaire / bouton admin), plus par aucune requête entrante. `maxRank` (rang
// max fusible : `fusion_limit` pour un mod, `max_rank` pour une arcane) permet de calculer le prix
// rang 0 ET rang max séparément, SANS requête supplémentaire (même réponse warframe.market filtrée
// localement par `rank`, cf. `priceForRank` côté server.mjs).
export function syndicatePriceItems(ctx) {
  const { db } = ctx;
  const mods = db.prepare('SELECT name,drops,tradable,fusion_limit FROM mod WHERE drops IS NOT NULL').all();
  const arcs = db.prepare('SELECT name,drops,tradable,max_rank FROM arcane WHERE drops IS NOT NULL').all();
  const rows = [
    ...mods.map((m) => ({ ...m, kind: 'mod' })),
    ...arcs.map((a) => ({ ...a, kind: 'arcane' })),
  ];
  const meta = new Map(rows.map((r) => [r.name, { kind: r.kind, maxRank: r.kind === 'arcane' ? (r.max_rank || 0) : fusionLimitOf(r) }]));
  const names = [...new Set(groupSyndicateWares(rows, syndicateOfferedSet(ctx)).flatMap((h) => h.wares.map((w) => w.name)))];
  return names.map((name) => ({ name, ...(meta.get(name) || { kind: 'mod', maxRank: 0 }) }));
}

// Pièces Prime à interroger sur warframe.market pour l'onglet Relics : union DISTINCTE des
// récompenses de toutes les reliques qui portent un slug (Forma/Kuva/Riven n'en ont pas → exclus).
// `{name,slug,kind:'part',maxRank:0,vaultedOnly}` — une pièce Prime n'est pas fusible (prix rang 0
// unique). La clé de cache reste le NOM (comme les mods/arcanes) ; `slug` évite tout appariement
// nom→slug hasardeux côté refresh (fourni tel quel par WFCD). `vaultedOnly` = la pièce n'apparaît
// dans AUCUNE relique non vaultée → le refresh de fond la rafraîchit à cadence LENTE (cf.
// startMarketRefresh) : ces pièces (scope « All » seul, non ouvrables live) sont les moins
// sensibles au temps, on évite de les re-fetcher à chaque tour (règle warframe.market « avoid
// repeatedly fetching large collections »). Appelé par le refresh de fond de server.mjs.
export function relicPriceItems(ctx) {
  const { db, safeJsonArr } = ctx;
  const rows = db.prepare('SELECT rewards, vaulted FROM relic WHERE rewards IS NOT NULL').all();
  const bySlug = new Map();
  for (const r of rows) for (const rw of safeJsonArr(r.rewards)) {
    if (!(rw && rw.slug && rw.name)) continue;
    const cur = bySlug.get(rw.slug);
    if (!cur) bySlug.set(rw.slug, { name: rw.name, slug: rw.slug, kind: 'part', maxRank: 0, vaultedOnly: !!r.vaulted });
    else if (!r.vaulted) cur.vaultedOnly = false; // vue dans au moins une relique disponible
  }
  return [...bySlug.values()];
}

export async function handle(ctx, req, res, seg, method, url, user, mainlineMajor) {
  const {
    json, db, readBody, buildCatalog, safeJson, safeJsonObj, safeJsonArr, isUpToDate,
    cleanShards, cleanTags, cleanIncarnonPerks, cleanModLoadout, cleanArcaneLoadout,
    resolveModLoadout, resolveArcaneLoadout, modCompatTags, exaltedCompatType, sentinelWeaponCompatType, beastClawsCompatTags, petCompatTags, arcaneCompatTags, arcaneCompatTagsForSlot,
    modularModCompatTags, modularArcaneCompatTags, modularArcaneCompatTagsForSlot, isModularKind,
    resolveItemLinks, isImplicitOwned, implicitOwner,
    arcaneSlotsFor, itemArcaneSlots, itemArcaneSlotCompat,
    isKuvaTenetCoda, cleanKuvaBonus,
    resolveHelmAbility,
    EXCALIBUR_PRIME_UNAME, excaliburPrimeHidden,
  } = ctx;
  // Excalibur Prime masqué (préférence perso, cf. onglet Profil) : ni fiche, ni recherche
  // Acquisition. Mémoïsé par requête (plusieurs branches de cette route le consultent).
  const hideExcal = excaliburPrimeHidden(user.id);

  // Possession effective : une exaltée / Venari est « possédée » dès que sa frame l'est
  // (possession implicite). Sinon = ligne user_item directe.
  const effectiveOwned = (itemId) => {
    const ownerId = isImplicitOwned(itemId) ? implicitOwner(itemId) : itemId;
    if (ownerId == null) return false;
    return !!(db.prepare('SELECT owned FROM user_item WHERE user_id=? AND item_id=?').get(user.id, ownerId) || {}).owned;
  };

  // /api/catalog — catalogue de l'utilisateur courant (possession + configs).
  if (seg[0] === 'catalog' && method === 'GET') {
    return json(res, buildCatalog(user.id, url.searchParams));
  }

  // GET /api/items/:id
  if (seg[0] === 'items' && seg[1] && !seg[2] && method === 'GET') {
    const id = +seg[1];
    const item = db.prepare('SELECT * FROM item WHERE id=?').get(id);
    if (!item) return json(res, { error: 'not found' }, 404);
    if (hideExcal && item.unique_name === EXCALIBUR_PRIME_UNAME) return json(res, { error: 'not found' }, 404);
    const u = db.prepare('SELECT owned,notes,incarnon,incarnon_owned,kuva_bonus_element,kuva_bonus_pct FROM user_item WHERE user_id=? AND item_id=?').get(user.id, id) || { owned: 0, notes: '', incarnon: 0, incarnon_owned: 0, kuva_bonus_element: null, kuva_bonus_pct: null };
    const configs = db.prepare(`
      SELECT c.*, h.name AS helminth_name
      FROM config c LEFT JOIN item h ON h.id=c.helminth_id
      WHERE c.user_id=? AND c.item_id=? ORDER BY c.position, c.id`).all(user.id, id)
      .map((c) => {
        // Icône/description de l'aptitude Helminth choisie (résolue dans la frame donneuse, ou
        // catalogue statique si innée) — lue par la rangée d'aptitudes cliquable de configCard,
        // même esprit shapeConfigs/buildCatalog/getSharedBuild (server.mjs).
        const ab = resolveHelmAbility(c.has_helminth, c.helminth_id, c.helminth_ability);
        // Aptitude Helminth de la forme JUMELLE (Sirius & Orion) — chaque forme a ses propres
        // aptitudes (item.alt_abilities) donc son propre choix, indépendant de la forme principale.
        const abAlt = resolveHelmAbility(c.alt_has_helminth, c.alt_helminth_id, c.alt_helminth_ability);
        return { ...c, has_helminth: !!c.has_helminth, is_favorite: !!c.is_favorite, is_new: !!c.is_new, helminth_image: ab ? ab.imageName : null, helminth_desc: ab ? (ab.description || null) : null, alt_has_helminth: !!c.alt_has_helminth, alt_helminth_image: abAlt ? abAlt.imageName : null, alt_helminth_desc: abAlt ? (abAlt.description || null) : null, archon_shards: safeJson(c.archon_shards) || [], tags: safeJson(c.tags) || [], incarnon_perks: safeJsonObj(c.incarnon_perks), up_to_date: isUpToDate(c.build_version, mainlineMajor), mod_loadout: resolveModLoadout(c.mod_loadout, item.category, item.name, item.type, user.id, item.id), arcane_loadout: resolveArcaneLoadout(c.arcane_loadout, arcaneSlotsFor(item.category, item.type, item.name)),
          // Build (mods/arcanes/réacteur) de la forme JUMELLE — à part entière, cf. alt_form.
          alt_mod_loadout: resolveModLoadout(c.alt_mod_loadout, item.category, item.name, item.type, user.id, item.id), alt_arcane_loadout: resolveArcaneLoadout(c.alt_arcane_loadout, arcaneSlotsFor(item.category, item.type, item.name)) };
      });
    // Badge "new" (2026-09-11) sur les configs : un config-tab n'est pas dans une grille défilable
    // comme les cartes Items/Cosmetics/Glyphs — "voir" une config, c'est ouvrir la fiche de son
    // item porteur. Effacé APRÈS avoir construit `configs` ci-dessus (la réponse montre encore le
    // badge une dernière fois, à cet appel précis ; les suivants ne l'auront plus).
    if (configs.some((c) => c.is_new)) db.prepare('UPDATE config SET is_new=0 WHERE user_id=? AND item_id=? AND is_new=1').run(user.id, id);
    const links = resolveItemLinks(item, user.id);
    // Possession implicite (exaltée/Venari) : l'UI masque le toggle « Owned » et reflète la frame.
    const owned = links.implicitOwned ? effectiveOwned(id) : !!u.owned;
    return json(res, {
      // base_stats/alt_base_stats : `null` littéral (jamais `{}`, cf. safeJsonObj) quand la colonne
      // est vide — le front en fait un test de VÉRITÉ (`state.openItemBaseStats ? … : ''`, cf.
      // configCard/app.js) pour savoir s'il affiche le panneau de stats ; un `{}` truthy activerait
      // à tort ce panneau (vide) sur tout item sans stats connues (Beast Claws : volontairement
      // sans base_stats, cf. scripts/enrich-official.mjs — aucune source n'a l'attack speed).
      item: { ...item, is_prime: !!item.is_prime, is_subsumable: !!item.is_subsumable, is_incarnon: !!item.is_incarnon, incarnon_innate: !!item.incarnon_innate, incarnon_perks: safeJsonArr(item.incarnon_perks), abilities: safeJson(item.abilities), alt_abilities: safeJson(item.alt_abilities), polarities: safeJsonArr(item.polarities), base_stats: mergeWarframePassive(mergeWeaponPassive(item.base_stats ? safeJsonObj(item.base_stats) : null, item.weapon_passive), item.warframe_passive), alt_base_stats: item.alt_base_stats ? safeJsonObj(item.alt_base_stats) : null, is_kuva_tenet_coda: isKuvaTenetCoda(item.name) },
      user: { owned, notes: u.notes, incarnon: !!u.incarnon, incarnon_owned: !!u.incarnon_owned, kuva_bonus_element: u.kuva_bonus_element || null, kuva_bonus_pct: u.kuva_bonus_pct ?? null }, links, configs, mainlineMajor,
    });
  }

  // ----- Acquisition (onglet Acquisition) : « où & comment obtenir » un item / mod -----
  // GET /api/acquisition?q=…  → recherche unifiée. Items trouvés par NOM ou par PARTIE/
  // SOURCE (le blob `acquisition` contient les noms de composants et les lieux de drop →
  // un LIKE dessus permet « rhino prime systems » ou « fossa »). Mods trouvés par nom.
  // L'ordre SQL fait remonter les correspondances de NOM (pour que LIMIT ne les sacrifie
  // pas au profit de correspondances de source) ; le tri JS final affine exact > préfixe.
  if (seg[0] === 'acquisition' && !seg[1] && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    if (q.length < 2) return json(res, { results: [] });
    const like = '%' + q + '%';
    const items = db.prepare(
      `SELECT id,name,category,slot,is_prime,is_vaulted,image_name,mastery_req
       FROM item WHERE (name LIKE ? OR acquisition LIKE ?) AND category != 'Exalted'
       ${hideExcal ? 'AND unique_name != ?' : ''}
       ORDER BY (name LIKE ?) DESC, name LIMIT 40`
    ).all(...(hideExcal ? [like, like, EXCALIBUR_PRIME_UNAME, like] : [like, like, like])).map((r) => ({
      kind: 'item', id: r.id, name: r.name, category: r.category, slot: r.slot,
      is_prime: !!r.is_prime, vaulted: !!r.is_vaulted, image_name: r.image_name, mastery_req: r.mastery_req,
    }));
    const mods = db.prepare(
      `SELECT id,name,rarity,polarity,compat,type,is_augment,image_name
       FROM mod WHERE name LIKE ? ORDER BY name LIMIT 40`
    ).all(like).map((r) => ({
      kind: 'mod', id: r.id, name: r.name, rarity: r.rarity, polarity: r.polarity,
      compat: r.compat, type: r.type, is_augment: !!r.is_augment, image_name: r.image_name,
    }));
    const arcanes = db.prepare(
      `SELECT id,name,rarity,type,image_name FROM arcane WHERE name LIKE ? ORDER BY name LIMIT 40`
    ).all(like).map((r) => ({
      kind: 'arcane', id: r.id, name: r.name, rarity: r.rarity, type: r.type, image_name: r.image_name,
    }));
    // Ressources : recherche par NOM ou par prose (description contient « Location: … » →
    // trouver une ressource par son lieu de farm). drops non listés dans la ligne (dossier).
    const resources = db.prepare(
      `SELECT id,name,type,image_name FROM resource WHERE (name LIKE ? OR description LIKE ?) ORDER BY (name LIKE ?) DESC, name LIMIT 40`
    ).all(like, like, like).map((r) => ({
      kind: 'resource', id: r.id, name: r.name, type: r.type, image_name: r.image_name,
    }));
    const ql = q.toLowerCase();
    const rank = (n) => { const s = (n || '').toLowerCase(); return s === ql ? 0 : s.startsWith(ql) ? 1 : 2; };
    const results = [...items, ...mods, ...arcanes, ...resources]
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
      .slice(0, 50);
    return json(res, { results });
  }

  // GET /api/acquisition/item/:id  → fiche d'un item d'arsenal (acquisition parsée).
  if (seg[0] === 'acquisition' && seg[1] === 'item' && seg[2] && method === 'GET') {
    const it = db.prepare('SELECT id,name,category,slot,type,is_prime,is_vaulted,mastery_req,image_name,acquisition,acquisition_note,unique_name FROM item WHERE id=?').get(+seg[2]);
    if (!it || it.category === 'Exalted') return json(res, { error: 'not found' }, 404); // exaltées = liées à la Warframe
    if (hideExcal && it.unique_name === EXCALIBUR_PRIME_UNAME) return json(res, { error: 'not found' }, 404);
    let acquisition = null;
    try { acquisition = it.acquisition ? JSON.parse(it.acquisition) : null; } catch {}
    // Annote chaque drop de relique avec son statut « vaulted » (table relic) → l'UI signale
    // les reliques hors-rotation sans requête supplémentaire par relique.
    if (acquisition && Array.isArray(acquisition.components)) {
      const names = [...new Set(acquisition.components
        .flatMap((c) => (c.drops || []).map((d) => d.location))
        .filter((loc) => / Relic$/.test(loc)))];
      if (names.length) {
        const rows = db.prepare(`SELECT name, vaulted FROM relic WHERE name COLLATE NOCASE IN (${names.map(() => '?').join(',')})`).all(...names);
        const vmap = new Map(rows.map((r) => [r.name.toLowerCase(), !!r.vaulted]));
        for (const c of acquisition.components)
          for (const d of (c.drops || []))
            if (vmap.has(d.location.toLowerCase())) d.vaulted = vmap.get(d.location.toLowerCase());
      }
    }
    return json(res, { item: { ...it, is_prime: !!it.is_prime, vaulted: !!it.is_vaulted, acquisition } });
  }

  // GET /api/acquisition/mod/:id  → fiche d'un mod (drops parsés).
  if (seg[0] === 'acquisition' && seg[1] === 'mod' && seg[2] && method === 'GET') {
    const m = db.prepare('SELECT id,name,rarity,polarity,compat,type,is_augment,image_name,wiki_url,description,drops,acquisition_note FROM mod WHERE id=?').get(+seg[2]);
    if (!m) return json(res, { error: 'not found' }, 404);
    let drops = null;
    try { drops = m.drops ? JSON.parse(m.drops) : null; } catch {}
    return json(res, { mod: { ...m, is_augment: !!m.is_augment, drops } });
  }

  // GET /api/acquisition/arcane/:id  → fiche d'un arcane (drops parsés).
  if (seg[0] === 'acquisition' && seg[1] === 'arcane' && seg[2] && method === 'GET') {
    const a = db.prepare('SELECT id,name,rarity,type,image_name,wiki_url,description,drops FROM arcane WHERE id=?').get(+seg[2]);
    if (!a) return json(res, { error: 'not found' }, 404);
    let drops = null;
    try { drops = a.drops ? JSON.parse(a.drops) : null; } catch {}
    return json(res, { arcane: { ...a, drops } });
  }

  // GET /api/acquisition/resource/:id  → fiche d'une ressource de craft (drops + prose).
  if (seg[0] === 'acquisition' && seg[1] === 'resource' && seg[2] && method === 'GET') {
    const r = db.prepare('SELECT id,name,type,image_name,wiki_url,description,drops,farm_locations FROM resource WHERE id=?').get(+seg[2]);
    if (!r) return json(res, { error: 'not found' }, 404);
    let drops = null, farm_locations = null;
    try { drops = r.drops ? JSON.parse(r.drops) : null; } catch {}
    try { farm_locations = r.farm_locations ? JSON.parse(r.farm_locations) : null; } catch {}
    return json(res, { resource: { ...r, drops, farm_locations } });
  }

  // GET /api/acquisition/relic/:name  → fiche d'une relique (où elle tombe), par NOM
  // (« Axi S3 Relic », tel qu'il figure dans item.acquisition). Cliquable depuis le
  // dossier d'un Prime. vaulted → drops vide (n'apparaît plus dans les missions).
  if (seg[0] === 'acquisition' && seg[1] === 'relic' && seg[2] && method === 'GET') {
    const name = decodeURIComponent(seg.slice(2).join('/'));
    const r = db.prepare('SELECT name,tier,vaulted,image_name,drops,rewards FROM relic WHERE name=? COLLATE NOCASE').get(name);
    if (!r) return json(res, { error: 'not found' }, 404);
    let drops = null, rewards = null;
    try { drops = r.drops ? JSON.parse(r.drops) : null; } catch {}
    try { rewards = r.rewards ? JSON.parse(r.rewards) : null; } catch {}
    return json(res, { relic: { ...r, vaulted: !!r.vaulted, drops, rewards } });
  }

  // GET /api/syndicates/prices — prix de revente plat (le plus bas en ligne, warframe.market) des
  // offres REVENDABLES, pour le classement « plus rentable à vendre » de l'onglet. Lecture PURE du
  // cache serveur (persistant, rafraîchi par un minuteur horaire + le bouton admin) : consulter la
  // page ne déclenche JAMAIS de fetch warframe.market. Renvoie le cache courant + `refreshing` : le
  // front reboucle tant qu'il vaut true. La liste d'offres interrogée par le refresh vient de
  // `syndicatePriceItems` ci-dessous.
  if (seg[0] === 'syndicates' && seg[1] === 'prices' && method === 'GET') {
    return json(res, ctx.getMarketPrices());
  }

  // GET /api/syndicates — récap read-only « qu'est-ce que chaque syndicat vend » (onglet Alerts).
  // On lit les mods + arcanes qui portent une location de syndicat dans `drops` et on fait le
  // regroupement INVERSE (par syndicat) dans le module pur src/syndicates.mjs, qui filtre aussi le
  // non-revendable (tradable=0) et le bruit de mission. Pur catalogue → non scopé user.
  if (seg[0] === 'syndicates' && !seg[1] && method === 'GET') {
    const mods = db.prepare('SELECT name,image_name,wiki_url,rarity,type,drops,tradable,standing_cost,max_stats FROM mod WHERE drops IS NOT NULL').all();
    const arcs = db.prepare('SELECT name,image_name,wiki_url,rarity,type,drops,tradable,standing_cost,description FROM arcane WHERE drops IS NOT NULL').all();
    const rows = [
      // `effect` = texte d'effet au rang max (mod.max_stats / arcane.description) → affiché sous
      // l'art dans la lightbox showModCard (clic sur une offre de syndicat).
      ...mods.map((m) => ({ ...m, kind: 'mod', effect: m.max_stats || null })),
      ...arcs.map((a) => ({ ...a, kind: 'arcane', effect: a.description || null })),
    ];
    return json(res, { syndicates: groupSyndicateWares(rows, syndicateOfferedSet(ctx)) });
  }

  // PUT /api/items/seen — efface le badge "new" sur un lot d'items (cf. wireNewBadges, core.mjs).
  // Body { ids:[...] } (≤200, même esprit que PUT /api/duviri/markers). Scopé user.id. Efface
  // AUSSI le is_new des configs de ces items — le badge de la carte catalogue combine les 2
  // raisons (item fraîchement possédé OU build fraîchement importé, cf. buildCatalog) : le
  // considérer "vu" une fois scrollé doit réconcilier les 2, sinon un rechargement referait
  // réapparaître le badge pour la raison "config" jamais explicitement clarifiée (item détail
  // jamais ouvert).
  if (seg[0] === 'items' && seg[1] === 'seen' && !seg[2] && method === 'PUT') {
    const b = await readBody(req);
    const list = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Number.isInteger).slice(0, 200);
    let cleared = 0;
    const updItem = db.prepare('UPDATE user_item SET is_new=0 WHERE user_id=? AND item_id=? AND is_new=1');
    const updCfg = db.prepare('UPDATE config SET is_new=0 WHERE user_id=? AND item_id=? AND is_new=1');
    for (const id of list) { cleared += updItem.run(user.id, id).changes; updCfg.run(user.id, id); }
    return json(res, { ok: true, cleared });
  }

  // PUT /api/items/:id/ownership
  if (seg[0] === 'items' && seg[2] === 'ownership' && method === 'PUT') {
    const id = +seg[1];
    const b = await readBody(req);
    // On refuse de marquer « non possédé » tant que des configs existent :
    // l'utilisateur doit d'abord les supprimer (pas de perte de données surprise).
    if (!b.owned) {
      const cfg = db.prepare('SELECT COUNT(*) c FROM config WHERE user_id=? AND item_id=?').get(user.id, id).c;
      if (cfg > 0) return json(res, { error: 'Delete its configs before marking this item as not owned.' }, 409);
    }
    db.prepare(`INSERT INTO user_item(user_id,item_id,owned,notes) VALUES(?,?,?,?)
      ON CONFLICT(user_id,item_id) DO UPDATE SET owned=excluded.owned, notes=excluded.notes`)
      .run(user.id, id, b.owned ? 1 : 0, b.notes ?? '');
    return json(res, { ok: true });
  }

  // PUT /api/items/:id/incarnon — (dé)marque l'adaptateur Incarnon Genesis comme EN POCHE
  // (`owned`, farmé au Circuit Steel Path mais pas forcément posé) et/ou INSTALLÉ (`unlocked`,
  // ancien seul champ). Réservé aux armes Incarnon (is_incarnon=1) ET possédées (on ne track
  // que ce qu'on a). Les 2 flags sont couplés en logique : installé implique adaptateur en
  // poche (on n'installe pas ce qu'on n'a pas) ; retirer l'adaptateur désinstalle avec (un
  // état « installé sans adaptateur » n'a pas de sens pour un tracker).
  if (seg[0] === 'items' && seg[2] === 'incarnon' && method === 'PUT') {
    const id = +seg[1];
    const it = db.prepare('SELECT is_incarnon FROM item WHERE id=?').get(id);
    if (!it) return json(res, { error: 'not found' }, 404);
    if (!it.is_incarnon) return json(res, { error: 'This weapon has no Incarnon Genesis.' }, 409);
    const b = await readBody(req);
    const cur = db.prepare('SELECT incarnon,incarnon_owned FROM user_item WHERE user_id=? AND item_id=?').get(user.id, id) || { incarnon: 0, incarnon_owned: 0 };
    let adapterOwned = b.owned !== undefined ? !!b.owned : !!cur.incarnon_owned;
    let installed = b.unlocked !== undefined ? !!b.unlocked : !!cur.incarnon;
    // Installer accorde l'adaptateur (seulement sur une demande EXPLICITE d'installation —
    // ne doit jamais rattraper un `owned:false` explicite via l'`installed` hérité de `cur`,
    // sinon un désaveu de l'adaptateur reste sans effet tant que l'arme était installée avant :
    // bug vécu, {owned:false} sur une arme déjà installée ne désinstallait pas).
    if (b.unlocked === true) adapterOwned = true;
    // Invariant final : pas d'adaptateur ⇒ pas installé (retirer l'adaptateur désinstalle avec).
    if (installed && !adapterOwned) installed = false;
    if (installed) {
      const owned = db.prepare('SELECT owned FROM user_item WHERE user_id=? AND item_id=?').get(user.id, id);
      if (!owned || !owned.owned) return json(res, { error: 'You must own this weapon to unlock its Incarnon.' }, 409);
    }
    db.prepare(`INSERT INTO user_item(user_id,item_id,owned,incarnon,incarnon_owned) VALUES(?,?,0,?,?)
      ON CONFLICT(user_id,item_id) DO UPDATE SET incarnon=excluded.incarnon, incarnon_owned=excluded.incarnon_owned`)
      .run(user.id, id, installed ? 1 : 0, adapterOwned ? 1 : 0);
    return json(res, { ok: true, owned: adapterOwned, unlocked: installed });
  }

  // PUT /api/items/:id/kuva-bonus — choix du bonus Valence (élément + %, 0-60) d'une arme Kuva/
  // Tenet/Coda POSSÉDÉE. Propriété de l'exemplaire (user_item), pas d'un build — cf.
  // docs/build-creator.md. { element:null, pct:0 } (ou body vide) efface le bonus.
  if (seg[0] === 'items' && seg[2] === 'kuva-bonus' && method === 'PUT') {
    const id = +seg[1];
    const it = db.prepare('SELECT name FROM item WHERE id=?').get(id);
    if (!it) return json(res, { error: 'not found' }, 404);
    if (!isKuvaTenetCoda(it.name)) return json(res, { error: 'This weapon has no Valence bonus.' }, 409);
    const owned = db.prepare('SELECT owned FROM user_item WHERE user_id=? AND item_id=?').get(user.id, id);
    if (!owned || !owned.owned) return json(res, { error: 'You must own this weapon to set its Valence bonus.' }, 409);
    const b = await readBody(req);
    const bonus = cleanKuvaBonus(it.name, b);
    db.prepare(`INSERT INTO user_item(user_id,item_id,owned,kuva_bonus_element,kuva_bonus_pct) VALUES(?,?,0,?,?)
      ON CONFLICT(user_id,item_id) DO UPDATE SET kuva_bonus_element=excluded.kuva_bonus_element, kuva_bonus_pct=excluded.kuva_bonus_pct`)
      .run(user.id, id, bonus ? bonus.element : null, bonus ? bonus.pct : null);
    return json(res, { ok: true, kuva_bonus_element: bonus ? bonus.element : null, kuva_bonus_pct: bonus ? bonus.pct : null });
  }

  // POST /api/items/:id/configs
  if (seg[0] === 'items' && seg[2] === 'configs' && method === 'POST') {
    const id = +seg[1];
    const b = await readBody(req);
    // Pas de config sur un objet non possédé. Possession implicite : exaltée/Venari via la frame
    // seule désormais (l'arme de sentinelle est en possession INDÉPENDANTE depuis 2026-07-30).
    if (!effectiveOwned(id)) {
      const error = isImplicitOwned(id) ? 'Own its Warframe to build this exalted weapon.' : 'Mark the item as owned before adding configs.';
      return json(res, { error }, 409);
    }
    const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM config WHERE user_id=? AND item_id=?').get(user.id, id).p;
    const letter = String.fromCharCode(65 + (pos % 26));
    const itemRow = db.prepare('SELECT name, category, type, incarnon_perks FROM item WHERE id=?').get(id) || {};
    const incCat = safeJsonArr(itemRow.incarnon_perks);
    const r = db.prepare(`INSERT INTO config(user_id,item_id,name,build_version,notes,has_helminth,helminth_id,helminth_ability,template_url,position,status,archon_shards,tags,incarnon_perks,mod_loadout,arcane_loadout)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(user.id, id, b.name || `Config ${letter}`, b.build_version || null, b.notes || '',
        b.has_helminth ? 1 : 0, b.helminth_id || null, b.helminth_ability || null, b.template_url || null, pos,
        ['done', 'to_build'].includes(b.status) ? b.status : 'in_progress', cleanShards(b.archon_shards), cleanTags(b.tags), cleanIncarnonPerks(b.incarnon_perks, incCat),
        cleanModLoadout(b.mod_loadout, itemRow.category || null, itemRow.type || null, itemRow.name || null, user.id, id), cleanArcaneLoadout(b.arcane_loadout, itemArcaneSlots(id), itemArcaneSlotCompat(id)));
    return json(res, { id: Number(r.lastInsertRowid) });
  }

  // GET /api/mods?item=<id> | ?modular=<kind> — mods compatibles pré-filtrés pour le picker de
  // build (esprit /api/modular/parts?kind= et /api/loadouts/options?slot= : le serveur reste
  // maître de la compat, le front ne connaît pas la table de mapping). Pour un item d'arsenal,
  // inclut aussi les mods spécifiques à l'objet (compat === base_name, ex. augments de frame).
  if (seg[0] === 'mods' && !seg[1] && method === 'GET') {
    const modKind = url.searchParams.get('modular');
    const slotParam = url.searchParams.get('slot');
    let tags, baseName = null, isTektolyst = false;
    // `Companion Mod` (préceptes de créature/sentinelle) n'a de sens que sur un vrai compagnon —
    // cf. plus bas (typeFilter) pour la raison d'être de ce garde-fou.
    let allowCompanionMod = false;
    // Slot Aura : palette dédiée (mods compat='AURA', jamais dans le bucket catégorie normal —
    // une Aura n'est pas liée à une frame précise, sauf ses propres augments compat=base_name).
    if (slotParam === 'aura') {
      tags = ['AURA'];
    } else if (modKind) {
      if (!isModularKind(modKind)) return json(res, { error: 'unknown kind' }, 400);
      const gripClass = modKind === 'kitgun' ? kitgunGripClassFor(db, safeJsonObj, user.id, url.searchParams.get('modular_id')) : null;
      tags = modularModCompatTags(modKind, gripClass);
      // Hound/MOA = compagnons robotiques modulaires (gabarit Pet, cf. modularSlotCategory) : leur
      // pool inclut légitimement des Companion Mod (precepts HOUND/MOA/COMPANION) — kitgun/zaw/amp
      // n'en veulent aucun (armes/arcane pur).
      allowCompanionMod = modKind === 'hound' || modKind === 'moa';
    } else {
      const it = db.prepare('SELECT name, category, type, weapon_class, base_name, base_stats FROM item WHERE id=?').get(+url.searchParams.get('item'));
      if (!it) return json(res, { error: 'not found' }, 404);
      // Exaltées : category='Exalted' pour l'arsenal, mais compat mods = leur VRAIE classe d'arme
      // (résolue via base_name + base_stats.kind, cf. exaltedCompatType/src/mod-compat.mjs) — sinon
      // aucun bucket → uniquement les mods universels seraient proposés (piège signalé).
      let { category, type, weapon_class: weaponClass } = it;
      let extraTags = [];
      isTektolyst = category === 'Focus' && type === 'TektolystArtifact';
      if (category === 'Exalted') {
        const kind = (safeJsonObj(it.base_stats) || {}).kind || null;
        ({ category, type, weaponClass } = exaltedCompatType(it.base_name, kind));
      } else if (category === 'Sentinel' && type === 'SentinelWeapons') {
        // Arme de sentinelle : comme une exaltée, sa VRAIE classe d'arme pilote la compat mods
        // (Rifle/Shotgun/Pistol/Melee selon l'arme, cf. sentinelWeaponCompatType) — sinon le bucket
        // 'Sentinel' ne proposerait que des précepts de sentinelle (Regen/Sacrifice…), pas les mods
        // d'arme (Serration, Point Strike…) réellement équipables.
        ({ category, type, weaponClass } = sentinelWeaponCompatType(it.base_name));
      } else if (category === 'Pet' && type === 'BeastClaws') {
        // Beast Claws : pool distinct de la créature (compat='Claws') + éventuel bonus de lignée
        // (Kubrow/Kavat/Helminth Claws, cf. beastClawsCompatTags) — dérivé du nom du COMPAGNON
        // PORTEUR, pas de l'arme elle-même (convention « <Compagnon> Claws », cf. src/links.mjs).
        extraTags = beastClawsCompatTags(it.name.replace(/ Claws$/, ''));
      } else if (category === 'Pet') {
        // Créature elle-même (Kubrow/Kavat/Predasite/Vulpaphyla) : pool universel `Pet|*` +
        // pool PROPRE À L'ESPÈCE (compat='Kubrow'/'Kavat'/'PREDASITE'/'VULPAPHYLA', cf.
        // petCompatTags) — sans ce tag, aucune de ces créatures ne peut équiper les mods de
        // son espèce (préceptes Mecha Recharge, Pounce, Volatile Parasite…), signalé par
        // l'utilisateur sur des Kubrow.
        extraTags = petCompatTags(it.name);
      }
      // Companion Mod légitime seulement sur un VRAI compagnon (créature Pet, Beast Claws comprise,
      // ou Sentinelle en tant que créature — jamais son ARME, déjà réassignée à sa vraie classe
      // ci-dessus). category/type ont pu être réassignés par les branches Exalted/SentinelWeapons
      // au-dessus (jamais 'Pet'/'Sentinel|Sentinels' après coup) → ce test reste correct.
      allowCompanionMod = category === 'Pet' || (category === 'Sentinel' && type === 'Sentinels');
      tags = [...modCompatTags(category, type, weaponClass), ...extraTags];
      baseName = it.base_name;
    }
    if (!tags.length) return json(res, { mods: [] }); // ex. amp : aucun mod en jeu
    // Slot Stance/Posture : ne montre QUE les mods de Stance/Posture (`type`, jamais `compat` — cf.
    // isStanceMod/isPostureMod, src/mod-compat.mjs) ; tout autre slot (Exilus/généraux) les EXCLUT —
    // un mod de Stance/Posture n'entre que dans son slot dédié, jamais dans un slot général (vérifié
    // en jeu). `Tektolyst Artifact Mod` exclu PARTOUT SAUF sur un Tektolyst Artifact lui-même : ces
    // 20 lignes portent compat='ANY' chez WFCD et polluaient TOUT picker de la moindre catégorie via
    // ALWAYS_MOD_COMPAT avant que l'item Tektolyst existe (cf. CLAUDE.md Beast Claws) — vérifié wiki
    // depuis (Da-Ren = « a Vazarin-school Antique Mod for Tektolyst Artifacts ») : ce sont bien de
    // vrais mods équipables, universels aux 5 artefacts, juste jamais montrés ailleurs.
    // `Companion Mod` exclu du bucket général PARTOUT SAUF sur un vrai compagnon (allowCompanionMod)
    // — bug réel corrigé (2026-09-01, checkup demandé) : WFCD réutilise le MÊME `compat` pour un
    // sous-type d'arme normal ET pour un pool de précepts de compagnon sans rapport, ex. compat='Claws'
    // = Stance/Posture d'une arme de mêlée réelle (Fang/Ripkas) MAIS AUSSI ~19 Companion Mod des
    // Beast Claws (Bite/Bloodthirst/Frost Jaw…) ; compat='ROBOTIC' = les préceptes Sentinelle
    // Vacuum/Guardian/Sanctuary… (cf. MOD_COMPAT ci-dessous). Sans cette exclusion, TOUTE arme de
    // mêlée (via le bucket large 'Melee|*'/'CLAWS') ou TOUT Necramech (via l'ex-tag 'ROBOTIC')
    // proposait à tort ces préceptes de compagnon dans son picker général — vérifié en direct
    // (Prisma Skana : 21 Companion Mod « Claws » en trop ; Voidrig : 11 « Robotic »).
    const typeFilter = slotParam === 'stance' ? " AND UPPER(type) = 'STANCE MOD'"
      : slotParam === 'posture' ? " AND UPPER(type) = 'POSTURE MOD'"
      : isTektolyst ? " AND UPPER(type) = 'TEKTOLYST ARTIFACT MOD'"
      : slotParam === 'aura' ? " AND UPPER(type) != 'TEKTOLYST ARTIFACT MOD'"
      : allowCompanionMod ? " AND (type IS NULL OR (UPPER(type) NOT IN ('STANCE MOD','POSTURE MOD','TEKTOLYST ARTIFACT MOD')))"
      : " AND (type IS NULL OR (UPPER(type) NOT IN ('STANCE MOD','POSTURE MOD','TEKTOLYST ARTIFACT MOD','COMPANION MOD')))";
    const ph = tags.map(() => '?').join(',');
    const baseParams = [...tags, ...(baseName ? [baseName] : []), ...MOD_UNAVAILABLE];
    const unavailPh = [...MOD_UNAVAILABLE].map(() => '?').join(',');
    // TRIM(compat) : 3 augments WFCD (Cold Snap/Itzal, Afterburner/Elytron, Energy Field/Odonata)
    // portent un compat avec un ESPACE EN TÊTE (' Itzal') — signalé par l'utilisateur (Cold Snap
    // absent du picker d'Itzal) ; une comparaison stricte `compat = ?` les ratait silencieusement,
    // alors que mod-cats.mjs (onglet Mods, collection) trim déjà `compat` et les catégorise bien
    // en Augment — seul CE picker (build creator) comparait sans trim.
    const selectSql = `SELECT id,name,image_name,rarity,polarity,compat,type,fusion_limit,base_drain,wiki_url,max_stats,level_stats,description,set_uid,set_name,set_count,set_bonus FROM mod
       WHERE (UPPER(compat) IN (${ph}) ${baseName ? 'OR TRIM(compat) = ?' : ''})${typeFilter} AND unique_name NOT IN (${unavailPh})`;
    let rows;
    // Slot Exilus : ne montre QUE les mods flaggés `is_exilus` (WFCD isExilus — cf. src/db.mjs) —
    // sauf si le catalogue n'en connaît AUCUN pour cette catégorie (armes/Necramech : WFCD ne
    // flagge que des mods de Warframe à ce jour), auquel cas repli silencieux sur la liste normale
    // (cf. philosophie replis de CLAUDE.md — un slot Exilus vide de résultats serait pire).
    if (slotParam === 'exilus') {
      rows = db.prepare(`${selectSql} AND is_exilus=1 ORDER BY name COLLATE NOCASE`).all(...baseParams);
      if (!rows.length) rows = db.prepare(`${selectSql} ORDER BY name COLLATE NOCASE`).all(...baseParams);
    } else {
      rows = db.prepare(`${selectSql} ORDER BY name COLLATE NOCASE`).all(...baseParams);
    }
    // Mod exclusif à CET objet (jamais un tag de catégorie) : seule façon d'apparaître ici sans
    // matcher un tag de `tags` est d'avoir été retenu par le `OR compat = ?` ci-dessus — donc
    // `compat === baseName` identifie sans ambiguïté ces lignes (pas besoin de `mod.is_augment`,
    // colonne WFCD qui ne flagge QUE les augments d'aptitude Warframe, jamais les mods d'arme
    // exclusifs type Sobek/Rubico/Argonak — piège vérifié : le slot Rifle en contient, `is_augment`
    // valait pourtant 0 pour tous).
    // `level_stats` (effet par rang, index = rang) parsé comme `set_bonus` : le picker équipe au rang
    // max mais le rang est ensuite éditable dans le rack → le front a besoin des paliers AVANT le
    // prochain reload (même esprit que la copie de `max_stats`/`compat` au commit).
    return json(res, { mods: rows.map((m) => ({ ...m, is_item_mod: !!(baseName && (m.compat || '').trim() === baseName), set_bonus: safeJsonArr(m.set_bonus), level_stats: safeJsonArr(m.level_stats) })) });
  }

  // GET /api/mods/collection — TOUS les mods du catalogue + possession de l'utilisateur, pour
  // l'onglet « Mods » (collection triable par catégorie). Chaque mod porte sa catégorie d'affichage
  // (categorizeMods), les flags augment/exclusive et son état de possession (owned/maxed, ligne
  // absente = manquant). Renvoie aussi l'ordre/libellés des catégories (miroir front).
  if (seg[0] === 'mods' && seg[1] === 'collection' && method === 'GET') {
    return json(res, modsCollectionFor(ctx, user.id));
  }

  // PUT /api/mods/:id — fixe l'état de possession d'un mod. Body { state:'missing'|'owned'|'maxed' }.
  // missing → supprime la ligne ; owned → owned=1,maxed=0 ; maxed → owned=1,maxed=1. Scopé user.id.
  if (seg[0] === 'mods' && seg[1] && /^\d+$/.test(seg[1]) && method === 'PUT') {
    const id = +seg[1];
    if (!db.prepare('SELECT 1 FROM mod WHERE id=?').get(id)) return json(res, { error: 'not found' }, 404);
    const b = await readBody(req);
    const state = ['missing', 'owned', 'maxed'].includes(b.state) ? b.state : null;
    if (!state) return json(res, { error: 'state must be missing|owned|maxed' }, 400);
    if (state === 'missing') {
      db.prepare('DELETE FROM user_mod WHERE user_id=? AND mod_id=?').run(user.id, id);
    } else {
      db.prepare(`INSERT INTO user_mod(user_id,mod_id,owned,maxed) VALUES(?,?,1,?)
        ON CONFLICT(user_id,mod_id) DO UPDATE SET owned=1, maxed=excluded.maxed`)
        .run(user.id, id, state === 'maxed' ? 1 : 0);
    }
    return json(res, { state });
  }

  // GET /api/arcanes?item=<id> | ?modular=<kind> — même esprit pour les arcanes.
  if (seg[0] === 'arcanes' && !seg[1] && method === 'GET') {
    const modKind = url.searchParams.get('modular');
    let tags;
    if (modKind) {
      if (!isModularKind(modKind)) return json(res, { error: 'unknown kind' }, 400);
      // slot fourni (a1/a2…) → compat STRICTE de CE slot (Zaw : a1=Exodia/Zaw Arcane, a2=Melee
      // Arcane normal ; Kitgun : a1=Kitgun Arcane, a2=Primary/Secondary Arcane selon le Grip
      // assemblé, cf. modularArcaneCompatTagsForSlot) ; sinon union de tous les slots.
      const modSlot = url.searchParams.get('slot');
      const gripClass = modKind === 'kitgun' ? kitgunGripClassFor(db, safeJsonObj, user.id, url.searchParams.get('modular_id')) : null;
      tags = modSlot ? modularArcaneCompatTagsForSlot(modKind, modSlot, gripClass) : modularArcaneCompatTags(modKind);
    } else {
      const it = db.prepare('SELECT category, type FROM item WHERE id=?').get(+url.searchParams.get('item'));
      if (!it) return json(res, { error: 'not found' }, 404);
      // slot fourni (a1/a2…) → compat STRICTE de CE slot (Arch-Gun : a1=Primary, a2=Secondary) ;
      // sinon union de tous les slots (rétro-compat).
      const slot = url.searchParams.get('slot');
      tags = slot ? arcaneCompatTagsForSlot(it.category, it.type, slot) : arcaneCompatTags(it.category, it.type);
    }
    const ph = tags.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT id,name,image_name,rarity,type,max_rank,description FROM arcane WHERE UPPER(type) IN (${ph}) ORDER BY name COLLATE NOCASE`
    ).all(...tags);
    return json(res, { arcanes: rows });
  }

  // GET /api/arcanes/collection — TOUTES les arcanes du catalogue + collection de l'utilisateur,
  // pour l'onglet « Arcanes ». Chaque arcane porte sa catégorie d'affichage (arcaneCategory,
  // dérivée de `type`), son rang max et le RANG COURANT du joueur (`rank`, null = pas collectée —
  // ≠ 0, qui est une arcane collectée non montée). Renvoie aussi l'ordre/libellés des catégories.
  if (seg[0] === 'arcanes' && seg[1] === 'collection' && method === 'GET') {
    return json(res, arcanesCollectionFor(ctx, user.id));
  }

  // PUT /api/arcanes/:id — fixe le rang d'une arcane dans la collection. Body { rank } :
  // entier 0..max_rank = collectée à ce rang ; null = retirée de la collection (ligne supprimée).
  // Le rang est BORNÉ par `arcane.max_rank` côté serveur (3 ou 5 selon l'arcane) — jamais fait
  // confiance au front. Scopé user.id.
  if (seg[0] === 'arcanes' && seg[1] && /^\d+$/.test(seg[1]) && method === 'PUT') {
    const id = +seg[1];
    const a = db.prepare('SELECT max_rank FROM arcane WHERE id=?').get(id);
    if (!a) return json(res, { error: 'not found' }, 404);
    const b = await readBody(req);
    if (b.rank === null) {
      db.prepare('DELETE FROM user_arcane WHERE user_id=? AND arcane_id=?').run(user.id, id);
      return json(res, { rank: null });
    }
    const max = Number.isInteger(a.max_rank) ? a.max_rank : 0;
    const rank = Number.isInteger(b.rank) ? b.rank : null;
    if (rank === null || rank < 0 || rank > max) return json(res, { error: `rank must be null or an integer 0..${max}` }, 400);
    db.prepare(`INSERT INTO user_arcane(user_id,arcane_id,rank) VALUES(?,?,?)
      ON CONFLICT(user_id,arcane_id) DO UPDATE SET rank=excluded.rank`).run(user.id, id, rank);
    return json(res, { rank });
  }
}
