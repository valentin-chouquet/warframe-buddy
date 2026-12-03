// routes/duviri.mjs — suivi de collection de l'onglet Duviri (fragments, somachords, tablettes
// Zariman ramassés), authentifié. La CARTE elle-même est publique (routes/public.mjs, bare GET) ;
// ici uniquement l'état utilisateur.
//
// Clé = clé stable du marqueur `<categorie>:<id wiki>` (cf. src/duviri-map.mjs). Aucune FK vers
// le catalogue : la carte est reconstruite en entier à chaque enrich, un id numérique serait
// réattribué. Ligne présente = ramassé ; absence = pas encore. Routes scopées `user.id`.

const MAX_KEY = 64;
const MAX_BULK = 200;

// Clé plausible : `categorie:id`, caractères sûrs, bornée. Rejette tout le reste plutôt que de
// laisser grossir la table avec du bruit envoyé à la main.
const validKey = (k) => typeof k === 'string' && k.length <= MAX_KEY && /^[a-z0-9_]+:[A-Za-z0-9_-]+$/.test(k);

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody } = ctx;
  if (seg[0] !== 'duviri') return;

  // GET /api/duviri/progress — clés collectées par l'utilisateur.
  if (seg[1] === 'progress' && !seg[2] && method === 'GET') {
    const rows = db.prepare('SELECT marker_key FROM user_duviri_marker WHERE user_id=?').all(user.id);
    return json(res, { collected: rows.map((r) => r.marker_key) });
  }

  // PUT /api/duviri/marker/:key — {collected:bool}. Coché = ligne, décoché = suppression.
  if (seg[1] === 'marker' && seg[2] && !seg[3] && method === 'PUT') {
    const key = decodeURIComponent(seg[2]);
    if (!validKey(key)) return json(res, { error: 'bad_request' }, 400);
    const b = await readBody(req);
    if (b.collected) {
      db.prepare('INSERT OR IGNORE INTO user_duviri_marker(user_id,marker_key,found_at) VALUES(?,?,?)')
        .run(user.id, key, new Date().toISOString());
    } else {
      db.prepare('DELETE FROM user_duviri_marker WHERE user_id=? AND marker_key=?').run(user.id, key);
    }
    return json(res, { key, collected: !!b.collected });
  }

  // PUT /api/duviri/markers — {keys:[…], collected:bool} : coche/décoche un lot (bouton
  // « tout cocher » / « réinitialiser » d'une catégorie). Bornée à MAX_BULK clés valides.
  if (seg[1] === 'markers' && !seg[2] && method === 'PUT') {
    const b = await readBody(req);
    const keys = (Array.isArray(b.keys) ? b.keys : []).filter(validKey).slice(0, MAX_BULK);
    if (!keys.length) return json(res, { error: 'bad_request' }, 400);
    const collected = !!b.collected;
    const ins = db.prepare('INSERT OR IGNORE INTO user_duviri_marker(user_id,marker_key,found_at) VALUES(?,?,?)');
    const del = db.prepare('DELETE FROM user_duviri_marker WHERE user_id=? AND marker_key=?');
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      for (const k of keys) (collected ? ins.run(user.id, k, now) : del.run(user.id, k));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return json(res, { keys, collected });
  }
}
