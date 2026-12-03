// routes/configs.mjs — /api/configs/:id (PUT/DELETE) : édition/suppression d'un build d'item.
// La création passe par /api/items/:id/configs (routes/catalog.mjs). Propriété vérifiée.

import { randomBytes } from 'node:crypto';

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, safeJsonArr, cleanShards, cleanTags, cleanIncarnonPerks, cleanModLoadout, cleanArcaneLoadout, itemArcaneSlots, itemArcaneSlotCompat } = ctx;

  // POST/DELETE /api/configs/:id/share — créer (idempotent) ou révoquer le lien de partage.
  if (seg[0] === 'configs' && seg[1] && seg[2] === 'share') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id, share_token FROM config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    if (method === 'DELETE') { db.prepare('UPDATE config SET share_token=NULL WHERE id=?').run(id); return json(res, { ok: true }); }
    if (method === 'POST') {
      const token = own.share_token || randomBytes(16).toString('hex');
      if (!own.share_token) db.prepare('UPDATE config SET share_token=? WHERE id=?').run(token, id);
      return json(res, { token });
    }
  }

  // PUT /api/configs/:id/favorite — épingle/retire le build de la page d'accueil.
  if (seg[0] === 'configs' && seg[1] && seg[2] === 'favorite' && method === 'PUT') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id FROM config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    const b = await readBody(req);
    db.prepare('UPDATE config SET is_favorite=? WHERE id=?').run(b.favorite ? 1 : 0, id);
    return json(res, { ok: true });
  }

  // PUT /api/configs/:id/auto-import — bouton « Mark as reviewed » du chip « Auto imported »
  // (2026-09-05, demandé) : geste EXPLICITE de l'utilisateur, un clic dédié plutôt qu'un effacement
  // automatique à la moindre sauvegarde (1ʳe version de ce fix, revenue en arrière sur demande —
  // trop silencieux, le chip pouvait disparaître sans que l'utilisateur ait vraiment "confirmé"
  // avoir revu le build). Toujours 0 (aucun scénario ne re-pose le flag depuis l'UI).
  if (seg[0] === 'configs' && seg[1] && seg[2] === 'auto-import' && method === 'PUT') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id FROM config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    db.prepare('UPDATE config SET is_auto_import=0 WHERE id=?').run(id);
    return json(res, { ok: true });
  }

  // PUT /api/configs/:id/clear-missing — geste EXPLICITE « j'ai vu, garde-la quand même » sur le
  // chip « pas retrouvée au dernier scan » (2026-09-10, demandé — cf. `reconcileImportedConfigs`
  // pour le pourquoi du signal). Même patron que /auto-import ci-dessus : jamais une suppression,
  // juste efface le signal SANS toucher aux données ; re-posé automatiquement par le PROCHAIN scan
  // si la config manque toujours — ce clic n'empêche pas un futur scan de re-signaler, il dit
  // seulement « je le sais déjà, arrête de me le redemander pour l'instant ».
  if (seg[0] === 'configs' && seg[1] && seg[2] === 'clear-missing' && method === 'PUT') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id FROM config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    db.prepare('UPDATE config SET import_missing=0 WHERE id=?').run(id);
    return json(res, { ok: true });
  }

  // PUT/DELETE /api/configs/:id  (vérifie l'appartenance)
  if (seg[0] === 'configs' && seg[1] && !seg[2]) {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id, item_id FROM config WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    if (method === 'DELETE') { db.prepare('DELETE FROM config WHERE id=?').run(id); return json(res, { ok: true }); }
    if (method === 'PUT') {
      const b = await readBody(req);
      const itemRow = db.prepare('SELECT name, category, type, incarnon_perks FROM item WHERE id=?').get(own.item_id) || {};
      const incCat = safeJsonArr(itemRow.incarnon_perks);
      // helminth_slot : index 0..3 dans item.abilities (choix joueur de l'aptitude remplacée) —
      // borné ici (jamais confiance en un index arbitraire venu du client, esprit cleanShards).
      const helmSlot = (b.has_helminth && Number.isInteger(b.helminth_slot) && b.helminth_slot >= 0 && b.helminth_slot <= 3) ? b.helminth_slot : null;
      // Helminth de la forme JUMELLE (Sirius & Orion) : même validation, colonnes séparées — pas
      // partagé avec la forme principale, chaque forme a ses propres aptitudes à remplacer.
      const altHelmSlot = (b.alt_has_helminth && Number.isInteger(b.alt_helminth_slot) && b.alt_helminth_slot >= 0 && b.alt_helminth_slot <= 3) ? b.alt_helminth_slot : null;
      // `is_auto_import` NE se remet PLUS à 0 ici (1ʳᵉ version de ce fix, revenue en arrière —
      // cf. PUT /api/configs/:id/auto-import ci-dessus, geste explicite demandé à la place).
      db.prepare(`UPDATE config SET name=?, build_version=?, notes=?, has_helminth=?, helminth_id=?, helminth_ability=?, helminth_slot=?, alt_has_helminth=?, alt_helminth_id=?, alt_helminth_ability=?, alt_helminth_slot=?, template_url=?, status=?, archon_shards=?, tags=?, incarnon_perks=?, mod_loadout=?, arcane_loadout=?, reactor=?, alt_mod_loadout=?, alt_arcane_loadout=?, alt_reactor=?, alt_form=? WHERE id=?`)
        .run(b.name || 'Config', b.build_version || null, b.notes || '', b.has_helminth ? 1 : 0,
          b.helminth_id || null, b.helminth_ability || null, helmSlot,
          b.alt_has_helminth ? 1 : 0, b.alt_helminth_id || null, b.alt_helminth_ability || null, altHelmSlot,
          b.template_url || null,
          ['done', 'to_build'].includes(b.status) ? b.status : 'in_progress', cleanShards(b.archon_shards), cleanTags(b.tags), cleanIncarnonPerks(b.incarnon_perks, incCat),
          cleanModLoadout(b.mod_loadout, itemRow.category || null, itemRow.type || null, itemRow.name || null, user.id, own.item_id), cleanArcaneLoadout(b.arcane_loadout, itemArcaneSlots(own.item_id), itemArcaneSlotCompat(own.item_id)), b.reactor === 0 ? 0 : 1,
          // Build (mods/arcanes/réacteur) de la forme JUMELLE : à part entière, pas partagé.
          cleanModLoadout(b.alt_mod_loadout, itemRow.category || null, itemRow.type || null, itemRow.name || null, user.id, own.item_id), cleanArcaneLoadout(b.alt_arcane_loadout, itemArcaneSlots(own.item_id), itemArcaneSlotCompat(own.item_id)), b.alt_reactor === 0 ? 0 : 1,
          b.alt_form ? 1 : 0, id);
      return json(res, { ok: true });
    }
  }
}
