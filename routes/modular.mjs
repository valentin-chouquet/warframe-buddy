// routes/modular.mjs — équipements MODULAIRES assemblés (kitgun/amp/zaw/moa) :
// /api/modular(/parts|/:id|/:id/configs) et /api/modular-configs/:id. Possession implicite,
// routes mutantes scopées user.id.

import { randomBytes } from 'node:crypto';

// Id du `modular_part` "riven-éligible" (Chamber/Strike, MODULAR_KINDS[kind].primary) actuellement
// assemblé sur CE modulaire (2026-08-31, demandé « le riven s'adapte à la chamber/strike ») — un
// Kitgun/Zaw riven n'est PAS lié à l'assemblage entier mais à sa pièce principale (comme en jeu :
// n'importe quel Kitgun utilisant CETTE Chamber peut équiper le riven). amp/moa/hound n'ont pas de
// riven → null direct. Slot primary pas encore assemblé (brouillon) → null aussi.
function modularRivenPartId(ctx, kind, partsJson) {
  if (kind !== 'kitgun' && kind !== 'zaw') return null;
  const un = (ctx.safeJsonObj(partsJson) || {})[ctx.MODULAR_KINDS[kind].primary];
  if (!un) return null;
  const p = ctx.db.prepare('SELECT id FROM modular_part WHERE unique_name=? AND kind=?').get(un, kind);
  return p ? p.id : null;
}

// Classe Primary/Secondary du Grip ACTUELLEMENT assemblé sur ce Kitgun (2026-08-31, demandé
// « ajouter un emplacement d'arme principale/secondaire ») — lue depuis `modular_part.grip_class`
// (précalculée à l'enrich, cf. kitgunGripClass/src/modular.mjs). null si kind≠kitgun, Grip pas
// encore choisi (brouillon), ou pièce hors catalogue — `modularModCompatTags`/
// `modularArcaneCompatTagsForSlot` replient alors sur 'secondary' (comportement inchangé avant ce
// correctif, jamais cassant).
function modularGripClass(ctx, kind, partsJson) {
  if (kind !== 'kitgun') return null;
  const un = (ctx.safeJsonObj(partsJson) || {}).Grip;
  if (!un) return null;
  const p = ctx.db.prepare("SELECT grip_class FROM modular_part WHERE unique_name=? AND kind='kitgun' AND part_slot='Grip'").get(un);
  return p ? p.grip_class : null;
}

export async function handle(ctx, req, res, seg, method, url, user, mainlineMajor) {
  const { json, db, readBody, isModularKind, slotsOf, MODULAR_KINDS, cleanModularParts, listModular, cleanTags, cleanModLoadout, cleanArcaneLoadout, modularArcaneSlotsFor, modularArcaneCompatTagsForSlot, modularSlotCategory } = ctx;
  // Compat STRICTE par emplacement d'arcane (Zaw : a1=Exodia/Zaw Arcane, a2=Melee Arcane ; Kitgun :
  // a1=Kitgun Arcane, a2=Primary/Secondary Arcane selon `gripClass` — cf.
  // modularArcaneCompatTagsForSlot) passée à cleanArcaneLoadout pour rejeter un arcane hors pool
  // du slot, même esprit qu'itemArcaneSlotCompat côté catalogue. kind homogène (amp/moa/hound) →
  // tags identiques quel que soit le slot, sans effet pratique.
  const modularArcaneSlotCompat = (kind, gripClass) => (slot) => modularArcaneCompatTagsForSlot(kind, slot, gripClass);

  // PUT /api/modular-configs/:id/favorite — épingle/retire le build de la page d'accueil.
  if (seg[0] === 'modular-configs' && seg[1] && seg[2] === 'favorite' && method === 'PUT') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id FROM user_modular_config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    const b = await readBody(req);
    db.prepare('UPDATE user_modular_config SET is_favorite=? WHERE id=?').run(b.favorite ? 1 : 0, id);
    return json(res, { ok: true });
  }

  // POST/DELETE /api/modular-configs/:id/share — créer (idempotent) ou révoquer le lien de partage.
  if (seg[0] === 'modular-configs' && seg[1] && seg[2] === 'share') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id, share_token FROM user_modular_config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    if (method === 'DELETE') { db.prepare('UPDATE user_modular_config SET share_token=NULL WHERE id=?').run(id); return json(res, { ok: true }); }
    if (method === 'POST') {
      const token = own.share_token || randomBytes(16).toString('hex');
      if (!own.share_token) db.prepare('UPDATE user_modular_config SET share_token=? WHERE id=?').run(token, id);
      return json(res, { token });
    }
  }

  // GET /api/modular/parts?kind= — catalogue de pièces pour le sélecteur d'assemblage.
  if (seg[0] === 'modular' && seg[1] === 'parts' && method === 'GET') {
    const kind = url.searchParams.get('kind');
    if (!isModularKind(kind)) return json(res, { error: 'unknown kind' }, 400);
    const rows = db.prepare('SELECT unique_name,part_slot,name,image_name,mastery_req FROM modular_part WHERE kind=? ORDER BY part_slot, name COLLATE NOCASE').all(kind);
    const bySlot = {};
    for (const s of slotsOf(kind)) bySlot[s] = [];
    for (const r of rows) (bySlot[r.part_slot] = bySlot[r.part_slot] || []).push(r);
    return json(res, { kind, slots: slotsOf(kind), parts: bySlot });
  }

  // GET /api/modular — modulaires de l'utilisateur + leurs builds (forme identique à buildCatalog).
  if (seg[0] === 'modular' && !seg[1] && method === 'GET') {
    return json(res, { mainlineMajor, items: listModular(user.id, mainlineMajor) });
  }

  // POST /api/modular — assembler un nouveau modulaire {kind,name,parts,notes}.
  if (seg[0] === 'modular' && !seg[1] && method === 'POST') {
    const b = await readBody(req);
    if (!isModularKind(b.kind)) return json(res, { error: 'unknown modular kind' }, 400);
    const parts = cleanModularParts(b.kind, b.parts);
    let name = (b.name || '').trim();
    if (!name) {
      const primaryUn = (b.parts && typeof b.parts === 'object') ? b.parts[MODULAR_KINDS[b.kind].primary] : null;
      const p = primaryUn ? db.prepare('SELECT name FROM modular_part WHERE unique_name=? AND kind=?').get(primaryUn, b.kind) : null;
      name = (p && p.name) || MODULAR_KINDS[b.kind].label;
    }
    const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_modular WHERE user_id=?').get(user.id).p;
    const r = db.prepare('INSERT INTO user_modular(user_id,kind,name,parts,notes,position,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(user.id, b.kind, name.slice(0, 80), parts, (b.notes || '').slice(0, 500), pos, new Date().toISOString());
    return json(res, { id: Number(r.lastInsertRowid) });
  }

  // POST /api/modular/:id/configs — ajouter un build au modulaire.
  if (seg[0] === 'modular' && /^\d+$/.test(seg[1] || '') && seg[2] === 'configs' && method === 'POST') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id, kind, parts FROM user_modular WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    const b = await readBody(req);
    const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_modular_config WHERE user_id=? AND modular_id=?').get(user.id, id).p;
    const letter = String.fromCharCode(65 + (pos % 26));
    const rivenPartId = modularRivenPartId(ctx, own.kind, own.parts);
    const gripClass = modularGripClass(ctx, own.kind, own.parts);
    const r = db.prepare(`INSERT INTO user_modular_config(user_id,modular_id,name,build_version,notes,template_url,position,status,tags,mod_loadout,arcane_loadout,reactor)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(user.id, id, b.name || `Config ${letter}`, b.build_version || null, b.notes || '', b.template_url || null, pos,
        ['done', 'to_build'].includes(b.status) ? b.status : 'in_progress', cleanTags(b.tags),
        cleanModLoadout(b.mod_loadout, modularSlotCategory(own.kind), null, null, user.id, null, rivenPartId), cleanArcaneLoadout(b.arcane_loadout, modularArcaneSlotsFor(own.kind), modularArcaneSlotCompat(own.kind, gripClass)), b.reactor === 0 ? 0 : 1);
    return json(res, { id: Number(r.lastInsertRowid) });
  }

  // PUT /api/modular/:id/auto-import — bouton « Mark as reviewed » du chip « Auto imported »
  // (2026-09-06, même geste explicite que routes/configs.mjs/routes/loadouts.mjs). Toujours 0.
  // Bug réel corrigé (2026-09-16, signalé « le bouton de validation en mode card ne valide pas le
  // build correctement, il reste avec le tag auto imported ») : ce bouton ne vivait QUE sur la
  // carte REPLIÉE (mode card), où le SEUL geste possible pour ce modulaire est celui-ci — il n'y a
  // aucun moyen d'agir depuis là sur le flag de CHAQUE build (`user_modular_config.is_auto_import`,
  // resté à 1), qui ne se voit que comme une petite icône sans confirm dans `cardExtra`. Un item
  // catalogue normal n'a pas ce piège (pas de flag au niveau item, seulement sur `config`) — c'est
  // spécifique à l'assemblage modulaire, qui EST l'équivalent d'un item pour ses builds. Confirmer
  // « ce modulaire » depuis la carte confirme donc aussi ses builds, cohérent avec le seul geste
  // disponible à cet endroit (jamais un silencieux depuis un save normal, toujours ce clic explicite).
  if (seg[0] === 'modular' && /^\d+$/.test(seg[1] || '') && seg[2] === 'auto-import' && method === 'PUT') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id FROM user_modular WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    db.prepare('UPDATE user_modular SET is_auto_import=0 WHERE id=?').run(id);
    db.prepare('UPDATE user_modular_config SET is_auto_import=0 WHERE modular_id=? AND user_id=?').run(id, user.id);
    return json(res, { ok: true });
  }

  // PUT /api/modular-configs/:id/auto-import — même geste, pour le build d'un modulaire.
  if (seg[0] === 'modular-configs' && seg[1] && seg[2] === 'auto-import' && method === 'PUT') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id FROM user_modular_config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    db.prepare('UPDATE user_modular_config SET is_auto_import=0 WHERE id=?').run(id);
    return json(res, { ok: true });
  }

  // PUT /api/modular-configs/:id/clear-missing — même geste que routes/configs.mjs pour le chip
  // « pas retrouvée au dernier scan », sur le build d'un modulaire.
  if (seg[0] === 'modular-configs' && seg[1] && seg[2] === 'clear-missing' && method === 'PUT') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id FROM user_modular_config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    db.prepare('UPDATE user_modular_config SET import_missing=0 WHERE id=?').run(id);
    return json(res, { ok: true });
  }

  // PUT/DELETE /api/modular/:id — éditer (name/parts/notes ; kind immuable) ou supprimer.
  if (seg[0] === 'modular' && /^\d+$/.test(seg[1] || '') && !seg[2]) {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id, kind FROM user_modular WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    if (method === 'DELETE') { db.prepare('DELETE FROM user_modular WHERE id=?').run(id); return json(res, { ok: true }); }
    if (method === 'PUT') {
      const b = await readBody(req);
      const parts = cleanModularParts(own.kind, b.parts);
      const name = ((b.name || '').trim() || MODULAR_KINDS[own.kind].label).slice(0, 80);
      db.prepare('UPDATE user_modular SET name=?, parts=?, notes=? WHERE id=?').run(name, parts, (b.notes || '').slice(0, 500), id);
      return json(res, { ok: true });
    }
  }

  // PUT /api/modular-configs/seen — efface le badge "new" (2026-09-11) de TOUS les builds d'un
  // LOT d'assemblages modulaires d'un coup — bulk `{modularIds:[...]}` (≤200, même forme que
  // PUT /api/items/seen/PUT /api/duviri/markers), pour que `wireNewBadges` (core.mjs) puisse
  // traiter les cartes modulaires de la grille Items exactement comme les cartes catalogue (clic
  // sur la carte = vu, plus au scroll depuis 2026-09-15). `openModular` (app.js) l'appelle aussi
  // avec 1 seul id à l'ouverture de la fiche — même endpoint, cas particulier d'un lot à 1 élément.
  if (seg[0] === 'modular-configs' && seg[1] === 'seen' && !seg[2] && method === 'PUT') {
    const b = await readBody(req);
    const ids = (Array.isArray(b.modularIds) ? b.modularIds : (b.modularId != null ? [b.modularId] : []))
      .map(Number).filter(Number.isInteger).slice(0, 200);
    if (!ids.length) return json(res, { ok: true, cleared: 0 });
    const own = new Set(db.prepare(`SELECT id FROM user_modular WHERE user_id=? AND id IN (${ids.map(() => '?').join(',')})`)
      .all(user.id, ...ids).map((r) => r.id));
    const upd = db.prepare('UPDATE user_modular_config SET is_new=0 WHERE user_id=? AND modular_id=? AND is_new=1');
    let n = 0;
    for (const mid of ids) { if (own.has(mid)) n += upd.run(user.id, mid).changes; }
    return json(res, { ok: true, cleared: n });
  }

  // PUT/DELETE /api/modular-configs/:id — éditer/supprimer un build de modulaire.
  if (seg[0] === 'modular-configs' && seg[1] && !seg[2]) {
    const id = +seg[1];
    const own = db.prepare('SELECT c.user_id, m.kind, m.parts FROM user_modular_config c JOIN user_modular m ON m.id=c.modular_id WHERE c.id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    if (method === 'DELETE') { db.prepare('DELETE FROM user_modular_config WHERE id=?').run(id); return json(res, { ok: true }); }
    if (method === 'PUT') {
      const b = await readBody(req);
      const rivenPartId = modularRivenPartId(ctx, own.kind, own.parts);
      const gripClass = modularGripClass(ctx, own.kind, own.parts);
      db.prepare(`UPDATE user_modular_config SET name=?, build_version=?, notes=?, template_url=?, status=?, tags=?, mod_loadout=?, arcane_loadout=?, reactor=? WHERE id=?`)
        .run(b.name || 'Config', b.build_version || null, b.notes || '', b.template_url || null,
          ['done', 'to_build'].includes(b.status) ? b.status : 'in_progress', cleanTags(b.tags),
          cleanModLoadout(b.mod_loadout, modularSlotCategory(own.kind), null, null, user.id, null, rivenPartId), cleanArcaneLoadout(b.arcane_loadout, modularArcaneSlotsFor(own.kind), modularArcaneSlotCompat(own.kind, gripClass)), b.reactor === 0 ? 0 : 1, id);
      return json(res, { ok: true });
    }
  }
}
