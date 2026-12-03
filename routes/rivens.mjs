// routes/rivens.mjs — RIVENS (onglet Rivens : inventaire + grading + dispositions + cibles godroll).
// Un riven n'est pas un mod du catalogue : stats aléatoires par-roll → table user_riven dédiée.
// Le grade est calculé SERVEUR par le module PUR partagé public/js/riven-grade.mjs (même code que
// le front pour la note live). Disposition dérivée de item.base_stats.riven (enrich) quand une arme
// d'arsenal est liée, sinon de la colonne user_riven.disposition (riven modulaire / hors catalogue).
// Toutes les routes mutantes sont scopées user.id.

import { weaponRivenType, tagsForType, TAG_META, RIVEN_TYPES, RIVEN_TYPE_LABELS, tagName, tagUnit, UNGRADED_RIVEN_TYPES } from '../public/js/riven-data.mjs';
import { gradeRiven, godroll, MAX_RANK } from '../public/js/riven-grade.mjs';
import { normalizeWeaponName, baseWeaponKey } from '../public/js/riven-meta.mjs';
// Kitgun/Zaw (2026-08-31) : MODULAR_KINDS[kind].primary = la pièce qui porte la disposition de
// riven (Chamber/Strike), cf. dispositionCatalog/POST ci-dessous.
import { MODULAR_KINDS } from '../src/modular.mjs';
// Familles de riven partagées (2026-09-08, ex. Hek/Vaykor Hek/Kuva Hek — cf. le module pour le
// pourquoi/la source) : `RIVEN_WEAPON_FAMILIES[key].members` = unique_names des variantes qui
// acceptent littéralement le même riven, `familyKeyForCompat` résout l'import depuis le fingerprint
// brut, `familyKeyForUniqueName` retrouve la famille d'UNE arme précise (validation d'équipement).
import { RIVEN_WEAPON_FAMILIES, familyKeyForCompat, familyKeyForUniqueName } from '../public/js/riven-families.mjs';

const RIVEN_POLARITIES = ['madurai', 'vazarin', 'naramon'];

// Clé de famille riven de l'item catalogue `itemId`, ou null (arme normale / id inconnu). Utilisée
// pour valider l'équipement d'un riven de famille sur le rack de CETTE arme précise (cleanModLoadout,
// server.mjs) et pour filtrer la palette du picker (GET /api/rivens?item=, ci-dessous).
export function familyKeyForItemId(ctx, itemId) {
  if (!itemId) return null;
  const it = ctx.db.prepare('SELECT unique_name FROM item WHERE id=?').get(itemId);
  return it ? familyKeyForUniqueName(it.unique_name) : null;
}

// "Best attributes" recommandées pour une arme (mandatory/optional/best-bad-curse), catalogue
// riven_weapon_meta (cf. src/db.mjs). Nom exact d'abord, sinon l'arme de BASE (Prime/Vandal/…
// partagent les mêmes stats désirées que la variante non préfixée, cf. baseWeaponKey). Pas
// d'entrée pour l'arme (sheet incomplet, ou riven modulaire/hors-catalogue au nom libre non
// reconnu) → null, repli silencieux (le panneau ne s'affiche juste pas côté front).
function rivenMetaFor(ctx, name) {
  if (!name) return null;
  const sel = ctx.db.prepare('SELECT combos,bad_curses,notes FROM riven_weapon_meta WHERE weapon_key=?');
  const key = normalizeWeaponName(name);
  let row = sel.get(key);
  if (!row) {
    const base = baseWeaponKey(name);
    if (base !== key) row = sel.get(base);
  }
  if (!row) return null;
  return { combos: ctx.safeJsonArr(row.combos) || [], badCurses: ctx.safeJsonArr(row.bad_curses) || [], notes: row.notes || null };
}

// Nettoie/valide les stats saisies contre le type de riven. Renvoie [{tag,value,curse}].
function cleanRivenStats(rivenType, raw) {
  const valid = new Set(tagsForType(rivenType));
  const out = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    const tag = s && s.tag;
    if (!valid.has(tag)) continue;
    const value = Number(s.value);
    if (!Number.isFinite(value)) continue;
    const curse = !!s.curse;
    out.push({ tag, value: Math.round(value * 100) / 100, curse });
    if (out.length >= 4) break; // 3 buffs + 1 curse max en jeu
  }
  return out;
}

// Disposition effective d'un riven : celle de l'arme liée (live) sinon celle de la pièce
// Kitgun/Zaw liée (live) sinon celle de la famille (défaut, ou l'arme RÉELLEMENT équipée si
// `overrideItemId` la fournit) sinon la valeur stockée (riven hors catalogue).
// `overrideItemId` (2026-09-08, familles de riven partagées, ex. Hek/Vaykor Hek/Kuva Hek) : quand
// `row.riven_family` est posée, la disposition/le grade dépendent de la variante RÉELLEMENT
// équipée dans le rack d'un build, pas d'un défaut générique — `resolveModLoadout` (server.mjs)
// passe l'id de l'arme PROPRIÉTAIRE du slot ; VALIDÉ ici (doit appartenir à la même famille que la
// riven, jamais une confiance aveugle dans un id externe) avant d'être utilisé.
function rivenDisposition(ctx, row, overrideItemId) {
  if (row.riven_family && overrideItemId && familyKeyForItemId(ctx, overrideItemId) === row.riven_family) {
    const it = ctx.db.prepare('SELECT base_stats FROM item WHERE id=?').get(overrideItemId);
    const bs = it ? ctx.safeJsonObj(it.base_stats) : null;
    if (bs && typeof bs.riven === 'number') return { value: bs.riven, tier: bs.dispositionTier ?? null };
  }
  if (row.item_id) {
    const it = ctx.db.prepare('SELECT base_stats FROM item WHERE id=?').get(row.item_id);
    const bs = it ? ctx.safeJsonObj(it.base_stats) : null;
    if (bs && typeof bs.riven === 'number') return { value: bs.riven, tier: bs.dispositionTier ?? null };
  }
  // Kitgun (Chamber) / Zaw (Strike) : disposition de la PIÈCE, pas d'un assemblage précis — cf.
  // wiki « disposition is tied to the Main Component », un riven de Chamber/Strike sert TOUT
  // Kitgun/Zaw utilisant cette même pièce (docs/build-creator.md).
  if (row.modular_part_id) {
    const p = ctx.db.prepare('SELECT disposition, disposition_tier FROM modular_part WHERE id=?').get(row.modular_part_id);
    if (p && typeof p.disposition === 'number') return { value: p.disposition, tier: p.disposition_tier ?? null };
  }
  // Famille de riven SANS override valide (carte "My Rivens" seule, ou riven pas encore équipé
  // nulle part) : repli sur le 1ᵉʳ membre déclaré (défaut documenté, cf. riven-families.mjs) — une
  // valeur de RÉFÉRENCE honnête, pas la disposition réelle tant que la riven n'est pas équipée.
  if (row.riven_family) {
    const fam = RIVEN_WEAPON_FAMILIES[row.riven_family];
    const it = fam ? ctx.db.prepare('SELECT base_stats FROM item WHERE unique_name=?').get(fam.members[0]) : null;
    const bs = it ? ctx.safeJsonObj(it.base_stats) : null;
    if (bs && typeof bs.riven === 'number') return { value: bs.riven, tier: bs.dispositionTier ?? null };
  }
  return { value: typeof row.disposition === 'number' ? row.disposition : null, tier: null };
}

// Résout une ligne user_riven en objet complet (arme, disposition, grade calculé). `overrideItemId`
// (cf. rivenDisposition) : quand fourni ET valide pour une riven de famille, le nom/l'image/la
// disposition/le grade reflètent CETTE arme précise plutôt que le défaut de famille.
export function resolveRiven(ctx, row, overrideItemId) {
  const stats = ctx.safeJsonArr(row.stats) || [];
  const disp = rivenDisposition(ctx, row, overrideItemId);
  let weaponName = row.weapon_name || null;
  let image = null;
  let modularKind = null;
  const overrideValid = row.riven_family && overrideItemId && familyKeyForItemId(ctx, overrideItemId) === row.riven_family;
  if (overrideValid) {
    const it = ctx.db.prepare('SELECT name,image_name FROM item WHERE id=?').get(overrideItemId);
    if (it) { weaponName = it.name; image = it.image_name; }
  } else if (row.item_id) {
    const it = ctx.db.prepare('SELECT name,image_name FROM item WHERE id=?').get(row.item_id);
    if (it) { weaponName = it.name; image = it.image_name; }
  } else if (row.modular_part_id) {
    // Kitgun (Chamber) / Zaw (Strike) : le nom AFFICHÉ = celui de la PIÈCE (« Rattleguts »,
    // « Ooltha ») — c'est littéralement le texte de compat que le jeu montre sur ce riven, la
    // disposition étant liée au composant et non à un assemblage précis (cf. rivenDisposition).
    const p = ctx.db.prepare('SELECT name,image_name,kind FROM modular_part WHERE id=?').get(row.modular_part_id);
    if (p) { weaponName = p.name; image = p.image_name; modularKind = p.kind; }
  } else if (row.riven_family) {
    // Défaut de famille (pas équipé, ou override invalide) : libellé + image du 1ᵉʳ membre déclaré,
    // libellé suffixé pour rester honnête que ce n'est pas une arme précise (cf. front, .rv-disp).
    const fam = RIVEN_WEAPON_FAMILIES[row.riven_family];
    if (fam) {
      const it = ctx.db.prepare('SELECT image_name FROM item WHERE unique_name=?').get(fam.members[0]);
      weaponName = row.weapon_name || fam.label;
      image = it ? it.image_name : null;
    }
  }
  // Type SANS grade (sentinelle — aucune table de valeurs par tag vérifiée, cf. riven-data.mjs) :
  // jamais gradé même si la disposition, elle, est connue (armes de sentinelle réelles, base_stats
  // la porte) — un grade inventé serait présenté comme réel, pire que pas de grade du tout.
  const graded = (disp.value != null && !UNGRADED_RIVEN_TYPES.has(row.riven_type))
    ? gradeRiven({ rivenType: row.riven_type, disposition: disp.value, lvl: row.rank ?? MAX_RANK, stats: stats.map((s) => ({ tag: s.tag, displayValue: s.value, isCurse: !!s.curse })) })
    : null;
  return {
    id: row.id,
    item_id: row.item_id,
    modular_part_id: row.modular_part_id,
    modular_kind: modularKind,
    riven_family: row.riven_family || null,
    riven_family_label: row.riven_family ? ((RIVEN_WEAPON_FAMILIES[row.riven_family] || {}).label || null) : null,
    riven_type: row.riven_type,
    type_label: RIVEN_TYPE_LABELS[row.riven_type] || row.riven_type,
    weapon_name: weaponName,
    image_name: image,
    riven_name: row.riven_name || null,
    stats: stats.map((s) => ({ tag: s.tag, name: tagName(s.tag, row.riven_type), unit: tagUnit(s.tag), value: s.value, curse: !!s.curse })),
    disposition: disp.value,
    disposition_tier: disp.tier,
    polarity: row.polarity || null,
    mastery_req: row.mastery_req ?? null,
    rerolls: row.rerolls || 0,
    rank: row.rank ?? MAX_RANK,
    notes: row.notes || '',
    grade: graded, // {stats:[...], quality, grade, ...} ou null si disposition inconnue
    riven_meta: rivenMetaFor(ctx, weaponName), // "best attributes" recommandées, null si arme inconnue du sheet
  };
}

export const listRivens = (ctx, userId) =>
  ctx.db.prepare('SELECT * FROM user_riven WHERE user_id=? ORDER BY position, id').all(userId).map((r) => resolveRiven(ctx, r));

// Catalogue des armes rivenables (dispositions) : toute arme dont base_stats.riven existe et dont
// la catégorie accepte un riven. Sert le browser de dispositions ET le picker d'arme de l'add-form.
// Kitgun (Chamber) / Zaw (Strike) inclus (2026-08-31, demandé) : la pièce PRINCIPALE du kind
// (MODULAR_KINDS[kind].primary — vérifié wiki « disposition is tied to the Main Component »)
// avec `modular_part_id` au lieu d'`id`/`item_id`, distingués par `modular_kind`.
function dispositionCatalog(ctx) {
  const rows = ctx.db.prepare("SELECT id,name,category,weapon_class,image_name,is_prime,mastery_req,base_stats FROM item WHERE base_stats IS NOT NULL AND base_stats LIKE '%riven%'").all();
  const out = [];
  for (const r of rows) {
    const bs = ctx.safeJsonObj(r.base_stats);
    if (!bs || typeof bs.riven !== 'number') continue;
    const rivenType = weaponRivenType({ category: r.category, weaponClass: r.weapon_class });
    if (!rivenType) continue;
    out.push({
      id: r.id, name: r.name, category: r.category, weapon_class: r.weapon_class || null,
      image_name: r.image_name, is_prime: !!r.is_prime, mastery_req: r.mastery_req ?? null,
      riven_type: rivenType, type_label: RIVEN_TYPE_LABELS[rivenType] || rivenType,
      disposition: bs.riven, disposition_tier: bs.dispositionTier ?? null,
      riven_meta: rivenMetaFor(ctx, r.name),
    });
  }
  for (const kind of ['kitgun', 'zaw']) {
    const primarySlot = MODULAR_KINDS[kind].primary; // Chamber | Strike
    const rivenType = weaponRivenType({ modularKind: kind });
    for (const p of ctx.db.prepare('SELECT id,name,image_name,mastery_req,disposition,disposition_tier FROM modular_part WHERE kind=? AND part_slot=? AND disposition IS NOT NULL').all(kind, primarySlot)) {
      out.push({
        modular_part_id: p.id, modular_kind: kind, name: p.name, category: null, weapon_class: null,
        image_name: p.image_name, is_prime: false, mastery_req: p.mastery_req ?? null,
        riven_type: rivenType, type_label: RIVEN_TYPE_LABELS[rivenType] || rivenType,
        disposition: p.disposition, disposition_tier: p.disposition_tier ?? null,
        riven_meta: rivenMetaFor(ctx, p.name),
      });
    }
  }
  // Familles de riven partagées (2026-09-08, ex. Hek/Vaykor Hek/Kuva Hek — cf. riven-families.mjs
  // pour le pourquoi/la source) : UNE entrée synthétique par famille, en PLUS de ses membres
  // individuels déjà listés ci-dessus (les 3 Heks restent choisissables un par un pour un riven
  // qu'on sait viser une variante précise) — `family_key` (jamais `id`/`modular_part_id`)
  // distingue ce cas côté front (add-form) ET apply (POST /api/rivens). Disposition/image = celles
  // du 1ᵉʳ membre déclaré (repli DÉFAUT documenté, la vraie valeur dépend de la variante où le
  // riven est réellement équipé, cf. rivenDisposition).
  for (const [key, fam] of Object.entries(RIVEN_WEAPON_FAMILIES)) {
    const first = ctx.db.prepare('SELECT category,weapon_class,image_name,base_stats FROM item WHERE unique_name=?').get(fam.members[0]);
    if (!first) continue;
    const bs = ctx.safeJsonObj(first.base_stats);
    if (!bs || typeof bs.riven !== 'number') continue;
    const rivenType = weaponRivenType({ category: first.category, weaponClass: first.weapon_class });
    if (!rivenType) continue;
    out.push({
      family_key: key, name: `${fam.label} (any variant)`, category: first.category, weapon_class: first.weapon_class || null,
      image_name: first.image_name, is_prime: false, mastery_req: null,
      riven_type: rivenType, type_label: RIVEN_TYPE_LABELS[rivenType] || rivenType,
      disposition: bs.riven, disposition_tier: bs.dispositionTier ?? null,
      riven_meta: null, // les combos "best attributes" restent par arme précise, pas par famille
    });
  }
  out.sort((a, b) => b.disposition - a.disposition || a.name.localeCompare(b.name));
  return out;
}

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, safeJsonArr } = ctx;

  // GET /api/rivens/dispositions — catalogue trié par disposition (browser + picker d'arme).
  if (seg[0] === 'rivens' && seg[1] === 'dispositions' && method === 'GET') {
    return json(res, { items: dispositionCatalog(ctx) });
  }

  // GET /api/rivens/meta — vocabulaire (types + stats par type) pour les formulaires front.
  if (seg[0] === 'rivens' && seg[1] === 'meta' && method === 'GET') {
    const types = RIVEN_TYPES.map((t) => ({
      type: t, label: RIVEN_TYPE_LABELS[t] || t,
      stats: tagsForType(t).map((tag) => ({ tag, name: tagName(tag, t), unit: tagUnit(tag), noCurse: !!TAG_META[tag]?.noCurse })),
    }));
    return json(res, { types, polarities: RIVEN_POLARITIES });
  }

  // GET/PUT /api/rivens/target/:itemId — stats cibles (godroll) d'une arme d'arsenal.
  if (seg[0] === 'rivens' && seg[1] === 'target' && /^\d+$/.test(seg[2] || '')) {
    const itemId = +seg[2];
    const it = db.prepare('SELECT id,name,category,weapon_class,image_name,base_stats FROM item WHERE id=?').get(itemId);
    if (!it) return json(res, { error: 'not_found' }, 404);
    const rivenType = weaponRivenType({ category: it.category, weaponClass: it.weapon_class });
    if (!rivenType) return json(res, { error: 'not_rivenable' }, 400);
    const bs = ctx.safeJsonObj(it.base_stats) || {};
    if (method === 'PUT') {
      const b = await readBody(req);
      const valid = new Set(tagsForType(rivenType));
      const clip = (arr) => (Array.isArray(arr) ? arr.filter((t) => valid.has(t)) : []).slice(0, 4);
      const buffs = clip(b.buffs);
      const curses = clip(b.curses).filter((t) => !TAG_META[t]?.noCurse);
      const desired = JSON.stringify({ buffs, curses });
      const notes = (b.notes || '').slice(0, 500);
      db.prepare(`INSERT INTO user_riven_target(user_id,item_id,desired,notes) VALUES(?,?,?,?)
        ON CONFLICT(user_id,item_id) DO UPDATE SET desired=excluded.desired, notes=excluded.notes`)
        .run(user.id, itemId, desired, notes);
    }
    const row = db.prepare('SELECT desired,notes FROM user_riven_target WHERE user_id=? AND item_id=?').get(user.id, itemId);
    const desired = (row && ctx.safeJsonObj(row.desired)) || { buffs: [], curses: [] };
    const ideal = (typeof bs.riven === 'number')
      ? godroll({ rivenType, disposition: bs.riven, buffs: desired.buffs || [], curses: desired.curses || [] })
      : [];
    return json(res, {
      item: { id: it.id, name: it.name, image_name: it.image_name, riven_type: rivenType, disposition: bs.riven ?? null, disposition_tier: bs.dispositionTier ?? null, riven_meta: rivenMetaFor(ctx, it.name) },
      desired, notes: row?.notes || '', ideal,
    });
  }

  // GET /api/rivens (?item=<id> | ?modular_part=<id>) — inventaire résolu + gradé, filtré aux
  // rivens équipables sur CET objet quand un paramètre est fourni (2026-09-08, utilisé par le
  // picker de mods du build creator — rivenOptionsForItem, app.js) : match direct (item_id/
  // modular_part_id) OU même famille de riven partagée (familyKeyForItemId, ex. Hek/Vaykor
  // Hek/Kuva Hek) — un id catalogue précis n'a jamais assez d'info côté front pour ce 2ᵉ cas, la
  // résolution reste donc SERVEUR. Sans paramètre → comportement inchangé (onglet My Rivens).
  if (seg[0] === 'rivens' && !seg[1] && method === 'GET') {
    const itemParam = url.searchParams.get('item');
    const modularPartParam = url.searchParams.get('modular_part');
    if (itemParam) {
      const itemId = +itemParam;
      const famKey = familyKeyForItemId(ctx, itemId);
      const items = db.prepare('SELECT * FROM user_riven WHERE user_id=?').all(user.id)
        .filter((r) => r.item_id === itemId || (famKey && r.riven_family === famKey))
        .sort((a, b) => a.position - b.position || a.id - b.id)
        .map((r) => resolveRiven(ctx, r, itemId));
      return json(res, { items });
    }
    if (modularPartParam) {
      const mpid = +modularPartParam;
      const items = db.prepare('SELECT * FROM user_riven WHERE user_id=? AND modular_part_id=? ORDER BY position, id').all(user.id, mpid).map((r) => resolveRiven(ctx, r));
      return json(res, { items });
    }
    return json(res, { items: listRivens(ctx, user.id) });
  }

  // POST /api/rivens — créer un riven.
  if (seg[0] === 'rivens' && !seg[1] && method === 'POST') {
    const b = await readBody(req);
    let rivenType = b.riven_type;
    let itemId = /^\d+$/.test(String(b.item_id)) ? +b.item_id : null;
    let modularPartId = itemId ? null : (/^\d+$/.test(String(b.modular_part_id)) ? +b.modular_part_id : null);
    // Famille de riven partagée (2026-09-08, ex. Hek/Vaykor Hek/Kuva Hek) : mutuellement exclusive
    // avec itemId/modularPartId (choisir une famille dans le picker EFFACE les 2 autres, cf.
    // rivens.mjs front `results.onclick`) — validée contre la table CURÉE, jamais un texte de
    // confiance ; `RIVEN_TYPES.includes` reste le vrai garde-fou sur le type qui en découle.
    let familyKey = (!itemId && !modularPartId && typeof b.family_key === 'string' && RIVEN_WEAPON_FAMILIES[b.family_key]) ? b.family_key : null;
    let disposition = null;
    if (itemId) {
      const it = db.prepare('SELECT category,weapon_class,base_stats FROM item WHERE id=?').get(itemId);
      if (!it) return json(res, { error: 'bad_item' }, 400);
      rivenType = weaponRivenType({ category: it.category, weaponClass: it.weapon_class });
      if (!rivenType) return json(res, { error: 'not_rivenable' }, 400);
    } else if (modularPartId) {
      // Kitgun (Chamber) / Zaw (Strike) SEULEMENT — vérifié contre le kind ET le part_slot
      // "primary" du kind (pas n'importe quelle pièce : un Grip/Loader n'a pas de riven).
      const p = db.prepare('SELECT kind,part_slot,disposition FROM modular_part WHERE id=?').get(modularPartId);
      if (!p || !['kitgun', 'zaw'].includes(p.kind) || p.part_slot !== MODULAR_KINDS[p.kind].primary || typeof p.disposition !== 'number') {
        return json(res, { error: 'bad_part' }, 400);
      }
      rivenType = weaponRivenType({ modularKind: p.kind });
      if (!rivenType) return json(res, { error: 'not_rivenable' }, 400);
    } else if (familyKey) {
      // Type dérivé du 1ᵉʳ membre de la famille (tous les membres partagent le MÊME riven_type par
      // construction — c'est précisément ce que "famille" signifie ici, vérifié un par un à
      // l'ajout de chaque entrée de RIVEN_WEAPON_FAMILIES).
      const fam = RIVEN_WEAPON_FAMILIES[familyKey];
      const it = db.prepare('SELECT category,weapon_class FROM item WHERE unique_name=?').get(fam.members[0]);
      rivenType = it ? weaponRivenType({ category: it.category, weaponClass: it.weapon_class }) : null;
      if (!rivenType) return json(res, { error: 'not_rivenable' }, 400);
    } else {
      if (!RIVEN_TYPES.includes(rivenType)) return json(res, { error: 'bad_type' }, 400);
      disposition = Number.isFinite(+b.disposition) ? Math.min(1.55, Math.max(0.5, +b.disposition)) : null;
    }
    const stats = cleanRivenStats(rivenType, b.stats);
    const polarity = RIVEN_POLARITIES.includes(b.polarity) ? b.polarity : null;
    const masteryReq = Number.isFinite(+b.mastery_req) ? Math.min(16, Math.max(0, Math.round(+b.mastery_req))) : null;
    const rerolls = Number.isFinite(+b.rerolls) ? Math.max(0, Math.round(+b.rerolls)) : 0;
    const rank = Number.isFinite(+b.rank) ? Math.min(MAX_RANK, Math.max(0, Math.round(+b.rank))) : MAX_RANK;
    const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_riven WHERE user_id=?').get(user.id).p;
    const r = db.prepare(`INSERT INTO user_riven(user_id,item_id,modular_part_id,riven_family,riven_type,weapon_name,riven_name,stats,disposition,polarity,mastery_req,rerolls,rank,notes,position,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      user.id, itemId, modularPartId, familyKey, rivenType, (b.weapon_name || '').slice(0, 80) || null, (b.riven_name || '').slice(0, 60) || null,
      JSON.stringify(stats), disposition, polarity, masteryReq, rerolls, rank, (b.notes || '').slice(0, 500), pos, new Date().toISOString());
    const row = db.prepare('SELECT * FROM user_riven WHERE id=?').get(Number(r.lastInsertRowid));
    return json(res, { riven: resolveRiven(ctx, row) });
  }

  // PUT/DELETE /api/rivens/:id — éditer / supprimer (propriété vérifiée).
  if (seg[0] === 'rivens' && /^\d+$/.test(seg[1] || '') && !seg[2]) {
    const id = +seg[1];
    const own = db.prepare('SELECT * FROM user_riven WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    if (method === 'DELETE') { db.prepare('DELETE FROM user_riven WHERE id=?').run(id); return json(res, { ok: true }); }
    if (method === 'PUT') {
      const b = await readBody(req);
      // riven_type/item_id/modular_part_id sont immuables (le grade en dépend) : on n'édite que le contenu.
      const stats = 'stats' in b ? cleanRivenStats(own.riven_type, b.stats) : (safeJsonArr(own.stats) || []);
      const polarity = 'polarity' in b ? (RIVEN_POLARITIES.includes(b.polarity) ? b.polarity : null) : own.polarity;
      const masteryReq = 'mastery_req' in b ? (Number.isFinite(+b.mastery_req) ? Math.min(16, Math.max(0, Math.round(+b.mastery_req))) : null) : own.mastery_req;
      const rerolls = 'rerolls' in b ? (Number.isFinite(+b.rerolls) ? Math.max(0, Math.round(+b.rerolls)) : 0) : own.rerolls;
      const rank = 'rank' in b ? (Number.isFinite(+b.rank) ? Math.min(MAX_RANK, Math.max(0, Math.round(+b.rank))) : MAX_RANK) : own.rank;
      const rivenName = 'riven_name' in b ? ((b.riven_name || '').slice(0, 60) || null) : own.riven_name;
      const weaponName = 'weapon_name' in b ? ((b.weapon_name || '').slice(0, 80) || null) : own.weapon_name;
      const notes = 'notes' in b ? (b.notes || '').slice(0, 500) : (own.notes || '');
      // Famille de riven (2026-09-08) : réservée à un riven JAMAIS résolu (item_id/modular_part_id/
      // riven_family tous null à l'origine) — une fois posée, immuable comme le reste (même
      // discipline que item_id/riven_type). `riven_type` reste, lui, INCHANGÉ (déjà décodé du
      // fingerprint à l'import/la création, indépendant de la cible) — la famille n'est acceptée
      // QUE si son type dérivé CONCORDE avec ce qui est déjà stocké, jamais une confiance aveugle
      // qui pourrait réécrire le type d'un riven sur un texte de famille arbitraire du body.
      // Calculée AVANT `disposition` : une famille tout juste posée dans CETTE requête doit aussi
      // empêcher `disposition` de se figer sur une valeur manuelle (repli devenu dynamique, cf.
      // rivenDisposition) — gate sur l'état NEUF (`rivenFamily`), pas l'ancien (`own.riven_family`).
      let rivenFamily = own.riven_family;
      if (!own.item_id && !own.modular_part_id && !own.riven_family && typeof b.family_key === 'string' && RIVEN_WEAPON_FAMILIES[b.family_key]) {
        const fam = RIVEN_WEAPON_FAMILIES[b.family_key];
        const it = db.prepare('SELECT category,weapon_class FROM item WHERE unique_name=?').get(fam.members[0]);
        const rt = it ? weaponRivenType({ category: it.category, weaponClass: it.weapon_class }) : null;
        if (rt && rt === own.riven_type) rivenFamily = b.family_key;
      }
      const disposition = (!own.item_id && !rivenFamily && 'disposition' in b && Number.isFinite(+b.disposition))
        ? Math.min(1.55, Math.max(0.5, +b.disposition)) : own.disposition;
      db.prepare('UPDATE user_riven SET stats=?,polarity=?,mastery_req=?,rerolls=?,rank=?,riven_name=?,weapon_name=?,notes=?,disposition=?,riven_family=? WHERE id=?')
        .run(JSON.stringify(stats), polarity, masteryReq, rerolls, rank, rivenName, weaponName, notes, disposition, rivenFamily, id);
      return json(res, { riven: resolveRiven(ctx, db.prepare('SELECT * FROM user_riven WHERE id=?').get(id)) });
    }
  }

  // PUT /api/rivens/reorder {ids} — réordonnancement de l'inventaire.
  if (seg[0] === 'rivens' && seg[1] === 'reorder' && method === 'PUT') {
    const b = await readBody(req);
    const ids = Array.isArray(b.ids) ? b.ids.filter((x) => Number.isInteger(x)) : [];
    const stmt = db.prepare('UPDATE user_riven SET position=? WHERE id=? AND user_id=?');
    const tx = db.transaction(() => ids.forEach((id, i) => stmt.run(i, id, user.id)));
    tx();
    return json(res, { ok: true });
  }
}
