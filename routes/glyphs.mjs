// routes/glyphs.mjs — onglet Acquisition → Glyphs & Honoria (2026-08-31, demandé « rajoutes moi
// un onglet à côté de cosmetics avec les glyphs et les honoria »). 2 catalogues DISTINCTS
// (tables séparées `glyph`/`honorific`, cf. src/db.mjs — formes trop différentes pour une table
// commune : un glyph a une image, un honorific a une position préfixe/suffixe et jamais d'image)
// regroupés dans UN SEUL onglet côté front, même esprit que Cosmetics (Family Warframe/Operator
// dans une seule page) — `GET /api/glyphs` renvoie les DEUX collections d'un coup (1 fetch pour
// toute la page), chacune avec sa propre possession par utilisateur (`user_glyph`/`user_honorific`,
// présence de ligne = possédé, même patron que `user_cosmetic`).

export function glyphsCollectionFor(ctx, userId) {
  const rows = ctx.db.prepare(
    'SELECT id,unique_name,name,category,image_name FROM glyph ORDER BY category, name COLLATE NOCASE').all();
  const owned = new Map(ctx.db.prepare('SELECT glyph_id,is_new FROM user_glyph WHERE user_id=?')
    .all(userId).map((r) => [r.glyph_id, !!r.is_new]));
  return rows.map((g) => ({ ...g, owned: owned.has(g.id), is_new: owned.get(g.id) || false }));
}
export function honorificsCollectionFor(ctx, userId) {
  const rows = ctx.db.prepare(
    'SELECT id,unique_name,name,position,category,requirement FROM honorific ORDER BY category, name COLLATE NOCASE').all();
  const owned = new Map(ctx.db.prepare('SELECT honorific_id,is_new FROM user_honorific WHERE user_id=?')
    .all(userId).map((r) => [r.honorific_id, !!r.is_new]));
  return rows.map((h) => ({ ...h, owned: owned.has(h.id), is_new: owned.get(h.id) || false }));
}

// Marque "vu" (retire le badge "new") un lot de glyphs/honorifics — bulk ≤200, même esprit que
// PUT /api/duviri/markers et markCosmeticsSeen (routes/cosmetics.mjs).
function markSeen(ctx, table, col, userId, ids) {
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger).slice(0, 200);
  if (!list.length) return 0;
  const upd = ctx.db.prepare(`UPDATE ${table} SET is_new=0 WHERE user_id=? AND ${col}=? AND is_new=1`);
  let n = 0;
  for (const id of list) n += upd.run(userId, id).changes;
  return n;
}

export async function handle(ctx, req, res, seg, method, url, user) {
  const { db, json, readBody } = ctx;
  if (seg[0] !== 'glyphs' && seg[0] !== 'honorifics') return;

  // GET /api/glyphs — les DEUX catalogues + possession de l'utilisateur courant.
  if (seg[0] === 'glyphs' && !seg[1] && method === 'GET') {
    return json(res, {
      glyphs: glyphsCollectionFor(ctx, user.id),
      honorifics: honorificsCollectionFor(ctx, user.id),
    });
  }

  // PUT /api/glyphs/seen — efface le badge "new" sur un lot de glyphs. Body { ids:[...] }.
  if (seg[0] === 'glyphs' && seg[1] === 'seen' && !seg[2] && method === 'PUT') {
    const b = await readBody(req);
    return json(res, { ok: true, cleared: markSeen(ctx, 'user_glyph', 'glyph_id', user.id, b.ids) });
  }

  // PUT /api/glyphs/:id — bascule la possession d'un glyph. Body { owned:boolean }.
  if (seg[0] === 'glyphs' && seg[1] && /^\d+$/.test(seg[1]) && method === 'PUT') {
    const id = +seg[1];
    if (!db.prepare('SELECT 1 FROM glyph WHERE id=?').get(id)) return json(res, { error: 'not found' }, 404);
    const b = await readBody(req);
    const owned = !!b.owned;
    if (owned) db.prepare('INSERT OR IGNORE INTO user_glyph(user_id,glyph_id) VALUES(?,?)').run(user.id, id);
    else db.prepare('DELETE FROM user_glyph WHERE user_id=? AND glyph_id=?').run(user.id, id);
    return json(res, { owned });
  }

  // PUT /api/honorifics/seen — efface le badge "new" sur un lot d'honorifics. Body { ids:[...] }.
  if (seg[0] === 'honorifics' && seg[1] === 'seen' && !seg[2] && method === 'PUT') {
    const b = await readBody(req);
    return json(res, { ok: true, cleared: markSeen(ctx, 'user_honorific', 'honorific_id', user.id, b.ids) });
  }

  // PUT /api/honorifics/:id — bascule la possession d'un honorific. Body { owned:boolean }.
  if (seg[0] === 'honorifics' && seg[1] && /^\d+$/.test(seg[1]) && method === 'PUT') {
    const id = +seg[1];
    if (!db.prepare('SELECT 1 FROM honorific WHERE id=?').get(id)) return json(res, { error: 'not found' }, 404);
    const b = await readBody(req);
    const owned = !!b.owned;
    if (owned) db.prepare('INSERT OR IGNORE INTO user_honorific(user_id,honorific_id) VALUES(?,?)').run(user.id, id);
    else db.prepare('DELETE FROM user_honorific WHERE user_id=? AND honorific_id=?').run(user.id, id);
    return json(res, { owned });
  }
}
