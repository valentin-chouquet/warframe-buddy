// routes/account.mjs — gestion du compte courant : import depuis profil public Warframe
// (/api/import/profile|apply), import depuis un fichier d'inventaire complet
// (/api/import/inventory|inventory/apply), glyphs (/api/avatars), avatar & visibilité
// (/api/profile/*).

import { RIVEN_TYPE_LABELS } from '../public/js/riven-data.mjs';
import { gradeRiven } from '../public/js/riven-grade.mjs';
import { baseWeaponKey } from '../public/js/riven-meta.mjs';
import { MODULAR_KINDS } from '../src/modular.mjs';
import { RIVEN_WEAPON_FAMILIES, familyKeyForCompat } from '../public/js/riven-families.mjs';
import { resolveConfigLoadout, deSlotOrder, AP_SLOT_POLARITY } from '../src/config-import.mjs';
import {
  inventoryOwnedUniqueNames, collectUpgradeLevels, collectRivenFingerprints, decodeRivenFingerprint, decodeRivenFingerprintShell,
  collectOwnedCosmeticNames, collectOwnedFlavourNames, collectModularAssemblies, collectModularConfigs, collectKuvaBonusFingerprints,
  collectInstalledIncarnonNames, collectIncarnonRanks, collectOwnedIncarnonUnlockerNames, collectHelminthConsumedNames, upgradesById,
  collectBuiltWeaponUniqueNames, collectRealConfigs, collectNamedWarframeLoadouts, collectNamedVehicleLoadouts,
  tektolystUniqueNameFromAntiqueType, beastClawsUniqueNameFromPetWeaponType, resolveArchonShardSlot,
  collectRailjackArmaments, collectRailjackComponents, collectRailjackPlexus, collectRailjackCrew,
} from '../src/inventory-import.mjs';
import { humanizeName } from '../src/prime-resurgence.mjs';
import { RJ_ARM_SLOTS, plexusIntegratedSlotAtPosition } from '../src/railjack.mjs';
import { pruneUnknownMods as pruneUnknownPlexusMods, pruneCrewWeapons } from './railjack.mjs';

// Égalité profonde MINIMALE (objets/tableaux/primitives JSON — jamais Map/Set/Date, inutile ici) :
// sert UNIQUEMENT à comparer 2 structures Railjack déjà normalisées par les mêmes fonctions
// (`cleanRailjack`/`pruneUnknownPlexusMods`/`pruneCrewWeapons`), cf. `resolveRailjackImport`.
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  if (typeof a === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

// Résolution catalogue d'une config réelle : le chemin DE direct d'ABORD, puis les 2 replis pour
// les armes synthétiques dont le dump porte le VRAI chemin DE (Tektolyst/Beast Claws, cf.
// inventory-import.mjs) — factorisé ici pour ne pas tripler la chaîne à chaque call site.
function resolveImportCatalogItem(itemByUn, itemType) {
  return itemByUn.get(itemType)
    || itemByUn.get(tektolystUniqueNameFromAntiqueType(itemType))
    || itemByUn.get(beastClawsUniqueNameFromPetWeaponType(itemType));
}
import { INNATE_BY_UNIQUE_NAME } from '../src/helminth-innate.mjs';

// Résout la cible d'un riven depuis son fingerprint `compat` (chemin interne WFCD de l'arme/pièce
// — 2026-08-31, demandé « importer même si l'arme n'est pas possédée ») : arme catalogue
// (item.unique_name) EN PREMIER, sinon pièce PRINCIPALE d'un Kitgun/Zaw (modular_part.unique_name,
// kind∈{kitgun,zaw}, part_slot=MODULAR_KINDS[kind].primary — même lien riven↔pièce que le build
// creator, cf. docs/build-creator.md « le riven s'adapte à la chamber/strike »). PAS de condition
// de POSSESSION nulle part ici (ni `user_item.owned`, ni `user_modular` assemblé) : la disposition
// est une propriété du CATALOGUE (arme ou pièce), pas de l'inventaire du joueur — un riven roulé
// pour une arme qu'on n'a pas encore construite/possédée reste un riven bien réel à suivre. Ni
// l'un ni l'autre (Grip/Loader/Link, amp/moa/hound sans riven en jeu, arme pas encore au
// catalogue) → null, le riven reste "unresolved" plutôt que d'inventer une disposition.
function resolveRivenTarget(ctx, compat) {
  if (!compat) return null;
  const w = ctx.db.prepare('SELECT id, name, image_name, base_stats FROM item WHERE unique_name=?').get(compat);
  if (w) {
    const bs = ctx.safeJsonObj(w.base_stats);
    const disposition = bs && typeof bs.riven === 'number' ? bs.riven : null;
    if (disposition != null) return { itemId: w.id, modularPartId: null, familyKey: null, name: w.name, imageName: w.image_name, disposition };
  }
  for (const kind of ['kitgun', 'zaw']) {
    const p = ctx.db.prepare('SELECT id, name, image_name, disposition FROM modular_part WHERE unique_name=? AND kind=? AND part_slot=?')
      .get(compat, kind, MODULAR_KINDS[kind].primary);
    if (p && typeof p.disposition === 'number') return { itemId: null, modularPartId: p.id, familyKey: null, name: p.name, imageName: p.image_name, disposition: p.disposition };
  }
  // Famille de riven partagée (2026-09-08, ex. Hek/Vaykor Hek/Kuva Hek, cf. riven-families.mjs) :
  // le fingerprint de CES rivens encode `compat` comme le gabarit interne DE PARTAGÉ, jamais
  // l'unique_name d'une variante précise — la cible réelle n'est déterminable qu'une fois le riven
  // équipé sur une arme précise dans un build (résolution dynamique, cf. routes/rivens.mjs
  // rivenDisposition). Disposition/image ici = repli du 1ᵉʳ membre déclaré, SEULEMENT pour l'aperçu
  // de la revue d'import (grade indicatif) — jamais stockée telle quelle (riven_family prime).
  const famKey = familyKeyForCompat(compat);
  if (famKey) {
    const fam = RIVEN_WEAPON_FAMILIES[famKey];
    const w2 = ctx.db.prepare('SELECT name, image_name, base_stats FROM item WHERE unique_name=?').get(fam.members[0]);
    const bs2 = w2 ? ctx.safeJsonObj(w2.base_stats) : null;
    const disposition = bs2 && typeof bs2.riven === 'number' ? bs2.riven : null;
    if (disposition != null) return { itemId: null, modularPartId: null, familyKey: famKey, name: fam.label, imageName: w2.image_name, disposition };
  }
  return null;
}

// Coche owned=1 pour les item ids donnés (déjà validés contre le catalogue), sans jamais décocher
// quoi que ce soit — partagé par /import/apply (profil public) et /import/inventory/apply (fichier
// d'inventaire complet). Renvoie le nombre d'items RÉELLEMENT ajoutés (déjà possédés exclus).
function applyOwnedItemIds(ctx, userId, ids) {
  const { db } = ctx;
  const wanted = (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger);
  if (!wanted.length) return 0;
  const valid = new Set(db.prepare('SELECT id FROM item').all().map((r) => r.id));
  const owned = new Set(db.prepare('SELECT item_id FROM user_item WHERE user_id=? AND owned=1').all(userId).map((r) => r.item_id));
  // is_new (badge "new", 2026-09-11) : posé sur l'INSERT (jamais possédé avant) ET quand la ligne
  // existait déjà mais owned=0 (repasse à 1) — le CASE lit le owned PRÉ-update (non qualifié = la
  // ligne EXISTANTE, `excluded.` viserait les valeurs insérées) ; une ligne déjà owned=1 garde son
  // is_new tel quel (un ré-import ne le repose jamais sur un item déjà possédé et déjà vu).
  const ups = db.prepare(`INSERT INTO user_item(user_id,item_id,owned,notes,is_new) VALUES(?,?,1,'',1)
    ON CONFLICT(user_id,item_id) DO UPDATE SET owned=1, is_new=CASE WHEN owned=0 THEN 1 ELSE is_new END`);
  let applied = 0;
  db.exec('BEGIN');
  try {
    for (const id of wanted) {
      if (!valid.has(id)) continue;
      ups.run(userId, id);
      if (!owned.has(id)) applied++;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return applied;
}

// Complète EN PLACE chaque slot rempli d'un blob `slots` brut (item_id posé, config_id absent)
// avec la config la plus ancienne parmi celles de cet item qui ont réellement des mods/arcanes
// (cf. commentaire au call site pour le pourquoi de ce choix). Une config sans contenu ne peut
// jamais avoir été insérée par cet import (`cleanModLoadout`/`cleanArcaneLoadout` renvoient `null`
// pour un objet vide, rejeté avant l'INSERT) — le filtre SQL suffit, aucun JSON à reparser ici.
// Slot MODULAIRE (2026-09-08, demandé « sélectionner auto la config pour les modulars comme le
// reste des items ») : même repli, table SŒUR `user_modular_config`/`modular_id` — jusqu'ici
// cette fonction ne testait QUE `sel.item_id`, donc un Kitgun/Zaw/Amp/Hound/MOA (qui porte
// `sel.modular_id`, jamais `sel.item_id`) ne recevait AUCUN auto-pick, contrairement à un item
// catalogue équipé dans le même loadout.
function autoPickLoadoutConfigs(db, userId, slots) {
  if (!slots || typeof slots !== 'object') return;
  for (const sel of Object.values(slots)) {
    if (!sel || typeof sel !== 'object' || sel.config_id) continue;
    if (sel.modular_id) {
      const row = db.prepare(
        'SELECT id FROM user_modular_config WHERE user_id=? AND modular_id=? AND (mod_loadout IS NOT NULL OR arcane_loadout IS NOT NULL) ORDER BY position ASC LIMIT 1',
      ).get(userId, Number(sel.modular_id));
      if (row) sel.config_id = row.id;
      continue;
    }
    if (!sel.item_id) continue;
    const row = db.prepare(
      'SELECT id FROM config WHERE user_id=? AND item_id=? AND (mod_loadout IS NOT NULL OR arcane_loadout IS NOT NULL) ORDER BY position ASC LIMIT 1',
    ).get(userId, Number(sel.item_id));
    if (row) sel.config_id = row.id;
  }
}

// ---- Configs réelles + Loadouts nommés (2026-09-04, demandé « importer les vraies Configs et
// Loadouts du jeu ») ----
// Résout TOUTES les configs réelles importables d'un dump (catalogue + dédup) — appelée par LE
// SCAN (candidats à cocher) ET PAR L'APPLY : même garantie que le reste de cet import, l'apply
// RE-DÉCODE depuis le dump brut RENVOYÉ dans la requête, jamais une valeur précalculée côté client
// — seule la CONSOMMATION du résultat diffère entre les deux appels. `mod_loadout`/`arcane_loadout`
// finaux passent quand même par `ctx.cleanModLoadout`/`ctx.cleanArcaneLoadout` (les VRAIS points de
// validation serveur, défense en profondeur — cette fonction ne fait QUE proposer un placement).
// `incarnonInstalledIds` : Set d'item ids Incarnon INSTALLÉS d'après CE scan (résolution par
// famille/construction déjà faite par le caller pour `incarnonInstalled.candidates`, cf. plus bas
// dans le handler — PAS une requête `user_item.incarnon` ici, qui serait vide au tout 1ᵉʳ scan
// d'un compte neuf puisque rien n'a encore été appliqué : le tag doit refléter ce que LE SCAN
// EN COURS révèle, pas l'état DB déjà écrit avant lui).
// Résout la proposition Railjack complète depuis un dump (2026-09-07, demandé « importer les
// éléments ajoutés au railjack via inventory.json — polarités/mods/composants shield/turrets »).
// Ne retourne QUE les clés effectivement résolues (jamais un armement/composant deviné) ; les
// finaux passent quand même par `cleanRailjack`/`pruneUnknownPlexusMods` à l'apply (les VRAIS
// points de validation serveur, défense en profondeur — cette fonction ne fait QUE proposer un
// placement, même esprit que resolveRealConfigs ci-dessous).
function resolveRailjackImport(ctx, userId, inv) {
  const { db } = ctx;

  // ---- Armements : turret + ordnance résolus via le unique_name DE posé à l'enrich sur
  // rj_armament (cf. collectRailjackArmaments). L'artillerie (Forward Artillery) est FIXE — un
  // seul modèle possible (Tunguska Cannon), aucun choix, jamais absente en jeu (bug réel corrigé
  // 2026-09-07, signalé « il manque la forward artillery » : le scan la SAUTAIT entièrement au
  // lieu de la marquer équipée d'office, laissant la station apparaître vide après import alors
  // qu'elle l'est toujours en pratique) — auto-remplie avec son unique modèle, comme le fait déjà
  // `cleanArmament` pour un slot `fixed` posé à la main.
  const rawArm = collectRailjackArmaments(inv);
  const armaments = {};
  for (const slot of RJ_ARM_SLOTS) {
    if (slot.fixed) { armaments[slot.key] = { model: slot.models[0].name, house: 'Sigma', mk: null }; continue; }
    const itemType = rawArm[slot.key];
    const row = itemType ? db.prepare('SELECT family,house,mk FROM rj_armament WHERE unique_name=?').get(itemType) : null;
    if (row) armaments[slot.key] = { model: row.family, house: row.house, mk: row.mk };
  }

  // ---- Composants : déjà {house,mk,rolls?} par slot (cf. collectRailjackComponents — `rolls` =
  // qualité de roll par stat décodée depuis le fingerprint, alimente le panneau de stats exact du
  // vaisseau, cf. src/railjack-stats.mjs), rien à résoudre de plus côté catalogue —
  // `cleanRailjack` validera maison/palier (et la FORME de `rolls`) à l'apply.
  const components = collectRailjackComponents(inv);

  // ---- Plexus : Aura/Battle/Tactical routés PAR CONTENU du mod (plexus_type/plexus_group/signe
  // du base_drain, même critère EXACT que `plexusModFits`, routes/railjack.mjs — chacun est un
  // slot UNIQUE identifiable par le mod lui-même, jamais ambigu). Les 8 « Integrated » (content
  // seul ne dit jamais « ceci est i3 plutôt que i7 ») routés PAR POSITION BRUTE via
  // `plexusIntegratedSlotAtPosition` (src/railjack.mjs — bug réel corrigé 2026-09-07, signalé
  // « toujours un gros problème d'ordre de mods/polarités », vérifié contre une VRAIE capture :
  // l'ex-affirmation « aucune sémantique positionnelle vérifiée » était fausse, la même convention
  // DE que `deSlotOrder`/`gen(n)` s'applique — position 0 du bloc Integrated = DERNIER slot i8).
  const { upgradesRaw, polarityRaw } = collectRailjackPlexus(inv);
  const plexus = { mods: {}, polarities: {} };
  if (upgradesRaw.length) {
    const upById = upgradesById(inv);
    const byUn = new Map(db.prepare('SELECT id,unique_name,plexus_type,plexus_group,base_drain,fusion_limit FROM mod WHERE plexus_type IS NOT NULL').all().map((m) => [m.unique_name, m]));
    // slotAtIndex[i] = la clé de slot attribuée à la position BRUTE i (une fois classée) —
    // nécessaire pour attacher ensuite `Polarity[Slot=i]` (même index) au bon mod.
    const slotAtIndex = new Array(upgradesRaw.length).fill(null);
    for (let i = 0; i < upgradesRaw.length; i++) {
      const oid = upgradesRaw[i];
      if (!oid) continue;
      const u = upById.get(oid);
      if (!u || !u.ItemType) continue;
      const m = byUn.get(u.ItemType);
      if (!m) continue; // pas un mod Plexus connu (retiré du jeu / catalogue pas ré-enrichi) → ignoré
      let slotKey = null;
      if (m.plexus_type === 'integrated' && m.base_drain < 0) slotKey = 'aura';
      else if (m.plexus_type === 'integrated') slotKey = plexusIntegratedSlotAtPosition(i);
      else if (m.plexus_type === 'battle') slotKey = `b_${m.plexus_group}`;
      else if (m.plexus_type === 'tactical') slotKey = `t_${m.plexus_group}`;
      if (!slotKey || plexus.mods[slotKey]) continue; // slot déjà pris (collision) → jamais un écrasement
      let lvl = 0;
      try { lvl = JSON.parse(u.UpgradeFingerprint || '{}').lvl || 0; } catch { /* fingerprint illisible → rang 0 */ }
      const max = m.fusion_limit > 0 ? m.fusion_limit : 10;
      plexus.mods[slotKey] = { id: m.id, rank: Math.max(0, Math.min(max, lvl)) };
      slotAtIndex[i] = slotKey;
    }
    // Polarité posée sur le SLOT, pas sur le mod (bug réel corrigé 2026-09-07, signalé « capacité
    // 122/67 ») : contrairement à une arme d'arsenal normale (`resolveConfigLoadout`, où la
    // polarité vit SUR le mod dans `mod_loadout[slot].polarity`), le Plexus stocke l'état de
    // polarité d'un slot séparément dans `plexus.polarities[slotKey]` — `plexus.mods[slotKey].
    // polarity` n'est lu par AUCUN consommateur front (`rjPlexPol` lit exclusivement `plexus.
    // polarities[key]`, avec repli sur `RJ_PLEXUS_NATIVE_POLARITIES` — cf. src/railjack.mjs pour
    // les VRAIS slots natifs, i2/i3/i5, corrigés le même jour — SEULEMENT si rien n'y est posé).
    // Écrire sur le mauvais champ laissait donc TOUTE Forma réelle invisible pour le calcul de
    // coût (capacité gonflée par des mismatches non détectés) et n'avait aucun effet sur les
    // slots natifs au-delà de dupliquer silencieusement le repli natif.
    for (const p of polarityRaw) {
      const slotKey = Number.isInteger(p && p.Slot) ? slotAtIndex[p.Slot] : null;
      if (!slotKey || !plexus.mods[slotKey]) continue;
      const pol = Object.prototype.hasOwnProperty.call(AP_SLOT_POLARITY, p.Value) ? AP_SLOT_POLARITY[p.Value] : null;
      if (pol) plexus.polarities[slotKey] = pol;
    }
  }

  // ---- Équipage (2026-09-07, demandé) : `collectRailjackCrew` renvoie déjà les 3 membres postés
  // DANS L'ORDRE VOULU (compétence dominante gunnery→combat→repair, cf. son propre commentaire) —
  // il ne reste qu'à résoudre l'arme personnelle (unique_name → id catalogue, `slot='Weapon'` pour
  // ne jamais accrocher un id hors-arme) et jeter les crans vides.
  const rawCrew = collectRailjackCrew(inv);
  const crew = rawCrew.map((m) => {
    if (!m) return null;
    const row = m.weaponUniqueName ? db.prepare("SELECT id FROM item WHERE unique_name=? AND slot='Weapon'").get(m.weaponUniqueName) : null;
    // `name` : connu SEULEMENT pour les 2 Protoframes Jade Shadows (cf. JADE_SHADOWS_CREW_NAME,
    // src/inventory-import.mjs) — absent (null) pour tout recrutement Ticker normal, jamais deviné.
    // `role` : décodé depuis `AssignedRole` (cf. RJ_ASSIGNED_ROLE, même module) — chaînes EXACTES
    // attendues par `ROLE_KEYS` de src/railjack.mjs (cleanCrew), sinon silencieusement ignoré.
    return { comp: m.comp, weaponItemId: row ? row.id : null, name: m.name || '', role: m.role || null };
  });

  const resolved = { armaments, components, plexus, crew };

  // Diff contre l'état ACTUELLEMENT stocké (2026-09-19, signalé « détecte toujours une nouvelle
  // tourelle Zetki même en réimportant exactement le même fichier ») : contrairement à TOUS les
  // autres domaines (configs/mods/items…, qui filtrent déjà un candidat "sans changement réel"),
  // cette fonction recalculait le Railjack à CHAQUE scan sans jamais le comparer au stocké — un
  // fichier réimporté à l'identique réapparaissait donc TOUJOURS comme candidat dans la revue, quel
  // que soit le nombre de fois qu'il avait déjà été appliqué. Simule le MÊME merge+clean que
  // l'apply (routes/account.mjs, `POST .../inventory/apply`) et compare au stocké, DÉJÀ nettoyé de
  // la même façon pour une comparaison honnête : identique → rien à proposer (`null`,
  // `railjackHasAnything` le traite comme vide côté front).
  const cur = db.prepare('SELECT armaments,components,crew,plexus FROM user_railjack WHERE user_id=?').get(userId);
  const railjackHasCrew = Array.isArray(crew) && crew.some(Boolean);
  const bothResolved = (armaments && Object.keys(armaments).length) || (components && Object.keys(components).length)
    || (plexus && Object.keys(plexus.mods || {}).length) || railjackHasCrew;
  if (!bothResolved) return resolved; // rien de résolu du tout → railjackHasAnything() le filtre déjà côté front
  if (!cur) return resolved; // rien de stocké encore → forcément un vrai premier import
  const merged = {
    armaments: { ...ctx.safeJsonObj(cur.armaments), ...armaments },
    components: { ...ctx.safeJsonObj(cur.components), ...components },
    crew: railjackHasCrew ? crew : (ctx.safeJsonArr(cur.crew) || []),
    plexus: (plexus && Object.keys(plexus.mods || {}).length) ? plexus : (ctx.safeJsonObj(cur.plexus) || {}),
  };
  const cleanedNew = pruneCrewWeapons(ctx, pruneUnknownPlexusMods(ctx, ctx.cleanRailjack(merged)));
  const cleanedCur = pruneCrewWeapons(ctx, pruneUnknownPlexusMods(ctx, ctx.cleanRailjack({
    armaments: ctx.safeJsonObj(cur.armaments) || {},
    components: ctx.safeJsonObj(cur.components) || {},
    crew: ctx.safeJsonArr(cur.crew) || [],
    plexus: ctx.safeJsonObj(cur.plexus) || {},
  })));
  if (deepEqual(cleanedNew, cleanedCur)) return null; // rien ne changerait réellement à l'apply
  return resolved;
}

// `incarnonInstalledIds` : Map(item_id → Rank|null), cf. call site (routes/account.mjs, scan
// handler). Le Rank ne sert qu'à auto-remplir EVO1 (`incarnonPerksFor` ci-dessous) — le `.has()`
// utilisé pour `incarnon_traits_missing` marche identiquement qu'avec l'ancien Set.
function resolveRealConfigs(ctx, userId, inv, incarnonInstalledIds) {
  const { db } = ctx;
  const upById = upgradesById(inv);
  const modByUn = new Map(db.prepare('SELECT id, unique_name, compat, type, is_exilus, fusion_limit FROM mod').all().map((m) => [m.unique_name, m]));
  const arcaneByUn = new Map(db.prepare('SELECT id, unique_name, max_rank FROM arcane').all().map((a) => [a.unique_name, a]));
  const itemByUn = new Map(db.prepare('SELECT id, unique_name, name, category, type, base_stats, is_incarnon, incarnon_perks FROM item').all().map((i) => [i.unique_name, i]));
  // Appariement par POSITION (item_id+index de Config), PAS par import_uid seul (2026-09-08,
  // signalé « les nouveaux builds s'ajoutent aux anciens au lieu de remplacer config 1/A, 2/B… »).
  // `import_uid` (`<ItemId DE>:cfg<index>`) identifie une INSTANCE physique précise — s'il change
  // (arme reconstruite en Foundry après revente, nouvel exemplaire du même item catalogue…) alors
  // que la position dans les Configs de CET item catalogue reste la même, l'ancien code ne
  // reconnaissait jamais le lien et empilait un nouveau doublon à côté de l'ancien, jamais nettoyé.
  // Indexée par item_id+position (PAS par import_uid) : une config CONFIRMÉE (`is_auto_import=0`,
  // l'utilisateur a cliqué le ✓ « c'est la mienne ») n'est JAMAIS silencieusement écrasée — seule
  // une config encore purement issue d'un import précédent (`is_auto_import=1`, jamais confirmée)
  // est remplacée EN PLACE (cf. le point d'apply plus bas, `updateId`).
  const existingByPos = new Map(
    db.prepare('SELECT id, item_id, position, is_auto_import, import_uid FROM config WHERE user_id=?').all(userId)
      .map((r) => [`${r.item_id}:${r.position}`, r]),
  );
  // Index PAR import_uid SEUL, indépendant de la position (2026-09-19, signalé « détecte toujours
  // une nouvelle config pour Dante même en réimportant le même fichier ») : `position` est un
  // compteur SÉQUENTIEL propre à l'app (ordre d'INSERTION, `MAX(position)+1` à la création), PAS
  // le `configIndex` réel de DE (l'ordre A/B/C/D affiché en jeu) — les deux ne coïncident QUE si la
  // toute 1ʳᵉ config jamais importée pour cet item se trouve être aussi son slot A. Dès qu'une seule
  // config d'un item est importée en second (ou que sa position réelle en jeu n'est pas la
  // première), `existingByPos` rate le match bien qu'EXACTEMENT le même `import_uid` existe déjà —
  // `reconcileImportedConfigs` (qui matche déjà par import_uid seul, cf. plus bas) reconnaît
  // correctement la config, mais CETTE fonction (qui décide quoi proposer dans la revue) la
  // reproposait comme neuve à CHAQUE scan, créant un doublon à chaque Apply.
  const existingByUid = new Map(
    [...existingByPos.values()].filter((r) => r.import_uid).map((r) => [r.import_uid, r]),
  );
  // Ability Helminth d'une config → id de l'aptitude, PAR uniqueName DE (résolution EXACTE, cf.
  // `item.abilities[].uniqueName`/`alt_abilities` réenrichis pour ceci — 2026-09-04). Scanne les 2
  // formes (Sirius & Orion a sa propre aptitude par forme, `SiriusBuffAbility` vue sur un vrai
  // dump vit dans `alt_abilities` selon la forme donneuse).
  const abilityByUn = new Map();
  for (const row of db.prepare("SELECT id, abilities, alt_abilities FROM item WHERE category='Warframe'").all()) {
    for (const raw of [row.abilities, row.alt_abilities]) {
      if (!raw) continue;
      let arr; try { arr = JSON.parse(raw); } catch { continue; }
      for (const a of arr || []) {
        if (a && a.uniqueName) abilityByUn.set(a.uniqueName, { itemId: row.id, name: a.name });
      }
    }
  }

  const out = [];
  for (const raw of collectRealConfigs(inv)) {
    if (!raw.importUid) continue;
    // Tektolyst Artifact (arme d'école de Focus) ET Claws de compagnon : le dump les porte sous
    // leur vrai unique_name DE (`.../Antiques/<École><Arme>Antique`, `.../BeastWeapons/<X>
    // PetWeapon`), jamais le synthétique du catalogue — repli AVANT le "pas au catalogue"
    // ci-dessous, sinon ces armes échouent toujours (cf. resolveImportCatalogItem).
    const it = resolveImportCatalogItem(itemByUn, raw.itemType);
    if (!it) continue; // pas au catalogue (K-Drive/Amp/Dataknife/etc — jamais un item) → pas un candidat
    const existingAtPos = existingByPos.get(`${it.id}:${raw.configIndex}`);
    // Exact même instance DE déjà importée, à N'IMPORTE QUELLE position → `reconcileImportedConfigs`
    // gère déjà la dérive de contenu/polarité pour ce cas précis, rien de plus à proposer ici.
    if (existingByUid.has(raw.importUid)) continue;
    // Cible de remplacement EN PLACE (même item, même position, mais import_uid DIFFÉRENT = instance
    // reconstruite) : seulement si jamais confirmée.
    const updateId = existingAtPos && existingAtPos.is_auto_import ? existingAtPos.id : null;
    let hasRivenLike = false;
    const entries = raw.upgradesRaw.map((oid) => {
      if (!oid) return null;
      const u = upById.get(oid);
      if (!u || !u.ItemType) return null;
      let lvl = 0;
      try { lvl = JSON.parse(u.UpgradeFingerprint || '{}').lvl || 0; } catch { /* fingerprint illisible → rang 0 */ }
      if (arcaneByUn.has(u.ItemType)) return { itemType: u.ItemType, lvl, isArcane: true, mod: null };
      const m = modByUn.get(u.ItemType);
      if (m) return { itemType: u.ItemType, lvl, isArcane: false, mod: m };
      // Ni arcane ni mod catalogué : une Riven équipée porte un ItemType RECONNAISSABLE
      // (`/Lotus/Upgrades/Mods/Randomized/…`, vérifié sur un vrai dump — même préfixe déjà utilisé
      // ailleurs pour décoder la possession de rivens) — signal exploité UNIQUEMENT pour la
      // pré-sélection du tag « Missing Riven » plus bas, jamais pour équiper quoi que ce soit
      // (équiper une riven dans le rack reste un geste manuel, cf. docs/build-creator.md).
      if (u.ItemType.startsWith('/Lotus/Upgrades/Mods/Randomized/')) hasRivenLike = true;
      return null;
    });
    const polarityBySlot = new Map((raw.polarityRaw || []).map((p) => [p.Slot, p.Value]));
    const arcSlots = ctx.arcaneSlotsFor(it.category, it.type, it.name);
    const resolved = resolveConfigLoadout(entries, polarityBySlot, it.category, it.type, it.name, arcSlots);
    if (!resolved.mod_loadout && !resolved.arcane_loadout) continue;

    const modIn = {};
    for (const [slot, v] of Object.entries(resolved.mod_loadout || {})) {
      const m = modByUn.get(v.unique_name);
      // `placed` (checklist perso « Forma posée en jeu », cf. formaHTML) coché d'office ssi une
      // polarité est présente : cette polarité vient de `item.Polarity[]` du VRAI dump — elle
      // n'existe QUE si le joueur a réellement posé une Forma sur ce slot en jeu, donc contrairement
      // à une config créée à la main (`placed` démarre toujours décoché), une config auto-importée
      // reflète un état déjà réellement posé et doit l'afficher coché dès l'import.
      if (m) modIn[slot] = { id: m.id, rank: v.rank, polarity: v.polarity || null, placed: !!v.polarity };
    }
    const arcIn = {};
    for (const [slot, v] of Object.entries(resolved.arcane_loadout || {})) {
      const a = arcaneByUn.get(v.unique_name);
      if (a) arcIn[slot] = { id: a.id, rank: v.rank };
    }
    const modCount = Object.keys(modIn).length, arcCount = Object.keys(arcIn).length;
    if (!modCount && !arcCount) continue; // catalogue local pas encore ré-enrichi pour ces mods → rien d'utilisable

    // Helminth : `AbilityOverride` d'UNE config précise (vrai champ par-Config, cf.
    // collectRealConfigs) → résolu par uniqueName EXACT contre soit les 13 aptitudes innées
    // (INNATE_BY_UNIQUE_NAME), soit une aptitude réelle d'une AUTRE frame catalogue (abilityByUn,
    // formes alt comprises) — repli `null` (non résolu) si ni l'un ni l'autre, jamais une aptitude
    // devinée. `helminth_slot` = index brut (0-3), déjà garanti entier par collectRealConfigs.
    let helminth = null;
    if (raw.abilityOverride) {
      const inn = INNATE_BY_UNIQUE_NAME.get(raw.abilityOverride.ability);
      if (inn) helminth = { has_helminth: 1, helminth_id: null, helminth_ability: inn.name, helminth_slot: raw.abilityOverride.index };
      else {
        const donor = abilityByUn.get(raw.abilityOverride.ability);
        if (donor) helminth = { has_helminth: 1, helminth_id: donor.itemId, helminth_ability: donor.name, helminth_slot: raw.abilityOverride.index };
      }
    }
    // Archon Shards : `it.ArchonCrystalUpgrades` (PARTAGÉ par toutes les Configs de CETTE frame,
    // shard physiquement socketé — même esprit que `polarityRaw`/Forma) résolu couleur par couleur,
    // bonus best-effort (cf. resolveArchonShardSlot, ~8/30 bonus connus, repli couleur seule sinon).
    const archonShards = (raw.archonShards || []).map((u) => resolveArchonShardSlot(u.Color, u.UpgradeType)).filter(Boolean);

    // Build gaps PRÉ-SÉLECTIONNÉS d'après l'état RÉEL de la config résolue (demandé, « préselectionne
    // les build gaps selon l'état du build importé ») — même philosophie que l'équivalent déjà câblé
    // pour l'import DEPUIS UN SCREENSHOT (cf. showBuildImportModal/app.js) : seuls les signaux
    // OBJECTIVEMENT dérivables de ce qu'on a résolu, jamais devinés. « Missing Prime mod » reste
    // VOLONTAIREMENT absent (même raison : rien dans un mod catalogue ne dit s'il « devrait » être
    // remplacé par sa variante Primed — beaucoup de builds n'en ont légitimement aucun).
    const order = deSlotOrder(it.category, it.type, it.name);
    const tags = [];
    // Slots généraux/Aura/Stance simplement VIDES (2026-09-06, demandé, nouveaux tags — avant cette
    // passe seuls Prime/Unmaxed existaient pour les mods, rien ne signalait un slot général ou
    // l'Aura/la Stance juste inoccupé).
    const generalSlots = order.filter((slot) => /^s\d+$/.test(slot));
    if (generalSlots.length && generalSlots.some((slot) => !modIn[slot])) tags.push('mod_missing');
    if ((order.includes('aura') && !modIn.aura) || (order.includes('aura2') && !modIn.aura2)) tags.push('aura_missing');
    if (order.includes('stance') && !modIn.stance) tags.push('stance_missing');
    if (order.includes('exilus') && !modIn.exilus) tags.push('exilus_missing');
    if (arcSlots.length && arcSlots.some((slot) => !arcIn[slot])) tags.push('arcane_missing');
    if (it.category === 'Warframe' && !helminth) tags.push('helminth_missing');
    // Archon Shards : les 5 serties mais pas toutes Tauforged → `shard_tauforged_missing` (le
    // vrai manque n'est plus la présence des shards mais leur qualité) plutôt que `shard_missing`,
    // qui redeviendrait trompeur (2026-09-06, demandé). `archonShards[].t` déjà résolu par
    // `resolveArchonShardSlot` (couleur `_MYTHIC` = Tauforged).
    if (it.category === 'Warframe') {
      if (archonShards.length < 5) tags.push('shard_missing');
      else if (archonShards.some((s) => !s.t)) tags.push('shard_tauforged_missing');
    }
    // Incarnon traits : le CHOIX précis d'un palier EVOn à plusieurs options n'est jamais
    // résolvable depuis le dump (cf. CLAUDE.md « Traits d'Incarnon » — confirmé contre le type
    // `IEvolutionProgress` officiel de SpaceNinjaServer, `{Progress,Rank,ItemType}` seuls, aucun
    // champ de choix) → tag TOUJOURS proposé dès que l'adaptateur est INSTALLÉ sur cet item, il
    // reste toujours au moins un palier EVO2+ à renseigner à la main.
    if (it.is_incarnon && incarnonInstalledIds && incarnonInstalledIds.has(it.id)) tags.push('incarnon_traits_missing');
    // SEUL le palier EVO1 est auto-remplissable sans deviner (2026-09-08, demandé « récupérer les
    // traits de la forme incarnon automatiquement s'ils sont débloqués ») : vérifié qu'il n'a
    // JAMAIS qu'UNE option, toujours nommée « Incarnon Form », sur les 97 armes Incarnon du
    // catalogue (0 exception) — pas un vrai choix, donc sûr d'auto-sélectionner dès que `Rank>=1`
    // (le palier EST débloqué, cf. collectIncarnonRanks) ; jamais ce nom en dur, toujours relu
    // depuis le catalogue pour rester robuste à une future exception.
    let incarnonPerks = null;
    if (it.is_incarnon && incarnonInstalledIds) {
      const rank = incarnonInstalledIds.get(it.id);
      if (rank >= 1) {
        const catalog = ctx.safeJsonArr(it.incarnon_perks) || [];
        const evo1 = catalog.find((t) => t.tier === 'EVO1');
        const opt = evo1 && Array.isArray(evo1.options) && evo1.options.length === 1 ? evo1.options[0] : null;
        if (opt && typeof opt.n === 'string' && opt.n) incarnonPerks = { EVO1: opt.n };
      }
    }
    if (Object.values(resolved.mod_loadout || {}).some((v) => { const m = modByUn.get(v.unique_name); return m && (v.rank || 0) < (m.fusion_limit || 5); })) tags.push('mod_unmaxed');
    if (Object.values(resolved.arcane_loadout || {}).some((v) => { const a = arcaneByUn.get(v.unique_name); return a && (v.rank || 0) < (a.max_rank || 5); })) tags.push('arcane_unmaxed');
    const baseStatsKind = (() => { const bs = ctx.safeJsonObj(it.base_stats); return bs ? bs.kind : null; })();
    if ((baseStatsKind === 'gun' || baseStatsKind === 'melee') && !hasRivenLike) tags.push('riven_missing');

    out.push({
      itemId: it.id, itemName: it.name, itemCategory: it.category, itemType: it.type,
      configIndex: raw.configIndex, name: raw.name || `Config ${raw.configIndex + 1}`,
      importUid: raw.importUid, modCount, arcCount, modIn, arcIn, tags, helminth, archonShards,
      incarnonPerks, updateId,
    });
  }
  return out;
}

// Catégorie SYNTHÉTIQUE passée à `deSlotOrder` (ordre PHYSIQUE des slots) pour un kind modulaire —
// DIFFÉRENTE de `modularSlotCategory(kind)` (le VRAI gabarit de VALIDATION consommé par
// `cleanModLoadout`/`resolveModLoadout`, déjà câblé côté sauvegarde manuelle, routes/modular.mjs) :
// kitgun/zaw gardent `modularSlotCategory→null` (validation), mais leur ORDRE physique diffère —
// Kitgun retombe sur le repli par défaut de `deSlotOrder` (category=null → gen(8)+exilus, correct :
// pas d'Aura/Stance, un Exilus via l'adaptateur générique) tandis que Zaw a besoin du même ordre
// qu'une arme de mêlée catalogue (gen(8)+stance+exilus, cf. CLAUDE.md « Zaw : Stance équipable » —
// `modularModCompatTags.zaw` réutilise déjà le pool Melee) → catégorie 'Melee' ICI SEULEMENT, pour
// cette décision d'ordre, jamais transmise à `cleanModLoadout`. Hound/MOA/Amp gardent la MÊME
// catégorie pour les deux usages ('Pet'/'Amp', déjà correctes dans `deSlotOrder`).
function modularDecodeCategory(kind) {
  if (kind === 'zaw') return 'Melee';
  return kind === 'hound' || kind === 'moa' ? 'Pet' : kind === 'amp' ? 'Amp' : null;
}

// Clé de contenu d'un assemblage modulaire (kind + composition PAR SLOT dans l'ORDRE canonique de
// `MODULAR_KINDS[kind].slots`, cf. `cleanModularParts` qui écrit ses parts dans ce même ordre) —
// permet de retrouver un `user_modular` existant PAR CE QU'IL EST, indépendamment de son
// `import_uid` (absent pour tout assemblage créé À LA MAIN, cf. `resolveModularConfigs` ci-dessous).
function modularPartsKey(kind, parts) {
  const slots = (MODULAR_KINDS[kind] && MODULAR_KINDS[kind].slots) || [];
  return `${kind}:${slots.map((s) => (parts && parts[s]) || '').join('|')}`;
}

// Configs d'objets MODULAIRES (Kitgun/Zaw/Amp/MOA/Hound, 2026-09-06, demandé « chantier import
// configs modulaires ») — même esprit que `resolveRealConfigs` juste au-dessus (mods/arcanes/rangs
// décodés depuis Upgrades[]/Polarity[] via `resolveConfigLoadout`), mais la cible est un
// `user_modular_config` (clé = `modular_id`) plutôt qu'un `config` catalogue (clé = `item_id`) — un
// objet modulaire n'a pas de ligne `item`, `deSlotOrder` a donc besoin du mapping DÉDIÉ ci-dessus.
// **Non vérifié contre une VRAIE capture d'écran d'une config Kitgun/Zaw/Amp/Hound/MOA en jeu**
// (contrairement à `deSlotOrder` pour les items catalogue, confirmé sur des dizaines de builds
// réels indépendants, cf. CLAUDE.md) — repose sur le même raisonnement déjà appliqué ailleurs
// (`modularSlotCategory`/`modularModCompatTags`), risque résiduel assumé faute de capture
// disponible pour ces 5 kinds précis.
//
// **Bug réel corrigé (2026-09-06, signalé « pas de build pour mes modulaires malgré un réimport »)** :
// la 1ʳᵉ version exigeait un `import_uid` déjà posé sur `user_modular` — or la quasi-totalité des
// assemblages existants ont été créés À LA MAIN dans l'Arsenal, BIEN AVANT ce chantier (import des
// assemblages lui-même n'existe que depuis peu) : `import_uid` y est structurellement NULL, aucune
// config n'était donc JAMAIS rattachable, quel que soit le nombre de réimports. Fix : appariement
// PAR CONTENU (`modularPartsKey`, kind+parts) en repli si aucun `import_uid` ne matche — retrouve
// l'assemblage par CE QU'IL EST, peu importe comment il est arrivé en base. Ambiguïté (2 assemblages
// du même kind avec EXACTEMENT les mêmes pièces) → aucun candidat plutôt qu'un rattachement au
// hasard ; une ligne DB n'est réclamée QUE par le premier `oid` scanné qui la matche (`claimedIds`),
// pour ne jamais attacher 2 assemblages RÉELS distincts du dump à la même ligne côté app.
function resolveModularConfigs(ctx, userId, inv, modularPartIndex) {
  const { db } = ctx;
  const upById = new Map();
  for (const u of inv.Upgrades || []) {
    const oid = u && u.ItemId && u.ItemId.$oid;
    if (oid) upById.set(oid, u);
  }
  const modByUn = new Map(db.prepare('SELECT id, unique_name, fusion_limit FROM mod').all().map((m) => [m.unique_name, m]));
  const arcaneByUn = new Map(db.prepare('SELECT id, unique_name, max_rank FROM arcane').all().map((a) => [a.unique_name, a]));
  const allAssemblies = db.prepare('SELECT id, kind, parts, import_uid FROM user_modular WHERE user_id=?').all(userId);
  const assemblyByOid = new Map(allAssemblies.filter((r) => r.import_uid).map((r) => [r.import_uid, r]));
  const byContentKey = new Map();
  for (const r of allAssemblies) {
    const key = modularPartsKey(r.kind, ctx.safeJsonObj(r.parts) || {});
    byContentKey.set(key, byContentKey.has(key) ? null : r); // null = ambigu (≥2 correspondances)
  }
  const claimedIds = new Set();
  // Appariement par POSITION (modular_id+index), même correctif que `resolveRealConfigs`
  // ci-dessus (2026-09-08) : l'assemblage lui-même est déjà retrouvé PAR CONTENU même si son
  // `import_uid` change (`byContentKey`), mais SES configs restaient jusqu'ici comparées par
  // `import_uid` seul — un ré-import après reconstruction de l'assemblage empilait un doublon à
  // côté de l'ancienne config au lieu de la remplacer.
  const existingByPos = new Map(
    db.prepare('SELECT id, modular_id, position, is_auto_import, import_uid FROM user_modular_config WHERE user_id=?').all(userId)
      .map((r) => [`${r.modular_id}:${r.position}`, r]),
  );
  // Même correctif que `resolveRealConfigs` ci-dessus (2026-09-19, même bug — `position` séquentiel
  // interne ≠ `configIndex` de DE) : index par import_uid SEUL, position-indépendant.
  const existingByUid = new Map(
    [...existingByPos.values()].filter((r) => r.import_uid).map((r) => [r.import_uid, r]),
  );

  const out = [];
  for (const raw of collectModularConfigs(inv, modularPartIndex)) {
    if (!raw.importUid) continue;
    let asm = assemblyByOid.get(raw.oid);
    if (!asm) {
      const cand = byContentKey.get(modularPartsKey(raw.kind, raw.parts));
      if (cand && !claimedIds.has(cand.id)) asm = cand;
    }
    if (!asm) continue; // assemblage introuvable/ambigu en base → rien à rattacher, jamais un id inventé
    claimedIds.add(asm.id);
    const existingAtPos = existingByPos.get(`${asm.id}:${raw.configIndex}`);
    if (existingByUid.has(raw.importUid)) continue;
    const updateId = existingAtPos && existingAtPos.is_auto_import ? existingAtPos.id : null;
    const { kind } = asm;
    // Grip du Kitgun (Primary/Secondary Arcane routé par emplacement a2, cf.
    // modularArcaneCompatTagsForSlot) — lu depuis les parts DÉJÀ stockées de l'assemblage, pas
    // re-décodé depuis le dump (même donnée, une seule source une fois l'assemblage appliqué).
    let gripClass = null;
    if (kind === 'kitgun') {
      const grip = (ctx.safeJsonObj(asm.parts) || {}).Grip;
      if (grip) {
        const p = db.prepare("SELECT grip_class FROM modular_part WHERE unique_name=? AND kind='kitgun' AND part_slot='Grip'").get(grip);
        gripClass = p ? p.grip_class : null;
      }
    }
    // Riven équipé : ItemType RECONNAISSABLE (même signal que resolveRealConfigs ci-dessus, jamais
    // catalogué comme mod/arcane) — sert UNIQUEMENT à pré-sélectionner `riven_missing` plus bas,
    // jamais à équiper quoi que ce soit (2026-09-06, signalé « les rivens sont disponibles… est-ce
    // normal que le tag ne soit pas activé automatiquement » sur un Kitgun réel — ce signal
    // existait déjà pour les items catalogue, jamais étendu aux modulaires).
    let hasRivenLike = false;
    const entries = raw.upgradesRaw.map((oid) => {
      if (!oid) return null;
      const u = upById.get(oid);
      if (!u || !u.ItemType) return null;
      let lvl = 0;
      try { lvl = JSON.parse(u.UpgradeFingerprint || '{}').lvl || 0; } catch { /* fingerprint illisible → rang 0 */ }
      if (arcaneByUn.has(u.ItemType)) return { itemType: u.ItemType, lvl, isArcane: true, mod: null };
      const m = modByUn.get(u.ItemType);
      if (m) return { itemType: u.ItemType, lvl, isArcane: false, mod: m };
      if (u.ItemType.startsWith('/Lotus/Upgrades/Mods/Randomized/')) hasRivenLike = true;
      return null;
    });
    const polarityBySlot = new Map((raw.polarityRaw || []).map((p) => [p.Slot, p.Value]));
    const arcSlots = ctx.modularArcaneSlotsFor(kind);
    const resolved = resolveConfigLoadout(entries, polarityBySlot, modularDecodeCategory(kind), null, null, arcSlots);
    if (!resolved.mod_loadout && !resolved.arcane_loadout) continue;

    const modIn = {};
    for (const [slot, v] of Object.entries(resolved.mod_loadout || {})) {
      const m = modByUn.get(v.unique_name);
      if (m) modIn[slot] = { id: m.id, rank: v.rank, polarity: v.polarity || null, placed: !!v.polarity };
    }
    const arcIn = {};
    for (const [slot, v] of Object.entries(resolved.arcane_loadout || {})) {
      const a = arcaneByUn.get(v.unique_name);
      if (a) arcIn[slot] = { id: a.id, rank: v.rank };
    }
    const modCount = Object.keys(modIn).length, arcCount = Object.keys(arcIn).length;
    if (!modCount && !arcCount) continue; // catalogue local pas encore ré-enrichi → rien d'utilisable

    // Slots généraux/Stance/Exilus VIDES (2026-09-06, demandé — Kitgun/Zaw ont bien un Exilus et
    // Zaw a une Stance, cf. `modularDecodeCategory`) : aucun Amp/Hound/MOA/Aura/Helminth/Shard ici,
    // ces concepts n'existent pas pour un modulaire — Riven EN REVANCHE s'applique à Kitgun/Zaw
    // (cf. juste en dessous, ajouté le même jour — signalé « les rivens sont disponibles… le tag
    // n'est pas activé automatiquement » sur un Kitgun réel n'ayant aucun riven équipé).
    const order = deSlotOrder(modularDecodeCategory(kind), null, null);
    const tags = [];
    const generalSlots = order.filter((slot) => /^s\d+$/.test(slot));
    if (generalSlots.length && generalSlots.some((slot) => !modIn[slot])) tags.push('mod_missing');
    if (order.includes('stance') && !modIn.stance) tags.push('stance_missing');
    if (order.includes('exilus') && !modIn.exilus) tags.push('exilus_missing');
    // Riven : seuls Kitgun/Zaw en jeu (même règle que buildTagVisible côté front).
    if ((kind === 'kitgun' || kind === 'zaw') && !hasRivenLike) tags.push('riven_missing');
    if (arcSlots.length && arcSlots.some((slot) => !arcIn[slot])) tags.push('arcane_missing');
    if (Object.values(resolved.mod_loadout || {}).some((v) => { const m = modByUn.get(v.unique_name); return m && (v.rank || 0) < (m.fusion_limit || 5); })) tags.push('mod_unmaxed');
    if (Object.values(resolved.arcane_loadout || {}).some((v) => { const a = arcaneByUn.get(v.unique_name); return a && (v.rank || 0) < (a.max_rank || 5); })) tags.push('arcane_unmaxed');

    out.push({
      modularId: asm.id, kind, kindLabel: ctx.MODULAR_KINDS[kind]?.label || kind, gripClass,
      configIndex: raw.configIndex, name: raw.name || `Config ${raw.configIndex + 1}`,
      importUid: raw.importUid, modCount, arcCount, modIn, arcIn, tags, updateId,
    });
  }
  return out;
}

// Ré-synchronise IMMÉDIATEMENT les POLARITÉS de configs DÉJÀ importées (import_uid existant) dont
// la résolution a changé suite à un correctif de AP_SLOT_POLARITY (ex. AP_UNIVERSAL corrigé
// 2026-09-05, signalé par l'utilisateur sur plusieurs vrais builds — cf. CLAUDE.md/docs/
// build-creator.md) — SANS ça un simple ré-upload du même fichier ne corrige JAMAIS une config déjà
// en base : `resolveRealConfigs` ci-dessus saute tout `import_uid` déjà présent (`continue` dès la
// 1ʳᵉ ligne de sa boucle), et rien ne re-déclenche sa résolution. Détecte, SLOT PAR SLOT, les cas où
// (a) le mod stocké dans ce slot est EXACTEMENT le même (id+rang) que ce que le fichier réimporte à
// cette position — preuve que l'utilisateur n'a jamais retouché CE SLOT précis depuis l'import — ET
// (b) la polarité fraîchement résolue diffère de celle stockée. Ne touche JAMAIS un slot où le mod a
// changé depuis (édition manuelle, re-fusion à un autre rang…) : dans le doute, le slot n'est
// simplement pas corrigé. **Appliqué EN SILENCE au scan, sans passer par la revue** (2026-09-05,
// demandé « si ça n'a aucune incidence sur les builds on s'embête pas avec ça » — 1ʳᵉ version de ce
// mécanisme exposait les candidats dans `#reviewModal` pour un clic explicite ; le garde-fou
// id+rang exact rend un slot proposé STRICTEMENT équivalent à un slot sûr à corriger, la revue
// n'ajoutait donc que de la friction sans réduire aucun risque réel — contrairement au reste de
// l'import, qui AJOUTE des données nouvelles et mérite une confirmation). Mécanisme GÉNÉRIQUE,
// réutilisable pour tout futur correctif similaire de AP_SLOT_POLARITY — pas un patch ad hoc pour ce
// seul bug.
//
// **+ RE-SIGNALEMENT si le CONTENU a réellement changé en jeu** (2026-09-05, demandé « si un
// changement se produit sur une même config [mods/polarité/archon shard/helminth] le tag
// auto-import réapparaît ») : au-delà de la ré-sync de polarité ci-dessus (qui corrige un bug DU
// SITE, jamais une action du joueur), cette même passe détecte un VRAI changement de contenu —
// mod différent ou re-fusionné à un autre rang sur un slot, arcane différent, Archon Shards
// modifiés, ou Helminth changé — depuis le fichier RÉ-IMPORTÉ. Si un tel changement est trouvé
// ET que la config n'était plus marquée « Auto imported » (déjà confirmée/revue), le chip est
// remis à 1 — un signal honnête que le fichier source a évolué depuis la dernière confirmation.
// **Jamais un ré-écrasement du contenu** : contrairement à la ré-sync de polarité (dont le
// garde-fou id+rang exact la rend structurellement sûre), on ne sait PAS si un écart de contenu
// vient d'une vraie partie jouée ou d'une modification volontaire faite directement sur le site
// (un build "théorique" qui diverge exprès de l'inventaire réel) — donc seul le CHIP change, les
// mods/arcanes/shards/Helminth stockés restent INTACTS, à l'utilisateur de comparer et décider.
// Renvoie `{configsFixed, slotsFixed, configsReflagged}` (compteurs, pour un message informatif).
function reconcileImportedConfigs(ctx, userId, inv) {
  const { db, safeJsonArr } = ctx;
  const upById = new Map();
  for (const u of inv.Upgrades || []) {
    const oid = u && u.ItemId && u.ItemId.$oid;
    if (oid) upById.set(oid, u);
  }
  const modByUn = new Map(db.prepare('SELECT id, unique_name, name FROM mod').all().map((m) => [m.unique_name, m]));
  const arcaneByUn = new Map(db.prepare('SELECT id, unique_name FROM arcane').all().map((a) => [a.unique_name, a]));
  const itemByUn = new Map(db.prepare('SELECT id, unique_name, name, category, type FROM item').all().map((i) => [i.unique_name, i]));
  // Helminth : même résolution que resolveRealConfigs (uniqueName EXACT, aptitude innée OU
  // donneuse d'une autre frame catalogue) — dupliquée ici plutôt que partagée, même esprit que
  // modByUn/arcaneByUn/itemByUn déjà ré-interrogés séparément dans les 2 fonctions.
  const abilityByUn = new Map();
  for (const row of db.prepare("SELECT id, abilities, alt_abilities FROM item WHERE category='Warframe'").all()) {
    for (const rawAb of [row.abilities, row.alt_abilities]) {
      if (!rawAb) continue;
      let arr; try { arr = JSON.parse(rawAb); } catch { continue; }
      for (const a of arr || []) { if (a && a.uniqueName) abilityByUn.set(a.uniqueName, { itemId: row.id, name: a.name }); }
    }
  }
  const existingByUid = new Map(
    db.prepare('SELECT id, item_id, position, name, mod_loadout, arcane_loadout, archon_shards, has_helminth, helminth_ability, helminth_slot, is_auto_import, import_uid, import_missing FROM config WHERE user_id=? AND import_uid IS NOT NULL').all(userId)
      .map((r) => [r.import_uid, r]),
  );
  let configsFixed = 0, slotsFixed = 0, configsReflagged = 0;
  if (!existingByUid.size) return { configsFixed, slotsFixed, configsReflagged };
  // Canonicalise un tableau de shards {c,t,b?} pour une comparaison insensible à l'ordre.
  const shardKey = (arr) => (Array.isArray(arr) ? arr : []).map((s) => `${s.c}:${s.t ? 1 : 0}:${s.b || ''}`).sort().join('|');
  // « Pas retrouvée au dernier scan » (2026-09-10, confirmé « si une config est supprimée en jeu
  // entre deux imports elle reste sur le site » — jamais de suppression, un SIGNAL) : toute
  // position (item_id+index) portant une trace réelle de contenu DANS CE SCAN (`collectRealConfigs`
  // filtre déjà les Upgrades entièrement vides) — peu importe si son `import_uid` exact a changé
  // (arme reconstruite) — compte comme « toujours là ». Rempli au fil de la boucle principale
  // ci-dessous (même itération, aucun 2ᵉ passage sur `collectRealConfigs`).
  const freshPositions = new Set();

  for (const raw of collectRealConfigs(inv)) {
    if (!raw.importUid) continue;
    const existingRow = existingByUid.get(raw.importUid);
    const it = resolveImportCatalogItem(itemByUn, raw.itemType);
    if (it) freshPositions.add(`${it.id}:${raw.configIndex}`);
    if (!existingRow) continue; // pas encore importée → resolveRealConfigs s'en charge, pas nous
    if (!it) continue;
    const entries = raw.upgradesRaw.map((oid) => {
      if (!oid) return null;
      const u = upById.get(oid);
      if (!u || !u.ItemType) return null;
      let lvl = 0;
      try { lvl = JSON.parse(u.UpgradeFingerprint || '{}').lvl || 0; } catch { /* fingerprint illisible → rang 0 */ }
      if (arcaneByUn.has(u.ItemType)) return { itemType: u.ItemType, lvl, isArcane: true, mod: null };
      const m = modByUn.get(u.ItemType);
      return m ? { itemType: u.ItemType, lvl, isArcane: false, mod: m } : null;
    });
    const polarityBySlot = new Map((raw.polarityRaw || []).map((p) => [p.Slot, p.Value]));
    const arcSlots = ctx.arcaneSlotsFor(it.category, it.type, it.name);
    const resolved = resolveConfigLoadout(entries, polarityBySlot, it.category, it.type, it.name, arcSlots);
    if (!resolved.mod_loadout && !resolved.arcane_loadout) continue;

    // ---- 0) Config JAMAIS confirmée (`is_auto_import=1`) : SYNC COMPLET, pas de garde-fou à
    // opposer — rien de manuel à protéger puisque l'utilisateur ne l'a encore jamais « réclamée »
    // en cliquant le ✓ (2026-09-10, signalé « Archon shards non changés entre deux imports,
    // exemple Uriel ») : les sections 1/1b/2 ci-dessous ne corrigeaient QUE la polarité et un
    // bonus de shard MANQUANT (jamais une couleur/Tauforged qui change réellement), et la
    // détection de « contenu changé » de la section 2 ne faisait QUE re-signaler une config déjà
    // CONFIRMÉE sans jamais toucher aux données — pour la config encore auto-importée (l'immense
    // majorité, personne ne confirme chaque build un par un), rien ne synchronisait jamais mods/
    // arcanes/shards/Helminth au-delà du tout premier import, même sur une SIMPLE re-scan (jamais
    // d'instance DE rebuilt) où `resolveRealConfigs` suppose À TORT que ce cas est « déjà géré
    // ici ». Réutilise EXACTEMENT la même construction que `resolveRealConfigs`/l'apply (modIn/
    // arcIn puis `cleanModLoadout`/`cleanArcaneLoadout`, le VRAI garde-fou) — le résultat d'un
    // re-scan sur une config encore non confirmée est donc identique à ce qu'un tout premier
    // import produirait. `incarnon_perks`/`tags`/`name` NON resynchronisés ici (portée limitée au
    // symptôme signalé — mods/arcanes/shards/Helminth ; `incarnonInstalledIds` n'est pas
    // disponible dans cette fonction, l'ajouter serait un chantier séparé).
    if (existingRow.is_auto_import) {
      const modIn = {};
      for (const [slot, v] of Object.entries(resolved.mod_loadout || {})) {
        const m = modByUn.get(v.unique_name);
        if (m) modIn[slot] = { id: m.id, rank: v.rank, polarity: v.polarity || null, placed: !!v.polarity };
      }
      const arcIn = {};
      for (const [slot, v] of Object.entries(resolved.arcane_loadout || {})) {
        const a = arcaneByUn.get(v.unique_name);
        if (a) arcIn[slot] = { id: a.id, rank: v.rank };
      }
      const freshModLoadout = ctx.cleanModLoadout(modIn, it.category, it.type, it.name, userId, it.id);
      const freshArcLoadout = ctx.cleanArcaneLoadout(arcIn, arcSlots);
      let hasHelminth = 0, helminthId = null, helminthAbility = null, helminthSlot = null;
      if (it.category === 'Warframe' && raw.abilityOverride) {
        const inn = INNATE_BY_UNIQUE_NAME.get(raw.abilityOverride.ability);
        if (inn) { hasHelminth = 1; helminthAbility = inn.name; helminthSlot = raw.abilityOverride.index; }
        else {
          const donor = abilityByUn.get(raw.abilityOverride.ability);
          if (donor) { hasHelminth = 1; helminthId = donor.itemId; helminthAbility = donor.name; helminthSlot = raw.abilityOverride.index; }
        }
      }
      const freshShards = it.category === 'Warframe'
        ? ctx.cleanShards((raw.archonShards || []).map((u) => resolveArchonShardSlot(u.Color, u.UpgradeType)).filter(Boolean))
        : null;
      db.prepare(`UPDATE config SET mod_loadout=?, arcane_loadout=?, has_helminth=?, helminth_id=?, helminth_ability=?, helminth_slot=?, archon_shards=? WHERE id=? AND user_id=?`)
        .run(freshModLoadout, freshArcLoadout, hasHelminth, helminthId, helminthAbility, helminthSlot, freshShards, existingRow.id, userId);
      configsFixed++;
      continue;
    }

    // ---- 1) Ré-sync SILENCIEUSE de polarité (id+rang identiques, polarité seule diffère) ----
    const stored = ctx.safeJsonObj(existingRow.mod_loadout) || {};
    let touched = false;
    for (const [slot, fresh] of Object.entries(resolved.mod_loadout || {})) {
      const freshMod = modByUn.get(fresh.unique_name);
      if (!freshMod) continue;
      const cur = stored[slot];
      if (!cur || cur.id !== freshMod.id || (cur.rank || 0) !== (fresh.rank || 0)) continue;
      const freshPol = fresh.polarity || null;
      const curPol = cur.polarity || null;
      if (freshPol === curPol) continue; // déjà correct, rien à faire
      // `placed` suit la même règle qu'à l'import initial (cf. resolveRealConfigs ci-dessus) : une
      // polarité RÉVÉLÉE par ce correctif vient du même dump réel, donc physiquement posée en jeu ;
      // une polarité RETIRÉE par ce correctif (freshPol=null) redescend `placed` à false, même si
      // `cleanModLoadout` l'aurait de toute façon forcé à false sans polarité (défensif, pas un no-op).
      stored[slot] = { ...cur, polarity: freshPol, placed: !!freshPol };
      touched = true;
      slotsFixed++;
    }
    if (touched) {
      const modLoadout = ctx.cleanModLoadout(stored, it.category, it.type, it.name, userId, it.id);
      db.prepare('UPDATE config SET mod_loadout=? WHERE id=? AND user_id=?').run(modLoadout, existingRow.id, userId);
      configsFixed++;
    }

    // ---- 1b) Archon Shards : backfill SILENCIEUX du bonus (`b`) MANQUANT, jamais un remplacement
    // (2026-09-09, signalé « sur la config Profit Taker la health regen ne s'est pas mise
    // automatiquement pour la shard blue ») — cette fonction ne touchait JAMAIS `archon_shards`
    // une fois la config créée (seule la comparaison de contenu en section 2 ci-dessous en tenait
    // compte, et UNIQUEMENT pour re-signaler le chip sur une config déjà CONFIRMÉE, jamais pour
    // corriger les données, et jamais du tout sur une config encore `is_auto_import=1` comme
    // celle-ci, à cause du `continue` juste plus bas) : un shard importé AVANT un correctif de
    // détection (ex. l'élimination azure→health_regen ajoutée à `resolveArchonShardSlot`, cf.
    // bullet dédié) restait donc bloqué SANS bonus pour toujours, même après un re-scan avec le
    // correctif déployé. Comparaison par POSITION (même ordre que `it.ArchonCrystalUpgrades`,
    // reflet du socket physique — stable d'un scan à l'autre) + vérifiée par couleur/Tauforged en
    // sécurité (une réelle réorganisation des sockets, jamais vue mais possible, ne comble alors
    // rien plutôt que de mal assigner un bonus). Seul un `b` ABSENT est comblé — un bonus déjà
    // posé (auto-détecté différemment avant CE correctif, OU choisi à la main via l'UI) n'est
    // JAMAIS écrasé.
    if (it.category === 'Warframe') {
      const storedShards = safeJsonArr(existingRow.archon_shards) || [];
      const freshShards = (raw.archonShards || []).map((u) => resolveArchonShardSlot(u.Color, u.UpgradeType)).filter(Boolean);
      if (storedShards.length === freshShards.length && storedShards.length) {
        let shardsTouched = false;
        const merged = storedShards.map((cur, idx) => {
          const fresh = freshShards[idx];
          if (cur && !cur.b && fresh && fresh.b && cur.c === fresh.c && (cur.t ? 1 : 0) === (fresh.t ? 1 : 0)) {
            shardsTouched = true;
            return { ...cur, b: fresh.b };
          }
          return cur;
        });
        if (shardsTouched) {
          db.prepare('UPDATE config SET archon_shards=? WHERE id=? AND user_id=?').run(ctx.cleanShards(merged), existingRow.id, userId);
          configsFixed++;
        }
      }
    }

    // ---- 2) Config CONFIRMÉE (`is_auto_import=0` — la seule qui atteint encore ce point, la
    // branche « 0 » plus haut a déjà `continue`-é toute config non confirmée) : détection de
    // CONTENU changé → re-signale (chip), ne touche JAMAIS aux données, un build confirmé reste
    // sacré tant que l'utilisateur ne l'a pas explicitement reconfirmé après avoir vu le chip.
    let contentChanged = false;
    // Mods : union des slots stockés ET frais, comparés par id+rang (jamais la polarité seule,
    // déjà gérée à part ci-dessus — sinon CHAQUE correctif de mapping de polarité re-déclencherait
    // le chip alors que rien n'a bougé côté joueur).
    const freshMods = resolved.mod_loadout || {};
    for (const slot of new Set([...Object.keys(stored), ...Object.keys(freshMods)])) {
      const cur = stored[slot] || null;
      const freshRaw = freshMods[slot];
      const fresh = freshRaw ? modByUn.get(freshRaw.unique_name) : null;
      const curId = cur ? cur.id : null, curRank = cur ? (cur.rank || 0) : null;
      const freshId = fresh ? fresh.id : (freshRaw ? undefined : null); // mod inconnu du catalogue → ignoré (jamais un faux changement)
      if (freshId === undefined) continue;
      const freshRank = freshRaw ? (freshRaw.rank || 0) : null;
      if (curId !== freshId || curRank !== freshRank) { contentChanged = true; break; }
    }
    // Arcanes : même principe, union des slots.
    if (!contentChanged) {
      const storedArc = ctx.safeJsonObj(existingRow.arcane_loadout) || {};
      const freshArc = resolved.arcane_loadout || {};
      for (const slot of new Set([...Object.keys(storedArc), ...Object.keys(freshArc)])) {
        const cur = storedArc[slot] || null;
        const freshRaw = freshArc[slot];
        const fresh = freshRaw ? arcaneByUn.get(freshRaw.unique_name) : null;
        const curId = cur ? cur.id : null, curRank = cur ? (cur.rank || 0) : null;
        const freshId = fresh ? fresh.id : (freshRaw ? undefined : null);
        if (freshId === undefined) continue;
        const freshRank = freshRaw ? (freshRaw.rank || 0) : null;
        if (curId !== freshId || curRank !== freshRank) { contentChanged = true; break; }
      }
    }
    // Archon Shards : comparaison canonique insensible à l'ordre.
    if (!contentChanged && it.category === 'Warframe') {
      const freshShards = (raw.archonShards || []).map((u) => resolveArchonShardSlot(u.Color, u.UpgradeType)).filter(Boolean);
      if (shardKey(safeJsonArr(existingRow.archon_shards)) !== shardKey(freshShards)) contentChanged = true;
    }
    // Helminth : même résolution que resolveRealConfigs (uniqueName EXACT).
    if (!contentChanged && it.category === 'Warframe') {
      let freshHelm = null;
      if (raw.abilityOverride) {
        const inn = INNATE_BY_UNIQUE_NAME.get(raw.abilityOverride.ability);
        if (inn) freshHelm = { ability: inn.name, slot: raw.abilityOverride.index };
        else { const donor = abilityByUn.get(raw.abilityOverride.ability); if (donor) freshHelm = { ability: donor.name, slot: raw.abilityOverride.index }; }
      }
      const curHelm = existingRow.has_helminth ? { ability: existingRow.helminth_ability, slot: existingRow.helminth_slot } : null;
      const same = (!curHelm && !freshHelm) || (curHelm && freshHelm && curHelm.ability === freshHelm.ability && curHelm.slot === freshHelm.slot);
      if (!same) contentChanged = true;
    }
    if (contentChanged) {
      db.prepare('UPDATE config SET is_auto_import=1 WHERE id=? AND user_id=?').run(existingRow.id, userId);
      configsReflagged++;
    }
  }

  // ---- 3) « Pas retrouvée au dernier scan » : pose/efface `import_missing` sur TOUTE config
  // déjà importée (confirmée ou non — contrairement à la section 2 ci-dessus, ce signal ne dépend
  // pas de `is_auto_import`) dont la position n'a AUCUNE trace dans `freshPositions`. Auto-corrigé
  // dans les 2 sens à chaque scan (jamais figé une fois posé) : un faux positif (fichier partiel la
  // fois précédente) se corrige tout seul au prochain scan complet, sans geste de l'utilisateur.
  for (const row of existingByUid.values()) {
    const missing = freshPositions.has(`${row.item_id}:${row.position}`) ? 0 : 1;
    if (!!row.import_missing !== !!missing) {
      db.prepare('UPDATE config SET import_missing=? WHERE id=? AND user_id=?').run(missing, row.id, userId);
    }
  }
  return { configsFixed, slotsFixed, configsReflagged };
}

// Même mécanisme que `reconcileImportedConfigs` ci-dessus, pour les configs D'OBJETS MODULAIRES
// (Kitgun/Zaw/Amp/Hound/MOA, `user_modular_config`) — jamais couvert jusqu'ici (2026-09-07,
// trouvé en corrigeant le bug `AP_PRECEPT` ci-dessus/src/config-import.mjs : un Hound/MOA assemblé
// avec des mods de Précepte importés porte exactement le même risque de polarité périmée qu'une
// Sentinelle/un Pet catalogue, mais `reconcileImportedConfigs` ne relit que `collectRealConfigs`
// — jamais `collectModularConfigs`). Même discipline : ne touche QUE les slots où le mod (id+rang)
// stocké est identique à ce que le fichier réimporte à cette position ; jamais de Shard/Helminth
// pour un modulaire (cf. `resolveModularConfigs`), le contenu comparé se limite donc à mods+arcanes.
function reconcileImportedModularConfigs(ctx, userId, inv, modularPartIndex) {
  const { db } = ctx;
  const upById = new Map();
  for (const u of inv.Upgrades || []) {
    const oid = u && u.ItemId && u.ItemId.$oid;
    if (oid) upById.set(oid, u);
  }
  const modByUn = new Map(db.prepare('SELECT id, unique_name FROM mod').all().map((m) => [m.unique_name, m]));
  const arcaneByUn = new Map(db.prepare('SELECT id, unique_name FROM arcane').all().map((a) => [a.unique_name, a]));
  const assemblyById = new Map(db.prepare('SELECT id, kind FROM user_modular WHERE user_id=?').all(userId).map((r) => [r.id, r]));
  const existingByUid = new Map(
    db.prepare('SELECT id, modular_id, mod_loadout, arcane_loadout, is_auto_import, import_uid, import_missing FROM user_modular_config WHERE user_id=? AND import_uid IS NOT NULL').all(userId)
      .map((r) => [r.import_uid, r]),
  );
  let configsFixed = 0, slotsFixed = 0, configsReflagged = 0;
  if (!existingByUid.size) return { configsFixed, slotsFixed, configsReflagged };
  // « Pas retrouvée au dernier scan » (cf. `reconcileImportedConfigs`, même signal) : ici, PAS de
  // regroupement par catalogue+position possible (un assemblage modulaire EST sa propre instance,
  // aucun « type » partagé entre 2 instances rebuilt) — repli sur une correspondance EXACTE par
  // `import_uid` (moins tolérant qu'une reconstruction en Foundry, mais un tel cas créerait de
  // toute façon un TOUT nouvel assemblage côté site, hors du périmètre de cette fonction).
  const freshUids = new Set();

  for (const raw of collectModularConfigs(inv, modularPartIndex)) {
    if (!raw.importUid) continue;
    freshUids.add(raw.importUid);
    const existingRow = existingByUid.get(raw.importUid);
    if (!existingRow) continue; // pas encore importée → resolveModularConfigs s'en charge, pas nous
    const asm = assemblyById.get(existingRow.modular_id);
    if (!asm) continue; // assemblage supprimé depuis → rien à recalculer
    const { kind } = asm;
    const entries = raw.upgradesRaw.map((oid) => {
      if (!oid) return null;
      const u = upById.get(oid);
      if (!u || !u.ItemType) return null;
      let lvl = 0;
      try { lvl = JSON.parse(u.UpgradeFingerprint || '{}').lvl || 0; } catch { /* fingerprint illisible → rang 0 */ }
      if (arcaneByUn.has(u.ItemType)) return { itemType: u.ItemType, lvl, isArcane: true, mod: null };
      const m = modByUn.get(u.ItemType);
      return m ? { itemType: u.ItemType, lvl, isArcane: false, mod: m } : null;
    });
    const polarityBySlot = new Map((raw.polarityRaw || []).map((p) => [p.Slot, p.Value]));
    const arcSlots = ctx.modularArcaneSlotsFor(kind);
    const resolved = resolveConfigLoadout(entries, polarityBySlot, modularDecodeCategory(kind), null, null, arcSlots);
    if (!resolved.mod_loadout && !resolved.arcane_loadout) continue;

    // ---- 0) Config JAMAIS confirmée : SYNC COMPLET — même correctif que `reconcileImportedConfigs`
    // ci-dessus (2026-09-10, root cause identique : ni les mods ni les arcanes d'un modulaire
    // encore auto-importé n'étaient jamais resynchronisés au-delà du tout premier import). Pas de
    // shard/Helminth pour un modulaire (inapplicables, cf. `resolveModularConfigs`) — seuls mods+
    // arcanes à resynchroniser ici.
    if (existingRow.is_auto_import) {
      const modIn = {};
      for (const [slot, v] of Object.entries(resolved.mod_loadout || {})) {
        const m = modByUn.get(v.unique_name);
        if (m) modIn[slot] = { id: m.id, rank: v.rank, polarity: v.polarity || null, placed: !!v.polarity };
      }
      const arcIn = {};
      for (const [slot, v] of Object.entries(resolved.arcane_loadout || {})) {
        const a = arcaneByUn.get(v.unique_name);
        if (a) arcIn[slot] = { id: a.id, rank: v.rank };
      }
      const freshModLoadout = ctx.cleanModLoadout(modIn, ctx.modularSlotCategory(kind), null, null, userId, null, null);
      const freshArcLoadout = ctx.cleanArcaneLoadout(arcIn, arcSlots);
      db.prepare('UPDATE user_modular_config SET mod_loadout=?, arcane_loadout=? WHERE id=? AND user_id=?')
        .run(freshModLoadout, freshArcLoadout, existingRow.id, userId);
      configsFixed++;
      continue;
    }

    // ---- 1) Ré-sync SILENCIEUSE de polarité (id+rang identiques, polarité seule diffère) ----
    const stored = ctx.safeJsonObj(existingRow.mod_loadout) || {};
    let touched = false;
    for (const [slot, fresh] of Object.entries(resolved.mod_loadout || {})) {
      const freshMod = modByUn.get(fresh.unique_name);
      if (!freshMod) continue;
      const cur = stored[slot];
      if (!cur || cur.id !== freshMod.id || (cur.rank || 0) !== (fresh.rank || 0)) continue;
      const freshPol = fresh.polarity || null;
      const curPol = cur.polarity || null;
      if (freshPol === curPol) continue;
      stored[slot] = { ...cur, polarity: freshPol, placed: !!freshPol };
      touched = true;
      slotsFixed++;
    }
    if (touched) {
      const modLoadout = ctx.cleanModLoadout(stored, ctx.modularSlotCategory(kind), null, null, userId, null, null);
      db.prepare('UPDATE user_modular_config SET mod_loadout=? WHERE id=? AND user_id=?').run(modLoadout, existingRow.id, userId);
      configsFixed++;
    }

    // ---- 2) Config CONFIRMÉE seule atteint ce point (branche « 0 » ci-dessus déjà `continue`-é
    // toute config non confirmée) : détection de CONTENU changé (mods/arcanes) → re-signale (chip),
    // ne touche jamais aux données d'un build confirmé.
    let contentChanged = false;
    const freshMods = resolved.mod_loadout || {};
    for (const slot of new Set([...Object.keys(stored), ...Object.keys(freshMods)])) {
      const cur = stored[slot] || null;
      const freshRaw = freshMods[slot];
      const fresh = freshRaw ? modByUn.get(freshRaw.unique_name) : null;
      const curId = cur ? cur.id : null, curRank = cur ? (cur.rank || 0) : null;
      const freshId = fresh ? fresh.id : (freshRaw ? undefined : null);
      if (freshId === undefined) continue;
      const freshRank = freshRaw ? (freshRaw.rank || 0) : null;
      if (curId !== freshId || curRank !== freshRank) { contentChanged = true; break; }
    }
    if (!contentChanged) {
      const storedArc = ctx.safeJsonObj(existingRow.arcane_loadout) || {};
      const freshArc = resolved.arcane_loadout || {};
      for (const slot of new Set([...Object.keys(storedArc), ...Object.keys(freshArc)])) {
        const cur = storedArc[slot] || null;
        const freshRaw = freshArc[slot];
        const fresh = freshRaw ? arcaneByUn.get(freshRaw.unique_name) : null;
        const curId = cur ? cur.id : null, curRank = cur ? (cur.rank || 0) : null;
        const freshId = fresh ? fresh.id : (freshRaw ? undefined : null);
        if (freshId === undefined) continue;
        const freshRank = freshRaw ? (freshRaw.rank || 0) : null;
        if (curId !== freshId || curRank !== freshRank) { contentChanged = true; break; }
      }
    }
    if (contentChanged) {
      db.prepare('UPDATE user_modular_config SET is_auto_import=1 WHERE id=? AND user_id=?').run(existingRow.id, userId);
      configsReflagged++;
    }
  }

  for (const row of existingByUid.values()) {
    const missing = freshUids.has(row.import_uid) ? 0 : 1;
    if (!!row.import_missing !== !!missing) {
      db.prepare('UPDATE user_modular_config SET import_missing=? WHERE id=? AND user_id=?').run(missing, row.id, userId);
    }
  }
  return { configsFixed, slotsFixed, configsReflagged };
}

// `user_modular` du joueur, indexé par `import_uid` (= l'`oid` DE de l'instance assemblée,
// EXACTEMENT le même identifiant que `collectModularAssemblies` capture — cf. src/inventory-
// import.mjs) → { id, kind }. Partagé par `resolveNamedWarframeLoadouts` (nouveau candidat) et
// `reconcileImportedWarframeLoadouts` (comble un slot manquant sur un loadout déjà importé).
function modularByImportUid(db, userId) {
  return new Map(db.prepare('SELECT id, kind, import_uid FROM user_modular WHERE user_id=? AND import_uid IS NOT NULL').all(userId)
    .map((r) => [r.import_uid, { id: r.id, kind: r.kind }]));
}

// Résout la valeur d'UN slot de loadout nommé : catalogue d'abord (`slotItemTypes[key]` = un vrai
// `item.unique_name` pour une arme/Warframe/compagnon catalogue), repli MODULAIRE si le slot
// l'accepte (`def.modularKinds`, cf. LOADOUT_SLOTS) ET que l'`ItemId` brut (`slotOids[key]`)
// matche un `user_modular` DÉJÀ importé de ce user, du bon kind (2026-09-08, cf. bullet "modulars
// invisibles dans les loadouts" — un Kitgun/Zaw/Amp/Hound/MOA n'a JAMAIS de `unique_name` au
// catalogue, seul son `ItemId` d'instance permet de le retrouver). `cleanLoadoutSlots` (appliqué
// au moment du /apply, jamais ici) reste le VRAI garde-fou final (grip class Kitgun compris) — ce
// resolver ne fait qu'un premier tri honnête, un candidat mal formé est silencieusement rejeté là.
function resolveNamedLoadoutSlotValue(ctx, def, un, oid, itemByUn, modularByUid) {
  const id = un ? itemByUn.get(un) : null;
  if (id) return { item_id: id, config_id: null };
  if (def && def.modularKinds && oid) {
    const m = modularByUid.get(oid);
    if (m && def.modularKinds.includes(m.kind)) return { modular_id: m.id, config_id: null };
  }
  return null;
}

// Résout les Loadouts NOMMÉS 'warframe' d'un dump (catalogue + modulaire + dédup), même garantie
// que resolveRealConfigs. Amp/Kitgun/Zaw/Hound-MOA résolus via `resolveNamedLoadoutSlotValue`
// (2026-09-08 — jusqu'ici seuls les items catalogue l'étaient, laissant ces slots vides même quand
// l'arme EST bien celle équipée en jeu). Un candidat qui n'a PAS encore d'assemblage `user_modular`
// correspondant (compte tout juste importé, l'assemblage n'existe pas encore à CE scan) laisse
// simplement le slot vide ici — `reconcileImportedWarframeLoadouts` le complète silencieusement au
// scan SUIVANT (déclenché automatiquement par le client après avoir appliqué les assemblages, même
// mécanisme de chaînage que pour les configs modulaires).
function resolveNamedWarframeLoadouts(ctx, userId, inv) {
  const { db, LOADOUT_SLOTS } = ctx;
  const defByKey = new Map(LOADOUT_SLOTS.map((d) => [d.key, d]));
  const itemByUn = new Map(db.prepare('SELECT id, unique_name FROM item').all().map((i) => [i.unique_name, i.id]));
  const focusByName = new Map(db.prepare("SELECT id, name FROM item WHERE category='Focus'").all().map((i) => [i.name, i.id]));
  const modularByUid = modularByImportUid(db, userId);
  const existingUids = new Set(db.prepare('SELECT import_uid FROM user_loadout WHERE user_id=? AND import_uid IS NOT NULL').all(userId).map((r) => r.import_uid));
  const out = [];
  for (const raw of collectNamedWarframeLoadouts(inv)) {
    if (!raw.importUid || existingUids.has(raw.importUid)) continue;
    const slots = {};
    for (const key of ['warframe', 'primary', 'secondary', 'melee', 'archgun', 'companion', 'companion_weapon', 'amp']) {
      const val = resolveNamedLoadoutSlotValue(ctx, defByKey.get(key), raw.slotItemTypes[key], raw.slotOids && raw.slotOids[key], itemByUn, modularByUid);
      if (val) slots[key] = val;
    }
    if (raw.focusArtifactName) {
      const id = focusByName.get(raw.focusArtifactName);
      if (id) slots.focus = { item_id: id, config_id: null };
    }
    if (!Object.keys(slots).length) continue; // rien de résolu (catalogue pas ré-enrichi ?) → pas un candidat utile
    out.push({ name: raw.name, importUid: raw.importUid, filled: Object.keys(slots).length, slots });
  }
  return out;
}

// Deux identités de slot (forme `{item_id}` OU `{modular_id}`) désignent-elles le MÊME objet ?
// Sert à décider si un `config_id` déjà posé doit être GARDÉ (identité inchangée) ou remis à zéro
// (nouvel objet dans ce slot → l'ancien build ne s'y applique plus, `autoPickLoadoutConfigs` tente
// alors d'en retrouver un pour le nouvel objet).
function sameLoadoutIdentity(a, b) {
  if (!a || !b) return false;
  if (b.item_id != null) return a.item_id === b.item_id;
  if (b.modular_id != null) return a.modular_id === b.modular_id;
  return false;
}

// RÉSYNCHRONISE EN ENTIER un loadout nommé DÉJÀ importé mais jamais CONFIRMÉ (2026-09-19, signalé
// « j'ai complètement changé le loadout Volt Plaguestar entre 2 imports mais il n'a pas changé »).
// `import_uid` (= l'`ItemId` DE du PRESET lui-même, cf. collectNamedWarframeLoadouts) désigne le
// SLOT de loadout en jeu, pas son contenu — il reste stable même quand le joueur change TOUT ce
// qui y est équipé (nouvelle Warframe/armes/compagnon dans le même preset renommé). L'ancienne
// version de cette fonction ne comblait que les clés ENCORE VIDES (`if (merged[key]) continue`),
// pensée uniquement pour le cas « l'assemblage modulaire visé n'existait pas encore au scan
// précédent » — elle ne retouchait donc JAMAIS un slot déjà identifié, même après un changement
// RÉEL en jeu : un loadout jamais confirmé restait figé sur son tout premier import pour toujours,
// peu importe le nombre de réimports. Fix, même discipline que la section « 0 » de
// `reconcileImportedConfigs` (2026-09-10) : un loadout `is_auto_import=1` (jamais confirmé par
// l'utilisateur — la SEULE garantie de stabilité du site) se resynchronise ENTIÈREMENT à chaque
// scan sur TOUS ses slots d'identité (Warframe/Primary/Secondary/Melee/Arch-Gun/Companion/
// Companion Weapon/Amp/Focus, pas seulement les 5 slots modulaires d'avant) ; un loadout CONFIRMÉ (`is_auto_import=0`,
// hors du WHERE ci-dessous) n'est JAMAIS touché — c'est précisément à ça que sert le bouton
// « Confirm loadout ». `config_id` est GARDÉ quand l'identité du slot n'a PAS changé (même item/
// modulaire qu'avant), remis à `null` sinon (`sameLoadoutIdentity`) — `autoPickLoadoutConfigs`
// (ci-dessous) retente alors un build adapté au NOUVEL objet. Un slot que ce scan ne peut pas
// résoudre (`val` null — catalogue pas encore ré-enrichi, assemblage modulaire pas encore en base)
// laisse l'identité EXISTANTE intacte, jamais un vide qui effacerait un slot correct par défaut de
// preuve. Comparaison par la forme CANONIQUE (`cleanLoadoutSlots` produit toujours le même JSON
// pour un contenu identique, ordre de clé fixe) : écrit seulement si quelque chose a RÉELLEMENT
// changé, jamais une UPDATE no-op — un re-scan sans changement en jeu reste idempotent.
function reconcileImportedWarframeLoadouts(ctx, userId, inv) {
  const { db, LOADOUT_SLOTS, safeJsonObj, cleanLoadoutSlots } = ctx;
  const rows = db.prepare("SELECT id, slots, import_uid FROM user_loadout WHERE user_id=? AND kind='warframe' AND is_auto_import=1 AND import_uid IS NOT NULL").all(userId);
  if (!rows.length) return 0;
  const byUid = new Map(rows.map((r) => [r.import_uid, r]));
  const defByKey = new Map(LOADOUT_SLOTS.map((d) => [d.key, d]));
  const itemByUn = new Map(db.prepare('SELECT id, unique_name FROM item').all().map((i) => [i.unique_name, i.id]));
  const focusByName = new Map(db.prepare("SELECT id, name FROM item WHERE category='Focus'").all().map((i) => [i.name, i.id]));
  const modularByUid = modularByImportUid(db, userId);
  let fixed = 0;
  for (const raw of collectNamedWarframeLoadouts(inv)) {
    const row = raw.importUid ? byUid.get(raw.importUid) : null;
    if (!row) continue;
    const merged = safeJsonObj(row.slots) || {};
    for (const key of ['warframe', 'primary', 'secondary', 'melee', 'archgun', 'companion', 'companion_weapon', 'amp']) {
      const val = resolveNamedLoadoutSlotValue(ctx, defByKey.get(key), raw.slotItemTypes[key], raw.slotOids && raw.slotOids[key], itemByUn, modularByUid);
      if (!val) continue; // pas résolu cette fois → identité existante préservée telle quelle
      merged[key] = { ...val, config_id: sameLoadoutIdentity(merged[key], val) ? merged[key].config_id : null };
    }
    if (raw.focusArtifactName) {
      const id = focusByName.get(raw.focusArtifactName);
      if (id) merged.focus = { item_id: id, config_id: merged.focus && merged.focus.item_id === id ? merged.focus.config_id : null };
    }
    autoPickLoadoutConfigs(db, userId, merged);
    const cleaned = cleanLoadoutSlots(userId, merged, 'warframe'); // garde-fou final (grip class comprise)
    if (!cleaned || cleaned === row.slots) continue; // rien de nouveau (identité ET config déjà stables)
    db.prepare('UPDATE user_loadout SET slots=? WHERE id=? AND user_id=?').run(cleaned, row.id, userId);
    fixed++;
  }
  return fixed;
}

// Résout les Loadouts VÉHICULE nommés ('vehicle') — même patron, ARCHWING+MECH combinés par
// `collectNamedVehicleLoadouts` (déjà PUR, cf. src/inventory-import.mjs). Pas de nom en jeu pour
// ces presets → nommage générique numéroté, éditable après import comme tout loadout.
function resolveNamedVehicleLoadouts(ctx, userId, inv) {
  const { db } = ctx;
  const itemByUn = new Map(db.prepare('SELECT id, unique_name FROM item').all().map((i) => [i.unique_name, i.id]));
  const existingUids = new Set(db.prepare('SELECT import_uid FROM user_loadout WHERE user_id=? AND import_uid IS NOT NULL').all(userId).map((r) => r.import_uid));
  const out = [];
  let i = 0;
  for (const raw of collectNamedVehicleLoadouts(inv)) {
    i++;
    if (raw.importUid && existingUids.has(raw.importUid)) continue;
    const slots = {};
    for (const key of ['archframe', 'archgun', 'archmelee', 'necramech', 'necramechgun']) {
      const un = raw.slotItemTypes[key];
      const id = un ? itemByUn.get(un) : null;
      if (id) slots[key] = { item_id: id, config_id: null };
    }
    if (!Object.keys(slots).length) continue;
    out.push({ name: `Vehicle Loadout ${i}`, importUid: raw.importUid, filled: Object.keys(slots).length, slots });
  }
  return out;
}

export async function handle(ctx, req, res, seg, method, url, user) {
  const {
    json, db, readBody, safeJsonObj, safeJsonArr, getGlyphs, fetchWarframeProfile, profileOwnedUniqueNames, WF_PROFILE_HOSTS,
    isModularKind, cleanModularParts, isKuvaTenetCoda, cleanKuvaBonus,
    wipeUserData, deleteUser, destroySession, parseCookies, COOKIE_NAME, clearCookie, isSecure,
  } = ctx;

  // POST /api/import/profile — coche la possession depuis un profil public Warframe.
  // Body : { accountId, platform } (le serveur récupère le profil) OU { profile } (JSON déjà
  // récupéré, collé par l'utilisateur). Import ADDITIF : on passe owned=1 pour les items
  // maîtrisés et on ne décoche JAMAIS (préserve les possessions et configs existantes).
  // Le match est un unique_name exact contre le catalogue ; les non-matchés (modulaires
  // Zaw/Kitgun, armes de familier, véhicules) sont par construction hors-catalogue.
  if (seg[0] === 'import' && seg[1] === 'profile' && method === 'POST') {
    const b = await readBody(req, 4 * 1024 * 1024); // un profil collé peut peser plusieurs centaines de Ko
    let profile = b.profile;
    if (typeof profile === 'string') {
      try { profile = JSON.parse(profile); } catch { return json(res, { error: 'The pasted profile is not valid JSON.' }, 400); }
    }
    if (!profile) {
      const accountId = String(b.accountId || '').trim();
      if (!/^[a-f0-9]{24}$/i.test(accountId)) return json(res, { error: 'Account ID must be 24 hex characters (find it in EE.log next to “Logged in”).' }, 400);
      const platform = WF_PROFILE_HOSTS[b.platform] ? b.platform : 'pc';
      try { profile = await fetchWarframeProfile(accountId, platform); }
      catch (e) { console.error('profile import:', e.message); return json(res, { error: 'Could not fetch that profile from Warframe (rate-limited, or wrong ID/platform). You can paste the JSON instead.' }, 502); }
    }
    const { rec, names } = profileOwnedUniqueNames(profile);
    if (!names.size) return json(res, { error: 'No mastered items found in that profile — is it the right data?' }, 422);
    const items = db.prepare('SELECT id, unique_name, category, name FROM item').all();
    const ownedIds = new Set(db.prepare('SELECT item_id FROM user_item WHERE user_id=? AND owned=1').all(user.id).map((r) => r.item_id));
    const matched = items.filter((it) => names.has(it.unique_name));
    // « Maîtrisé » = possédé AU MOINS UNE FOIS (le profil public ne distingue pas ce qui a été
    // vendu depuis) → on NE COCHE RIEN ici. On renvoie les candidats (matchés non encore
    // possédés) pour que l'utilisateur décoche ce qu'il n'a plus, puis valide via /import/apply.
    const candidates = matched
      .filter((it) => !ownedIds.has(it.id))
      .map((it) => ({ id: it.id, name: it.name, category: it.category }))
      .sort((a, b) => (a.category || '').localeCompare(b.category || '') || (a.name || '').localeCompare(b.name || ''));
    const byCategory = {};
    for (const c of candidates) byCategory[c.category] = (byCategory[c.category] || 0) + 1;
    return json(res, {
      profileName: rec.DisplayName || null,
      mastered: names.size, matched: matched.length,
      alreadyOwned: matched.length - candidates.length,
      unmatched: names.size - matched.length,
      candidates, byCategory,
      // Pas de `modCandidates` : le profil public n'expose aucun mod (vérifié, cf.
      // profileOwnedUniqueNames) — la possession de mods se saisit à la main dans l'onglet Mods.
    });
  }

  // POST /api/import/apply — coche la possession des items SÉLECTIONNÉS dans la revue d'import
  // (l'utilisateur a décoché ceux qu'il ne possède plus). Additif : ne décoche jamais.
  if (seg[0] === 'import' && seg[1] === 'apply' && method === 'POST') {
    const b = await readBody(req);
    const wanted = Array.isArray(b.itemIds) ? b.itemIds : [];
    if (!wanted.length) return json(res, { error: 'Select at least one item to add.' }, 400);
    // Pas de branche « mods » : le profil public n'en expose aucun (cf. profileOwnedUniqueNames),
    // le groupe « Equipped mods » de la revue était donc toujours vide → retiré (2026-07-16).
    const applied = applyOwnedItemIds(ctx, user.id, wanted);
    return json(res, { applied });
  }

  // POST /api/import/inventory — scanne un dump d'inventaire authentifié COMPLET (fichier généré
  // par un outil tiers connecté au compte, ex. WarframeAPIHelper — schéma LoadOutInventory PLAT au
  // top-level, PAS l'enveloppe { Results:[…] } du profil public ci-dessus). Bien plus riche : mods
  // ET arcanes AVEC leur rang réel (RawUpgrades/Upgrades), et surtout les RIVENS en clair — le
  // profil public n'en expose JAMAIS aucun (cf. profileOwnedUniqueNames). Lecture seule : rien
  // n'est écrit avant /import/inventory/apply. Body : { inventory: <objet ou JSON collé> }.
  if (seg[0] === 'import' && seg[1] === 'inventory' && !seg[2] && method === 'POST') {
    const b = await readBody(req, 16 * 1024 * 1024); // dump complet : quelques Mo selon l'ancienneté du compte
    let inv = b.inventory;
    if (typeof inv === 'string') {
      try { inv = JSON.parse(inv); } catch { return json(res, { error: 'The inventory file is not valid JSON.' }, 400); }
    }
    if (!inv || typeof inv !== 'object') return json(res, { error: 'No inventory data received.' }, 400);

    // ---- Items (possession) : XPInfo (maîtrisé un jour) UNION l'équipement ACTUEL du dump —
    // bien plus large que le profil public (Sentinelles, Archwing, Necramech, Amps, Kubrow/Kavat…).
    const names = inventoryOwnedUniqueNames(inv);
    // Tektolyst Artifact (arme de Focus School) : le dump la porte sous son VRAI unique_name DE
    // (`.../Antiques/<École><Arme>Antique`), JAMAIS le synthétique du catalogue
    // (`/Lotus/Synthetic/Tektolyst/<Slug>`) — un match direct contre `names` ne matche donc
    // JAMAIS ces 5 armes (bug réel, signalé 2026-09-06 « les armes de Focus School restent non
    // possédées malgré un réimport »). Le même repli (`tektolystUniqueNameFromAntiqueType`) était
    // déjà appliqué pour leurs CONFIGS (`resolveImportCatalogItem`) mais jamais étendu à la
    // POSSESSION elle-même. Beast Claws EXCLU ici à dessein : sa possession est IMPLICITE (via le
    // compagnon, `effectiveOwned`) — jamais besoin d'une ligne `user_item.owned` explicite pour
    // elle, contrairement au Tektolyst qui reste une arme À POSSÉDER comme une autre.
    const resolvedNames = new Set(names);
    for (const raw of names) {
      const tek = tektolystUniqueNameFromAntiqueType(raw);
      if (tek) resolvedNames.add(tek);
    }
    const items = db.prepare('SELECT id, unique_name, category, name FROM item').all();
    const ownedItemIds = new Set(db.prepare('SELECT item_id FROM user_item WHERE user_id=? AND owned=1').all(user.id).map((r) => r.item_id));
    const matchedItems = items.filter((it) => resolvedNames.has(it.unique_name));
    const itemCandidates = matchedItems
      .filter((it) => !ownedItemIds.has(it.id))
      .map((it) => ({ id: it.id, name: it.name, category: it.category }))
      .sort((a, b) => (a.category || '').localeCompare(b.category || '') || (a.name || '').localeCompare(b.name || ''));
    const byCategory = {};
    for (const c of itemCandidates) byCategory[c.category] = (byCategory[c.category] || 0) + 1;

    // ---- Mods & arcanes : RawUpgrades (copies non rank) + Upgrades (rang fusionné réel) donnent
    // une possession/rang bien plus précis que ce qu'on saisit à la main. Additif : un candidat
    // n'apparaît que s'il ferait réellement progresser l'état actuel (jamais de downgrade proposé).
    const levels = collectUpgradeLevels(inv);
    const modRows = db.prepare('SELECT id, unique_name, name, fusion_limit FROM mod').all();
    const userMods = new Map(db.prepare('SELECT mod_id, owned, maxed FROM user_mod WHERE user_id=?').all(user.id).map((r) => [r.mod_id, r]));
    const modCandidates = [];
    for (const m of modRows) {
      const st = levels.get(m.unique_name);
      if (!st) continue;
      const fileMaxed = st.maxLvl != null && Number.isInteger(m.fusion_limit) && st.maxLvl >= m.fusion_limit;
      const cur = userMods.get(m.id);
      if (cur && cur.owned && (cur.maxed || !fileMaxed)) continue;
      modCandidates.push({ id: m.id, name: m.name, maxed: fileMaxed });
    }
    modCandidates.sort((a, b) => a.name.localeCompare(b.name));

    const arcRows = db.prepare('SELECT id, unique_name, name, max_rank FROM arcane').all();
    const userArcanes = new Map(db.prepare('SELECT arcane_id, rank FROM user_arcane WHERE user_id=?').all(user.id).map((r) => [r.arcane_id, r.rank]));
    const arcaneCandidates = [];
    for (const a of arcRows) {
      const st = levels.get(a.unique_name);
      if (!st) continue;
      const max = Number.isInteger(a.max_rank) ? a.max_rank : 0;
      const fileRank = Math.max(0, Math.min(max, st.maxLvl ?? 0));
      const curRank = userArcanes.has(a.id) ? userArcanes.get(a.id) : null;
      if (curRank != null && curRank >= fileRank) continue;
      arcaneCandidates.push({ id: a.id, name: a.name, rank: fileRank, maxRank: max });
    }
    arcaneCandidates.sort((a, b) => a.name.localeCompare(b.name));

    // ---- Rivens : décodage EXACT du fingerprint brut (buffs/curses = entiers obfusqués, cf.
    // decodeRivenFingerprint) — remplace la saisie manuelle/OCR par les vraies stats du jeu.
    // `compat` (chemin interne de l'arme) est appariée par unique_name EXACT au catalogue ; sans
    // match ou sans disposition connue (arme pas encore enrichie), le riven reste "unresolved"
    // plutôt que d'être importé avec des chiffres faux.
    const already = new Set(db.prepare('SELECT import_uid FROM user_riven WHERE user_id=? AND import_uid IS NOT NULL').all(user.id).map((r) => r.import_uid));
    const fingerprints = collectRivenFingerprints(inv);
    let alreadyImported = 0, unresolved = 0;
    const rivenCandidates = [];
    for (const fp of fingerprints) {
      if (fp.itemId && already.has(fp.itemId)) { alreadyImported++; continue; }
      const target = resolveRivenTarget(ctx, fp.compat);
      const decoded = target ? decodeRivenFingerprint(fp, target.disposition) : null;
      if (target && decoded) {
        const graded = gradeRiven({
          rivenType: fp.rivenType, disposition: target.disposition, lvl: decoded.rank,
          stats: decoded.stats.map((s) => ({ tag: s.tag, displayValue: s.value, isCurse: s.curse })),
        });
        rivenCandidates.push({
          itemId: fp.itemId, rivenType: fp.rivenType, typeLabel: RIVEN_TYPE_LABELS[fp.rivenType] || fp.rivenType,
          weaponName: target.name, imageName: target.imageName, disposition: target.disposition,
          polarity: decoded.polarity, masteryReq: decoded.mastery_req, rerolls: decoded.rerolls, rank: decoded.rank,
          stats: decoded.stats, grade: graded.grade, rollPct: graded.rollPct, unresolvedTarget: false,
          // Fingerprint brut réémis TEL QUEL : /import/inventory/apply re-décode côté serveur
          // (jamais les stats précalculées ci-dessus) — un client modifié ne peut pas injecter
          // de fausses valeurs, seulement les données brutes déjà présentes dans le fichier joueur.
          fp: { rivenType: fp.rivenType, compat: fp.compat, lvl: fp.lvl, lvlReq: fp.lvlReq, rerolls: fp.rerolls, pol: fp.pol, buffs: fp.buffs, curses: fp.curses },
        });
        continue;
      }
      // Cible non résolue (arme/pièce absente du catalogue OU sans disposition connue — JAMAIS une
      // question de possession, cf. resolveRivenTarget) : importé QUAND MÊME plutôt que perdu en
      // silence (2026-09-06, demandé « je veux avoir tous mes rivens sans considération des items
      // que je possède ») — cf. decodeRivenFingerprintShell, `stats` reste vide (jamais de chiffre
      // inventé), l'utilisateur pourra les saisir à la main une fois la riven identifiée.
      const shell = decodeRivenFingerprintShell(fp);
      unresolved++;
      if (!shell) continue; // rivenType inconnu du tout (fingerprint corrompu) : rien à sauver
      rivenCandidates.push({
        itemId: fp.itemId, rivenType: fp.rivenType, typeLabel: RIVEN_TYPE_LABELS[fp.rivenType] || fp.rivenType,
        weaponName: humanizeName(fp.compat) || 'Unknown weapon', imageName: null, disposition: null,
        polarity: shell.polarity, masteryReq: shell.mastery_req, rerolls: shell.rerolls, rank: shell.rank,
        stats: [], grade: null, rollPct: null, unresolvedTarget: true,
        fp: { rivenType: fp.rivenType, compat: fp.compat, lvl: fp.lvl, lvlReq: fp.lvlReq, rerolls: fp.rerolls, pol: fp.pol, buffs: fp.buffs, curses: fp.curses },
      });
    }
    rivenCandidates.sort((a, b) => a.weaponName.localeCompare(b.weaponName));

    // ---- Cosmétiques : `WeaponSkins` (nom trompeur, porte aussi syandanas/sigils/armures/
    // ephemera/… — vérifié) = liste PLATE de tout cosmétique possédé, matchée par unique_name.
    const cosmeticNames = collectOwnedCosmeticNames(inv);
    const cosmeticRows = db.prepare('SELECT id, unique_name, name, kind FROM cosmetic').all();
    const ownedCosmeticIds = new Set(db.prepare('SELECT cosmetic_id FROM user_cosmetic WHERE user_id=?').all(user.id).map((r) => r.cosmetic_id));
    const cosmeticCandidates = cosmeticRows
      .filter((c) => cosmeticNames.has(c.unique_name) && !ownedCosmeticIds.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, kind: c.kind }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // ---- Assemblages modulaires (Kitgun/Zaw/Amp/MOA/Hound) : `ModularParts` + catalogue
    // `modular_part` déjà classé à l'enrich → aucune supposition de notre part sur le kind.
    const modularPartIndex = new Map(
      db.prepare('SELECT unique_name, kind, part_slot FROM modular_part').all().map((r) => [r.unique_name, { kind: r.kind, part_slot: r.part_slot }]),
    );
    const alreadyModularUids = new Set(db.prepare('SELECT import_uid FROM user_modular WHERE user_id=? AND import_uid IS NOT NULL').all(user.id).map((r) => r.import_uid));
    let modularAlreadyImported = 0;
    const modularCandidates = [];
    for (const a of collectModularAssemblies(inv, modularPartIndex)) {
      if (a.oid && alreadyModularUids.has(a.oid)) { modularAlreadyImported++; continue; }
      const label = MODULAR_KINDS[a.kind]?.label || a.kind;
      modularCandidates.push({ oid: a.oid, kind: a.kind, kindLabel: label, name: a.name || label, parts: a.parts });
    }
    modularCandidates.sort((a, b) => a.kindLabel.localeCompare(b.kindLabel) || a.name.localeCompare(b.name));

    // Configs de ces assemblages (mods/arcanes/rangs) — l'assemblage doit déjà exister en base
    // (import antérieur OU créé À LA MAIN dans l'Arsenal, cf. `resolveModularConfigs`) pour qu'une
    // config lui soit rattachable AU SCAN. Un assemblage tout juste candidat DE CE MÊME scan (jamais
    // vu avant, pas encore appliqué) n'a encore aucune ligne DB à ce stade → 0 config candidate à ce
    // 1er scan ; il faut RE-SCANNER après avoir appliqué l'assemblage (b.modular) pour que sa
    // config apparaisse (`resolveModularConfigs` n'est appelée qu'ICI, au scan — jamais à l'apply,
    // qui se contente de revalider le candidat déjà résolu et échoué par le client).
    const modularConfigCandidates = resolveModularConfigs(ctx, user.id, inv, modularPartIndex);

    // ---- Glyphs : `FlavourItems` mélange glyphs/titres/couleurs de personnalisation (pas de
    // sous-tableau dédié) — matchée par unique_name EXACT contre `glyph` (même id que WFCD, cf.
    // collectOwnedFlavourNames).
    const flavourNames = collectOwnedFlavourNames(inv);
    const glyphRows = db.prepare('SELECT id, unique_name, name, category FROM glyph').all();
    const ownedGlyphIds = new Set(db.prepare('SELECT glyph_id FROM user_glyph WHERE user_id=?').all(user.id).map((r) => r.glyph_id));
    const glyphCandidates = glyphRows
      .filter((g) => flavourNames.has(g.unique_name) && !ownedGlyphIds.has(g.id))
      .map((g) => ({ id: g.id, name: g.name, category: g.category }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // ---- Honoria : mêmes `FlavourItems`, matchée contre `honorific` — dont le unique_name n'est
    // RÉEL (résolu à l'enrich contre ExportFlavour.json+dict.en.json, cf. src/de-flavour-resolve.mjs)
    // que pour une partie du catalogue (aucune page individuelle par titre sur le wiki, cf. bullet
    // dédié) ; les entrées restées sur leur id `/Lotus/Synthetic/…` ne matcheront jamais rien ici —
    // repli honnête, pas une erreur.
    const honorificRows = db.prepare('SELECT id, unique_name, name, category FROM honorific').all();
    const ownedHonorificIds = new Set(db.prepare('SELECT honorific_id FROM user_honorific WHERE user_id=?').all(user.id).map((r) => r.honorific_id));
    const honorificCandidates = honorificRows
      .filter((h) => flavourNames.has(h.unique_name) && !ownedHonorificIds.has(h.id))
      .map((h) => ({ id: h.id, name: h.name, category: h.category }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // ---- Bonus Valence (Kuva/Tenet/Coda) : signal STRUCTUREL (UpgradeType dédié sur l'arme elle-
    // même), jamais écrasé si déjà saisi à la main. Best-effort : % décodé non vérifié contre une
    // vraie capture (cf. decodeKuvaBonusPct) — l'élément, lui, est certain (lu du Tag).
    const byKuvaItem = new Map();
    for (const f of collectKuvaBonusFingerprints(inv)) {
      const it = db.prepare('SELECT id, name FROM item WHERE unique_name=?').get(f.uniqueName);
      if (!it || !isKuvaTenetCoda(it.name)) continue;
      const cur = db.prepare('SELECT kuva_bonus_element FROM user_item WHERE user_id=? AND item_id=?').get(user.id, it.id);
      if (cur && cur.kuva_bonus_element) continue;
      const existing = byKuvaItem.get(it.id);
      if (!existing || f.pct > existing.pct) byKuvaItem.set(it.id, { itemId: it.id, name: it.name, element: f.element, pct: f.pct });
    }
    const kuvaCandidates = [...byKuvaItem.values()].sort((a, b) => a.name.localeCompare(b.name));

    // ---- Incarnon : `EvolutionProgress` = adaptateur POSÉ (installé ⇒ possédé) ; un consommable
    // `<Nom>IncarnonUnlocker` encore dans `MiscItems` = adaptateur FARMÉ MAIS PAS POSÉ (possédé
    // seul). Résolution par unique_name (installé) / nom exact (possédé, structurel — cf.
    // collectOwnedIncarnonUnlockerNames), jamais une table à la main.
    //
    // BUG RÉEL corrigé (2026-09-04, signalé « incarnon mis sur la Soma normale au lieu de la Soma
    // Prime ») : `EvolutionProgress[].ItemType` n'est PAS toujours le unique_name de LA variante
    // réellement équipée — DE partage la progression d'évolution Incarnon entre variantes d'une
    // même arme (vanilla/Prime/Vandal/…) sous l'ItemType de la variante VANILLA, même quand le
    // joueur ne CONSTRUIT (mods équipés) que la Prime (vérifié sur un vrai dump : `TennoAR`=Soma
    // alors que Soma Prime seule porte un vrai mod loadout, Soma restant une coque nue jamais
    // équipée). Un match par unique_name seul crédite donc systématiquement la mauvaise variante
    // dès que le joueur possède les deux mais n'utilise que le Prime/Vandal/etc. Fix en 2 temps :
    // (1) regrouper les items Incarnon par FAMILLE (`baseWeaponKey`, même normalisation Prime/
    // Vandal/Wraith/… que riven-meta.mjs) et ne considérer que les membres RÉELLEMENT POSSÉDÉS ;
    // (2) si plusieurs variantes de la famille sont possédées (cas Soma/Soma Prime ci-dessus),
    // départager par CONSTRUCTION réelle (`collectBuiltWeaponUniqueNames` — mods effectivement
    // équipés) : ne créditer que la/les variante(s) construite(s), repli sur "toutes possédées" si
    // aucune ne l'est (jamais perdre un candidat par excès de prudence).
    const userIncarnon = new Map(db.prepare('SELECT item_id, incarnon, incarnon_owned FROM user_item WHERE user_id=?').all(user.id).map((r) => [r.item_id, r]));
    const installedIncNames = collectInstalledIncarnonNames(inv);
    // `Rank` (2026-09-08, demandé « récupérer les traits de la forme incarnon automatiquement
    // s'ils sont débloqués ») — porté par CE MÊME `unique_name` que le match d'installation, donc
    // hérité tel quel par la/les variante(s) créditée(s) plus bas (une seule entrée EvolutionProgress
    // par famille, cf. collectIncarnonRanks). `resolveRealConfigs` s'en sert pour auto-remplir le
    // SEUL palier EVO1 non ambigu (cf. commentaire dédié sur son 4ᵉ paramètre).
    const incarnonRanks = collectIncarnonRanks(inv);
    const builtWeaponNames = collectBuiltWeaponUniqueNames(inv);
    const incItemRows = db.prepare('SELECT id, unique_name, name FROM item WHERE is_incarnon=1').all();
    const incFamilies = new Map(); // baseWeaponKey → item[]
    for (const it of incItemRows) {
      const key = baseWeaponKey(it.name);
      if (!incFamilies.has(key)) incFamilies.set(key, []);
      incFamilies.get(key).push(it);
    }
    // Map(item_id → Rank|null) au lieu d'un Set (2026-09-08) : `.has()` reste utilisable partout où
    // seule la présence comptait avant, `.get()` expose maintenant aussi le Rank pour EVO1.
    const resolvedInstalledIds = new Map();
    for (const it of incItemRows) {
      if (!installedIncNames.has(it.unique_name)) continue;
      const rank = incarnonRanks.has(it.unique_name) ? incarnonRanks.get(it.unique_name) : null;
      const family = incFamilies.get(baseWeaponKey(it.name)) || [it];
      const owned = family.filter((f) => names.has(f.unique_name));
      const built = owned.filter((f) => builtWeaponNames.has(f.unique_name));
      const credit = built.length ? built : (owned.length ? owned : [it]);
      for (const f of credit) resolvedInstalledIds.set(f.id, rank);
    }
    const incarnonInstalledCandidates = incItemRows
      .filter((it) => resolvedInstalledIds.has(it.id) && !(userIncarnon.get(it.id) || {}).incarnon)
      .map((it) => ({ id: it.id, name: it.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const installedIds = new Set(incarnonInstalledCandidates.map((c) => c.id));

    const nameCounts = new Map(); const nameToId = new Map();
    for (const it of incItemRows) { nameCounts.set(it.name, (nameCounts.get(it.name) || 0) + 1); nameToId.set(it.name, it.id); }
    const incarnonOwnedCandidates = [];
    for (const base of new Set(collectOwnedIncarnonUnlockerNames(inv))) {
      if (nameCounts.get(base) !== 1) continue; // nom ambigu/introuvable au catalogue Incarnon → repli honnête
      const id = nameToId.get(base);
      if (installedIds.has(id)) continue; // déjà dans le groupe "installé" (implique possédé)
      const cur = userIncarnon.get(id);
      if (cur && cur.incarnon_owned) continue;
      incarnonOwnedCandidates.push({ id, name: base });
    }
    incarnonOwnedCandidates.sort((a, b) => a.name.localeCompare(b.name));

    // ---- Helminth : `InfestedFoundry.ConsumedSuits` = frames RÉELLEMENT nourries (unique_name
    // exact, structurel). `chosen_ability` jamais touché (reste au défaut catalogue).
    const helminthConsumed = collectHelminthConsumedNames(inv);
    const helminthRows = db.prepare('SELECT id, unique_name, name FROM item WHERE is_subsumable=1').all();
    const ownedHelminthIds = new Set(db.prepare('SELECT item_id FROM user_helminth WHERE user_id=? AND owned=1').all(user.id).map((r) => r.item_id));
    const helminthCandidates = helminthRows
      .filter((it) => helminthConsumed.has(it.unique_name) && !ownedHelminthIds.has(it.id))
      .map((it) => ({ id: it.id, name: it.name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Polarités corrigées EN SILENCE + configs RE-SIGNALÉES si leur contenu a changé en jeu — seul
    // endroit d'écriture de tout ce handler de scan par ailleurs read-only, cf. commentaire de
    // reconcileImportedConfigs ci-dessus pour le pourquoi des 2 mécanismes. Étendu aux configs
    // MODULAIRES (2026-09-07, cf. reconcileImportedModularConfigs) — même mécanisme, jamais couvert
    // avant pour Kitgun/Zaw/Amp/Hound/MOA.
    let reconcileResult = { configsFixed: 0, slotsFixed: 0, configsReflagged: 0, loadoutSlotsFixed: 0 };
    db.exec('BEGIN');
    try {
      const r1 = reconcileImportedConfigs(ctx, user.id, inv);
      const r2 = reconcileImportedModularConfigs(ctx, user.id, inv, modularPartIndex);
      // Comble les slots Kitgun/Zaw/Amp/Hound-MOA d'un loadout nommé déjà importé mais dont
      // l'assemblage n'existait pas encore au scan précédent (2026-09-08, cf. bullet dédié).
      const loadoutSlotsFixed = reconcileImportedWarframeLoadouts(ctx, user.id, inv);
      reconcileResult = {
        configsFixed: r1.configsFixed + r2.configsFixed,
        slotsFixed: r1.slotsFixed + r2.slotsFixed,
        configsReflagged: r1.configsReflagged + r2.configsReflagged,
        loadoutSlotsFixed,
      };
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }

    return json(res, {
      items: {
        mastered: names.size, matched: matchedItems.length,
        alreadyOwned: matchedItems.length - itemCandidates.length,
        unmatched: names.size - matchedItems.length,
        candidates: itemCandidates, byCategory,
      },
      mods: { candidates: modCandidates },
      arcanes: { candidates: arcaneCandidates },
      rivens: { total: fingerprints.length, alreadyImported, unresolved, candidates: rivenCandidates },
      cosmetics: { candidates: cosmeticCandidates },
      glyphs: { candidates: glyphCandidates },
      honorifics: { candidates: honorificCandidates },
      modular: { alreadyImported: modularAlreadyImported, candidates: modularCandidates },
      modularConfigs: { candidates: modularConfigCandidates },
      kuvaBonus: { candidates: kuvaCandidates },
      incarnonInstalled: { candidates: incarnonInstalledCandidates },
      incarnonOwned: { candidates: incarnonOwnedCandidates },
      helminth: { candidates: helminthCandidates },
      configs: { candidates: resolveRealConfigs(ctx, user.id, inv, resolvedInstalledIds) },
      warframeLoadouts: { candidates: resolveNamedWarframeLoadouts(ctx, user.id, inv) },
      vehicleLoadouts: { candidates: resolveNamedVehicleLoadouts(ctx, user.id, inv) },
      railjack: resolveRailjackImport(ctx, user.id, inv),
      polarityFixesApplied: reconcileResult,
    });
  }

  // POST /api/import/inventory/apply — applique la sélection retenue sur la revue ci-dessus.
  // TOUJOURS additif : mods/arcanes ne font que monter (jamais de downgrade même si le client
  // renvoie un état plus bas que l'actuel) ; les rivens sont RE-DÉCODÉS serveur depuis le
  // fingerprint brut (jamais les stats précalculées du scan) et dédupliqués par ItemId DE
  // (import_uid) pour qu'un même fichier réimporté plus tard n'en recrée aucun. La possession
  // d'items réutilise EXACTEMENT applyOwnedItemIds (même route que /import/apply).
  if (seg[0] === 'import' && seg[1] === 'inventory' && seg[2] === 'apply' && method === 'POST') {
    const b = await readBody(req, 16 * 1024 * 1024);
    const appliedItems = applyOwnedItemIds(ctx, user.id, b.itemIds);

    let appliedMods = 0, appliedArcanes = 0, appliedRivens = 0, skippedRivens = 0;
    let appliedCosmetics = 0, appliedGlyphs = 0, appliedHonorifics = 0, appliedModular = 0, appliedKuvaBonus = 0;
    let appliedIncarnon = 0, appliedHelminth = 0, appliedConfigs = 0, appliedLoadouts = 0, appliedModularConfigs = 0;
    let appliedRailjack = false;
    // Version de jeu posée sur toute config auto-importée — même valeur que ce qu'envoie le front à
    // la création MANUELLE d'une config (`state.lines.find(l=>l.latest).value`, public/app.js). Sans
    // ça `build_version` restait NULL pour tout import (oubli, jamais posé par l'apply avant ce
    // fix, 2026-09-05, signalé « le chip needs update s'affiche sur les configs fraîchement
    // importées ») → `isUpToDate(null,…)` renvoie toujours `false`, donc CHAQUE config auto-importée
    // affichait « needs update » dès sa création, quel que soit son contenu réel — un faux signal
    // qui se confondait avec le chip de provenance « Auto imported » (lui, correct, jamais touché).
    const importBuildVersion = ctx.getVersions().lines[0]?.value || null;
    db.exec('BEGIN');
    try {
      for (const m of Array.isArray(b.mods) ? b.mods : []) {
        const id = Number(m && m.id);
        if (!Number.isInteger(id) || !db.prepare('SELECT 1 FROM mod WHERE id=?').get(id)) continue;
        const cur = db.prepare('SELECT owned, maxed FROM user_mod WHERE user_id=? AND mod_id=?').get(user.id, id);
        const nextMaxed = (cur && cur.maxed) || m.maxed ? 1 : 0;
        if (cur && cur.owned && cur.maxed === nextMaxed) continue;
        db.prepare(`INSERT INTO user_mod(user_id,mod_id,owned,maxed) VALUES(?,?,1,?)
          ON CONFLICT(user_id,mod_id) DO UPDATE SET owned=1, maxed=excluded.maxed`).run(user.id, id, nextMaxed);
        appliedMods++;
      }

      for (const a of Array.isArray(b.arcanes) ? b.arcanes : []) {
        const id = Number(a && a.id);
        const arcRow = Number.isInteger(id) ? db.prepare('SELECT max_rank FROM arcane WHERE id=?').get(id) : null;
        if (!arcRow) continue;
        const max = Number.isInteger(arcRow.max_rank) ? arcRow.max_rank : 0;
        const rank = Math.max(0, Math.min(max, Number.isInteger(a.rank) ? a.rank : 0));
        const cur = db.prepare('SELECT rank FROM user_arcane WHERE user_id=? AND arcane_id=?').get(user.id, id);
        if (cur && cur.rank >= rank) continue;
        db.prepare(`INSERT INTO user_arcane(user_id,arcane_id,rank) VALUES(?,?,?)
          ON CONFLICT(user_id,arcane_id) DO UPDATE SET rank=excluded.rank`).run(user.id, id, rank);
        appliedArcanes++;
      }

      for (const r of Array.isArray(b.rivens) ? b.rivens : []) {
        const fp = r && r.fp;
        if (!fp || !Array.isArray(fp.buffs) || !fp.buffs.length) { skippedRivens++; continue; }
        const importUid = r.itemId ? String(r.itemId) : null;
        if (importUid && db.prepare('SELECT 1 FROM user_riven WHERE user_id=? AND import_uid=?').get(user.id, importUid)) { skippedRivens++; continue; }
        const rawFp = { rivenType: fp.rivenType, lvl: fp.lvl, buffs: fp.buffs, curses: fp.curses || [], lvlReq: fp.lvlReq, rerolls: fp.rerolls, pol: fp.pol };
        const target = resolveRivenTarget(ctx, fp.compat);
        const decoded = target ? decodeRivenFingerprint(rawFp, target.disposition) : null;
        // Cible non résolue (ou fingerprint indécodable malgré une disposition connue) : importé
        // QUAND MÊME (2026-09-06, demandé « je veux avoir tous mes rivens sans considération des
        // items que je possède ») via decodeRivenFingerprintShell (stats vides, jamais un chiffre
        // inventé — cf. commentaire sur cette fonction, src/inventory-import.mjs). `weapon_name`
        // dérivé du chemin `compat` LUI-MÊME côté serveur (jamais fourni par le client) : même
        // discipline de sécurité que le reste de cette route (tout est re-décodé depuis le
        // fingerprint brut, jamais depuis une valeur précalculée envoyée par le navigateur).
        const shell = (!target || !decoded) ? decodeRivenFingerprintShell(rawFp) : null;
        if (!target || !decoded) { if (!shell) { skippedRivens++; continue; } }
        const finalDecoded = decoded || shell;
        const weaponName = decoded ? null : (humanizeName(fp.compat) || 'Unknown weapon');
        db.prepare(`INSERT INTO user_riven(user_id,item_id,modular_part_id,riven_family,riven_type,weapon_name,stats,polarity,mastery_req,rerolls,rank,created_at,import_uid)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          user.id, target ? target.itemId : null, target ? target.modularPartId : null, target ? target.familyKey : null, fp.rivenType, weaponName,
          JSON.stringify(finalDecoded.stats), finalDecoded.polarity, finalDecoded.mastery_req, finalDecoded.rerolls, finalDecoded.rank,
          new Date().toISOString(), importUid,
        );
        appliedRivens++;
      }

      // is_new (badge "new", 2026-09-11) posé directement dans l'INSERT : ces 3 tables suivent le
      // patron "présence de ligne = possédé" — INSERT OR IGNORE ne touche rien sur une ligne déjà
      // existante (repli silencieux), donc is_new n'est jamais reposé sur un objet déjà possédé.
      for (const id of Array.isArray(b.cosmetics) ? b.cosmetics : []) {
        const cid = Number(id);
        if (!Number.isInteger(cid) || !db.prepare('SELECT 1 FROM cosmetic WHERE id=?').get(cid)) continue;
        db.prepare('INSERT OR IGNORE INTO user_cosmetic(user_id,cosmetic_id,is_new) VALUES(?,?,1)').run(user.id, cid);
        appliedCosmetics++;
      }

      for (const id of Array.isArray(b.glyphs) ? b.glyphs : []) {
        const gid = Number(id);
        if (!Number.isInteger(gid) || !db.prepare('SELECT 1 FROM glyph WHERE id=?').get(gid)) continue;
        db.prepare('INSERT OR IGNORE INTO user_glyph(user_id,glyph_id,is_new) VALUES(?,?,1)').run(user.id, gid);
        appliedGlyphs++;
      }

      for (const id of Array.isArray(b.honorifics) ? b.honorifics : []) {
        const hid = Number(id);
        if (!Number.isInteger(hid) || !db.prepare('SELECT 1 FROM honorific WHERE id=?').get(hid)) continue;
        db.prepare('INSERT OR IGNORE INTO user_honorific(user_id,honorific_id,is_new) VALUES(?,?,1)').run(user.id, hid);
        appliedHonorifics++;
      }

      for (const a of Array.isArray(b.modular) ? b.modular : []) {
        if (!a || !isModularKind(a.kind)) continue;
        const partsJson = cleanModularParts(a.kind, a.parts);
        if (!partsJson) continue;
        const importUid = a.oid ? String(a.oid) : null;
        if (importUid && db.prepare('SELECT 1 FROM user_modular WHERE user_id=? AND import_uid=?').get(user.id, importUid)) continue;
        const name = String(a.name || MODULAR_KINDS[a.kind]?.label || a.kind).trim().slice(0, 80) || MODULAR_KINDS[a.kind].label;
        const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_modular WHERE user_id=?').get(user.id).p;
        db.prepare('INSERT INTO user_modular(user_id,kind,name,parts,notes,position,created_at,import_uid,is_auto_import) VALUES(?,?,?,?,?,?,?,?,1)')
          .run(user.id, a.kind, name, partsJson, '', pos, new Date().toISOString(), importUid);
        appliedModular++;
      }

      for (const k of Array.isArray(b.kuvaBonus) ? b.kuvaBonus : []) {
        const itemId = Number(k && k.itemId);
        const it = Number.isInteger(itemId) ? db.prepare('SELECT name FROM item WHERE id=?').get(itemId) : null;
        if (!it || !isKuvaTenetCoda(it.name)) continue;
        const owned = db.prepare('SELECT owned, kuva_bonus_element FROM user_item WHERE user_id=? AND item_id=?').get(user.id, itemId);
        // Ne jamais écraser un bonus déjà saisi (manuellement ou par un import précédent).
        if (!owned || !owned.owned || owned.kuva_bonus_element) continue;
        const bonus = cleanKuvaBonus(it.name, { element: k.element, pct: k.pct });
        if (!bonus) continue;
        db.prepare('UPDATE user_item SET kuva_bonus_element=?, kuva_bonus_pct=? WHERE user_id=? AND item_id=?')
          .run(bonus.element, bonus.pct, user.id, itemId);
        appliedKuvaBonus++;
      }

      // Incarnon : installé implique possédé (même invariant que le toggle manuel, cf. src/db.mjs).
      const upsertIncarnon = db.prepare(`INSERT INTO user_item(user_id,item_id,incarnon,incarnon_owned,notes) VALUES(?,?,?,1,'')
        ON CONFLICT(user_id,item_id) DO UPDATE SET incarnon=excluded.incarnon, incarnon_owned=1`);
      const upsertIncarnonOwned = db.prepare(`INSERT INTO user_item(user_id,item_id,incarnon_owned,notes) VALUES(?,?,1,'')
        ON CONFLICT(user_id,item_id) DO UPDATE SET incarnon_owned=1`);
      for (const id of Array.isArray(b.incarnonInstalled) ? b.incarnonInstalled : []) {
        const iid = Number(id);
        if (!Number.isInteger(iid) || !db.prepare('SELECT 1 FROM item WHERE id=? AND is_incarnon=1').get(iid)) continue;
        upsertIncarnon.run(user.id, iid, 1);
        appliedIncarnon++;
      }
      for (const id of Array.isArray(b.incarnonOwned) ? b.incarnonOwned : []) {
        const iid = Number(id);
        if (!Number.isInteger(iid) || !db.prepare('SELECT 1 FROM item WHERE id=? AND is_incarnon=1').get(iid)) continue;
        upsertIncarnonOwned.run(user.id, iid);
        appliedIncarnon++;
      }

      const upsertHelminth = db.prepare(`INSERT INTO user_helminth(user_id,item_id,owned) VALUES(?,?,1)
        ON CONFLICT(user_id,item_id) DO UPDATE SET owned=1`);
      for (const id of Array.isArray(b.helminth) ? b.helminth : []) {
        const hid = Number(id);
        if (!Number.isInteger(hid) || !db.prepare('SELECT 1 FROM item WHERE id=? AND is_subsumable=1').get(hid)) continue;
        upsertHelminth.run(user.id, hid);
        appliedHelminth++;
      }

      // Configs réelles : le CLIENT échoue le candidat COMPLET reçu du scan (esprit mods/arcanes
      // ci-dessus — {id,rank,polarity} déjà résolus PAR LE SERVEUR au scan, pas une donnée brute
      // adverse comme un fingerprint riven) ; `cleanModLoadout`/`cleanArcaneLoadout` restent le
      // VRAI garde-fou (existence des ids, compat de slot, clamp de rang) — défense en profondeur,
      // pas une confiance aveugle dans le candidat renvoyé. `status` par défaut à 'in_progress'
      // comme toute config neuve, jamais dérivé de l'import.
      // REMPLACEMENT en place PAR POSITION (2026-09-08, signalé « le config 1 remplace l'ancienne
      // 1/A, peu importe le nom ») : `resolveRealConfigs` a déjà décidé `c.updateId` — une config
      // EXISTANTE à la MÊME position (item_id+configIndex) et jamais confirmée (`is_auto_import=1`)
      // se fait REMPLACER plutôt que dupliquée à côté. Une config CONFIRMÉE (l'utilisateur a cliqué
      // le ✓) n'a jamais `updateId` posé — repli sur l'ancien comportement (nouvelle config à côté,
      // décision utilisateur explicite déjà actée), jamais un écrasement silencieux d'un build
      // confirmé. `updateId` REVALIDÉ ici (même position, même item, toujours non confirmée) plutôt
      // que fait confiance au client — défense en profondeur, comme le reste de cet apply.
      for (const c of Array.isArray(b.configs) ? b.configs : []) {
        const itemId = Number(c && c.itemId);
        const it = Number.isInteger(itemId) ? db.prepare('SELECT id,name,category,type,incarnon_perks FROM item WHERE id=?').get(itemId) : null;
        if (!it) continue;
        const importUid = c.importUid ? String(c.importUid).slice(0, 120) : null;
        if (importUid && db.prepare('SELECT 1 FROM config WHERE user_id=? AND import_uid=?').get(user.id, importUid)) continue;
        const configIndex = Number.isInteger(c.configIndex) ? c.configIndex : null;
        const updateTarget = (Number.isInteger(c.updateId) || typeof c.updateId === 'number') && configIndex != null
          ? db.prepare('SELECT id FROM config WHERE id=? AND user_id=? AND item_id=? AND position=? AND is_auto_import=1')
            .get(Number(c.updateId), user.id, it.id, configIndex)
          : null;
        const modLoadout = ctx.cleanModLoadout(c.modIn, it.category, it.type, it.name, user.id, it.id);
        const arcaneLoadout = ctx.cleanArcaneLoadout(c.arcIn, ctx.itemArcaneSlots(it.id));
        if (!modLoadout && !arcaneLoadout) continue; // rien de valable n'a survécu à la validation
        const name = (typeof c.name === 'string' && c.name.trim()) ? c.name.trim().slice(0, 80) : 'Config';
        // Build gaps déjà calculés au scan (état RÉEL de la config résolue) — revalidés ici comme
        // toute donnée échouée par le client (cleanTags = seule liste de clés connues, cf. BUILD_TAGS).
        const tags = ctx.cleanTags(Array.isArray(c.tags) ? c.tags : []);
        // Helminth : {has_helminth,helminth_id,helminth_ability,helminth_slot} déjà résolu au scan
        // par uniqueName EXACT (resolveRealConfigs) — REVALIDÉ ici via resolveHelmAbility, le même
        // résolveur que la lecture normale d'une config (défense en profondeur) : une combinaison
        // qui ne matche plus AUCUNE aptitude connue (catalogue pas ré-enrichi entre le scan et
        // l'apply, donnée altérée…) est simplement ignorée, jamais écrite à moitié.
        let hasHelminth = 0, helminthId = null, helminthAbility = null, helminthSlot = null;
        if (it.category === 'Warframe' && c.helminth && c.helminth.has_helminth) {
          const slot = Number(c.helminth.helminth_slot);
          const ability = typeof c.helminth.helminth_ability === 'string' ? c.helminth.helminth_ability.trim().slice(0, 80) : '';
          const donorId = c.helminth.helminth_id != null ? Number(c.helminth.helminth_id) : null;
          if (Number.isInteger(slot) && slot >= 0 && slot <= 3 && ability && ctx.resolveHelmAbility(1, donorId, ability)) {
            hasHelminth = 1; helminthId = Number.isInteger(donorId) ? donorId : null; helminthAbility = ability; helminthSlot = slot;
          }
        }
        // Archon Shards : {c,t,b?} déjà résolus au scan (couleur DE + bonus best-effort, cf.
        // resolveArchonShardSlot) — `cleanShards` reste le VRAI garde-fou (couleur/bonus connus).
        const archonShards = it.category === 'Warframe' ? ctx.cleanShards(Array.isArray(c.archonShards) ? c.archonShards : []) : null;
        // Traits Incarnon : {EVO1:'Incarnon Form'} déjà résolu au scan quand `Rank>=1` (cf.
        // resolveRealConfigs — SEUL palier jamais ambigu) — `cleanIncarnonPerks` reste le VRAI
        // garde-fou (option valide contre `it.incarnon_perks`, jamais une confiance aveugle).
        const incarnonPerks = ctx.cleanIncarnonPerks(c.incarnonPerks, ctx.safeJsonArr(it.incarnon_perks));
        if (updateTarget) {
          db.prepare(`UPDATE config SET name=?, build_version=?, mod_loadout=?, arcane_loadout=?, is_auto_import=1, import_uid=?, tags=?, has_helminth=?, helminth_id=?, helminth_ability=?, helminth_slot=?, archon_shards=?, incarnon_perks=?
            WHERE id=? AND user_id=?`)
            .run(name, importBuildVersion, modLoadout, arcaneLoadout, importUid, tags, hasHelminth, helminthId, helminthAbility, helminthSlot, archonShards, incarnonPerks, updateTarget.id, user.id);
        } else {
          const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM config WHERE user_id=? AND item_id=?').get(user.id, it.id).p;
          // is_new (badge "new", 2026-09-11) : SEULEMENT sur une config VRAIMENT nouvelle (cette
          // branche else = pas de updateTarget), jamais sur un remplacement en place ci-dessus.
          db.prepare(`INSERT INTO config(user_id,item_id,name,build_version,mod_loadout,arcane_loadout,position,is_auto_import,import_uid,tags,has_helminth,helminth_id,helminth_ability,helminth_slot,archon_shards,incarnon_perks,is_new)
            VALUES(?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,1)`).run(user.id, it.id, name, importBuildVersion, modLoadout, arcaneLoadout, pos, importUid, tags, hasHelminth, helminthId, helminthAbility, helminthSlot, archonShards, incarnonPerks);
        }
        appliedConfigs++;
      }

      // Configs d'objets MODULAIRES : MÊME patron que b.configs ci-dessus (candidat COMPLET échoué
      // par le client depuis `resolveModularConfigs` au scan) mais `kind`/`gripClass` RE-DÉRIVÉS
      // depuis LA DB (jamais depuis le client) — le `modular_id` doit appartenir à CET utilisateur
      // (autorisation, pas seulement validation) et son vrai kind pilote le bon gabarit, quoi que
      // prétende le candidat. Tourne APRÈS `b.modular` (plus haut, même transaction) : un assemblage
      // tout juste créé par CE scan existe déjà en base à ce stade, `modularId` le retrouve comme
      // n'importe quel assemblage plus ancien.
      for (const c of Array.isArray(b.modularConfigs) ? b.modularConfigs : []) {
        const modularId = Number(c && c.modularId);
        const asm = Number.isInteger(modularId) ? db.prepare('SELECT id, kind, parts FROM user_modular WHERE id=? AND user_id=?').get(modularId, user.id) : null;
        if (!asm) continue;
        const importUid = c.importUid ? String(c.importUid).slice(0, 120) : null;
        if (importUid && db.prepare('SELECT 1 FROM user_modular_config WHERE user_id=? AND import_uid=?').get(user.id, importUid)) continue;
        // Même remplacement en place PAR POSITION que `b.configs` ci-dessus (2026-09-08) : revalidé
        // ici (même modular_id, même position, toujours non confirmée) plutôt que fait confiance
        // au client.
        const configIndex = Number.isInteger(c.configIndex) ? c.configIndex : null;
        const updateTarget = (Number.isInteger(c.updateId) || typeof c.updateId === 'number') && configIndex != null
          ? db.prepare('SELECT id FROM user_modular_config WHERE id=? AND user_id=? AND modular_id=? AND position=? AND is_auto_import=1')
            .get(Number(c.updateId), user.id, asm.id, configIndex)
          : null;
        let gripClass = null;
        if (asm.kind === 'kitgun') {
          const grip = (ctx.safeJsonObj(asm.parts) || {}).Grip;
          if (grip) {
            const p = db.prepare("SELECT grip_class FROM modular_part WHERE unique_name=? AND kind='kitgun' AND part_slot='Grip'").get(grip);
            gripClass = p ? p.grip_class : null;
          }
        }
        const modLoadout = ctx.cleanModLoadout(c.modIn, ctx.modularSlotCategory(asm.kind), null, null, user.id, null, null);
        const arcaneLoadout = ctx.cleanArcaneLoadout(c.arcIn, ctx.modularArcaneSlotsFor(asm.kind), (slot) => ctx.modularArcaneCompatTagsForSlot(asm.kind, slot, gripClass));
        if (!modLoadout && !arcaneLoadout) continue; // rien de valable n'a survécu à la validation
        const name = (typeof c.name === 'string' && c.name.trim()) ? c.name.trim().slice(0, 80) : 'Config';
        const tags = ctx.cleanTags(Array.isArray(c.tags) ? c.tags : []);
        if (updateTarget) {
          db.prepare(`UPDATE user_modular_config SET name=?, build_version=?, mod_loadout=?, arcane_loadout=?, tags=?, import_uid=?, is_auto_import=1
            WHERE id=? AND user_id=?`)
            .run(name, importBuildVersion, modLoadout, arcaneLoadout, tags, importUid, updateTarget.id, user.id);
        } else {
          const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_modular_config WHERE user_id=? AND modular_id=?').get(user.id, asm.id).p;
          // is_new (badge "new", 2026-09-11) : même discipline que config ci-dessus, jamais posé
          // sur un remplacement en place (branche updateTarget).
          db.prepare(`INSERT INTO user_modular_config(user_id,modular_id,name,build_version,mod_loadout,arcane_loadout,position,tags,import_uid,is_auto_import,is_new)
            VALUES(?,?,?,?,?,?,?,?,?,1,1)`).run(user.id, asm.id, name, importBuildVersion, modLoadout, arcaneLoadout, pos, tags, importUid);
        }
        appliedModularConfigs++;
      }

      // Loadouts nommés (Warframe + Vehicle) : même patron — le client échoue les `slots` déjà
      // résolus (item_id/config_id=null) reçus du scan, `cleanLoadoutSlots` reste le VRAI
      // garde-fou (existence + POSSESSION de chaque item, cf. server.mjs). TOUJOURS un NOUVEAU
      // loadout (jamais fusionné avec un loadout existant du même nom, même logique que les configs).
      // `config_id` AUTO-SÉLECTIONNÉ par slot (2026-09-06, demandé « appliquer une config
      // automatiquement : celle ayant des mods s'il n'y en a qu'une, celle actuellement équipée si
      // plusieurs ») : le dump ne porte AUCUN signal « config actuellement équipée » (vérifié — un
      // slot de LoadOutPresets ne référence qu'un ItemId, jamais un index de Config ; l'onglet A/B/C
      // affiché en jeu est un état purement CLIENT, jamais synchronisé au serveur) — repli honnête
      // sur la config de plus BASSE position (« Config A », la 1ʳᵉ créée/importée pour cet item)
      // parmi celles ayant réellement des mods/arcanes, ce qui couvre à la fois « une seule » (c'est
      // elle) et « plusieurs » (faute d'un signal plus précis) d'un même geste. Tourne APRÈS la
      // boucle `b.configs` ci-dessus (même transaction) : les configs de CE scan existent déjà en
      // base à ce stade, `pickAutoConfigId` les voit comme n'importe quelle config plus ancienne.
      for (const l of Array.isArray(b.warframeLoadouts) ? b.warframeLoadouts : []) {
        const importUid = l && l.importUid ? String(l.importUid).slice(0, 120) : null;
        if (importUid && db.prepare('SELECT 1 FROM user_loadout WHERE user_id=? AND import_uid=?').get(user.id, importUid)) continue;
        autoPickLoadoutConfigs(db, user.id, l && l.slots);
        const slots = ctx.cleanLoadoutSlots(user.id, l && l.slots, 'warframe');
        if (!slots) continue;
        const name = (l && typeof l.name === 'string' && l.name.trim()) ? l.name.trim().slice(0, 80) : 'Loadout';
        const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_loadout WHERE user_id=?').get(user.id).p;
        db.prepare(`INSERT INTO user_loadout(user_id,name,slots,position,created_at,kind,is_auto_import,import_uid)
          VALUES(?,?,?,?,?,'warframe',1,?)`).run(user.id, name, slots, pos, new Date().toISOString(), importUid);
        appliedLoadouts++;
      }
      for (const l of Array.isArray(b.vehicleLoadouts) ? b.vehicleLoadouts : []) {
        const importUid = l && l.importUid ? String(l.importUid).slice(0, 120) : null;
        if (importUid && db.prepare('SELECT 1 FROM user_loadout WHERE user_id=? AND import_uid=?').get(user.id, importUid)) continue;
        autoPickLoadoutConfigs(db, user.id, l && l.slots);
        const slots = ctx.cleanLoadoutSlots(user.id, l && l.slots, 'vehicle');
        if (!slots) continue;
        const name = (l && typeof l.name === 'string' && l.name.trim()) ? l.name.trim().slice(0, 80) : 'Vehicle Loadout';
        const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_loadout WHERE user_id=?').get(user.id).p;
        db.prepare(`INSERT INTO user_loadout(user_id,name,slots,position,created_at,kind,is_auto_import,import_uid)
          VALUES(?,?,?,?,?,'vehicle',1,?)`).run(user.id, name, slots, pos, new Date().toISOString(), importUid);
        appliedLoadouts++;
      }

      // `polarityFixes` n'existe plus ici — appliqué en silence AU SCAN désormais (cf.
      // reconcileImportedConfigs), plus besoin d'un aller-retour via la revue pour ce mécanisme.

      // Railjack : le client échoue le MÊME candidat déjà montré par le scan (armaments/
      // components/plexus, cf. resolveRailjackImport) — fusionné sur la config EXISTANTE clé par
      // clé (armaments.artillery, crew et tout composant/armement NON résolu par CE scan restent
      // INCHANGÉS, jamais un remplacement total) SAUF le Plexus : un plexus RÉSOLU remplace le
      // précédent EN ENTIER, comme n'importe quel autre build réimporté (l'équipement en jeu a pu
      // changer depuis le dernier import, fusionner mod par mod garderait des mods PÉRIMÉS dans
      // les slots que ce scan n'a pas retrouvés). Toujours validé comme une sauvegarde manuelle
      // (`cleanRailjack` + `pruneUnknownPlexusMods` — les VRAIS garde-fous, cette route ne fait
      // que proposer une fusion).
      if (b.railjack && typeof b.railjack === 'object') {
        const cur = db.prepare('SELECT armaments,components,crew,plexus FROM user_railjack WHERE user_id=?').get(user.id);
        // Équipage (2026-09-07) : REMPLACE le tableau des 3 crans EN ENTIER dès que le scan a
        // trouvé au moins un membre posté — même philosophie que le Plexus juste au-dessus (un
        // scan reflète l'état RÉEL du fichier, jamais un delta à fusionner cran par cran) — sinon
        // garde l'existant tel quel (candidat vide = rien à changer).
        const railjackHasCrew = Array.isArray(b.railjack.crew) && b.railjack.crew.some(Boolean);
        const bothResolved = b.railjack.armaments && Object.keys(b.railjack.armaments).length
          || b.railjack.components && Object.keys(b.railjack.components).length
          || b.railjack.plexus && Object.keys(b.railjack.plexus.mods || {}).length
          || railjackHasCrew;
        if (bothResolved) {
          const merged = {
            armaments: { ...safeJsonObj(cur && cur.armaments), ...(b.railjack.armaments || {}) },
            components: { ...safeJsonObj(cur && cur.components), ...(b.railjack.components || {}) },
            crew: railjackHasCrew ? b.railjack.crew : safeJsonArr(cur && cur.crew),
            plexus: (b.railjack.plexus && Object.keys(b.railjack.plexus.mods || {}).length)
              ? b.railjack.plexus
              : safeJsonObj(cur && cur.plexus),
          };
          const cleaned = pruneCrewWeapons(ctx, pruneUnknownPlexusMods(ctx, ctx.cleanRailjack(merged)));
          db.prepare(`INSERT INTO user_railjack(user_id,armaments,components,crew,plexus,updated_at) VALUES(?,?,?,?,?,?)
            ON CONFLICT(user_id) DO UPDATE SET armaments=excluded.armaments, components=excluded.components,
              crew=excluded.crew, plexus=excluded.plexus, updated_at=excluded.updated_at`)
            .run(user.id, JSON.stringify(cleaned.armaments), JSON.stringify(cleaned.components),
              JSON.stringify(cleaned.crew), JSON.stringify(cleaned.plexus), new Date().toISOString());
          appliedRailjack = true;
        }
      }

      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }

    return json(res, {
      appliedItems, appliedMods, appliedArcanes, appliedRivens, skippedRivens,
      appliedCosmetics, appliedGlyphs, appliedHonorifics, appliedModular, appliedKuvaBonus, appliedIncarnon, appliedHelminth,
      appliedConfigs, appliedModularConfigs, appliedLoadouts, appliedRailjack,
    });
  }

  // GET /api/avatars — glyphs officiels du jeu (icônes de profil), hors glyphs de partenaires
  if (seg[0] === 'avatars' && method === 'GET') {
    try { return json(res, { avatars: await getGlyphs() }); }
    catch (e) { console.error('glyphs:', e.message); return json(res, { avatars: [] }); }
  }

  // PUT /api/profile/avatar — choisit l'icône de profil (nom de fichier d'un glyph, servi via /img/)
  if (seg[0] === 'profile' && seg[1] === 'avatar' && method === 'PUT') {
    const b = await readBody(req);
    const avatar = b.avatar == null ? null : String(b.avatar);
    // On valide le FORMAT du nom de fichier (anti-traversée de chemin) ; l'image passe par /img/.
    if (avatar !== null && !/^[A-Za-z0-9_.\-]+\.(png|jpg|jpeg|webp)$/i.test(avatar)) {
      return json(res, { error: 'Invalid avatar.' }, 400);
    }
    db.prepare('UPDATE app_user SET avatar=? WHERE id=?').run(avatar, user.id);
    return json(res, { ok: true, avatar });
  }

  // PUT /api/profile/visibility — rend SON profil public (consultable en lecture seule
  // par les autres utilisateurs, cf. /api/players) ou privé. Agit uniquement sur soi.
  if (seg[0] === 'profile' && seg[1] === 'visibility' && method === 'PUT') {
    // Un invité n'a pas de pseudo choisi (guest-xxxx) → pas de profil public tant qu'il n'a
    // pas « claimé » un vrai compte.
    if (user.is_guest) return json(res, { error: 'Create an account to make your profile public.' }, 403);
    const b = await readBody(req);
    const isPublic = b.public ? 1 : 0;
    db.prepare('UPDATE app_user SET is_public=? WHERE id=?').run(isPublic, user.id);
    return json(res, { ok: true, is_public: isPublic });
  }

  // PUT /api/profile/hide-excalibur-prime — masque Excalibur Prime (founders exclusive, plus
  // obtenable) de l'affichage ET des compteurs (grille Arsenal, Home, Acquisition). Agit sur soi.
  if (seg[0] === 'profile' && seg[1] === 'hide-excalibur-prime' && method === 'PUT') {
    const b = await readBody(req);
    const hide = b.hide ? 1 : 0;
    db.prepare('UPDATE app_user SET hide_excalibur_prime=? WHERE id=?').run(hide, user.id);
    return json(res, { ok: true, hide_excalibur_prime: hide });
  }

  // DELETE /api/profile/data — vide les DONNÉES DE JEU du compte courant (arsenal, mods, arcanes,
  // rivens, cosmétiques, configs, modulaires, loadouts, Helminth, Railjack, Duviri, tâches,
  // goals, préférences de fissures — cf. USER_DATA_TABLES/wipeUserData, src/auth.mjs) SANS toucher
  // au compte (login, pseudo, avatar, visibilité) ni le déconnecter. Confirmé côté front
  // (confirmDialog) avant l'appel ; irréversible, scopé user.id.
  if (seg[0] === 'profile' && seg[1] === 'data' && method === 'DELETE') {
    wipeUserData(user.id);
    return json(res, { ok: true });
  }

  // DELETE /api/profile — supprime le compte courant DANS SON ENTIER (login compris) et toutes
  // ses données (cascade FK, cf. deleteUser) — distinct de /profile/data ci-dessus qui garde le
  // compte. Déconnecte immédiatement (session détruite + cookie effacé), comme /api/auth/logout.
  // Confirmé côté front avant l'appel ; irréversible.
  if (seg[0] === 'profile' && !seg[1] && method === 'DELETE') {
    const secure = isSecure(req);
    destroySession(parseCookies(req)[COOKIE_NAME]);
    deleteUser(user.username);
    return json(res, { ok: true }, 200, { 'Set-Cookie': clearCookie(secure) });
  }
}
