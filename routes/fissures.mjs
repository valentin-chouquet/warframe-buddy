// routes/fissures.mjs — préférences de Fissures Void PAR NŒUD (favori/masqué/tags), authentifiées.
// La LISTE des fissures est publique (routes/public.mjs) ; ici uniquement l'état utilisateur.
// Clé = SolNode…/CrewBattleNode… (stable ; l'instance de fissure rote mais pas le nœud).
// Routes mutantes scopées user.id.
//
// Regroupe aussi la seule route mutante de Prime Resurgence (3e sous-onglet de Fissures, cf.
// CLAUDE.md/docs/features.md) : la coche Owned des items « autre » de la rotation (ship decos/
// bundles sans catalogue, cf. src/prime-resurgence.mjs) — même domaine, même fichier.

const MAX_TAGS = 8;
const MAX_TAG_LEN = 24;

// Nettoie une liste de tags : chaînes non vides, tronquées, dédupliquées, bornées.
function cleanTags(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const t of raw) {
    if (typeof t !== 'string') continue;
    const s = t.trim().slice(0, MAX_TAG_LEN);
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, safeJsonArr } = ctx;

  // GET /api/fissures/prefs — toutes les préférences de l'utilisateur, indexées par nœud.
  if (seg[0] === 'fissures' && seg[1] === 'prefs' && !seg[2] && method === 'GET') {
    const rows = db.prepare('SELECT node, is_favorite, is_hidden, tags FROM user_fissure_pref WHERE user_id=?').all(user.id);
    const prefs = {};
    for (const r of rows) {
      prefs[r.node] = {
        favorite: !!r.is_favorite,
        hidden: !!r.is_hidden,
        tags: safeJsonArr(r.tags),
      };
    }
    return json(res, { prefs });
  }

  // PUT /api/fissures/pref/:node — upsert {favorite?,hidden?,tags?}. Clés absentes préservées.
  // Une préférence entièrement neutre (rien de coché, aucun tag) est supprimée (ligne = du bruit).
  if (seg[0] === 'fissures' && seg[1] === 'pref' && seg[2] && !seg[3] && method === 'PUT') {
    const node = decodeURIComponent(seg[2]).slice(0, 64);
    if (!node) return json(res, { error: 'bad_request' }, 400);
    const b = await readBody(req);
    const cur = db.prepare('SELECT is_favorite, is_hidden, tags FROM user_fissure_pref WHERE user_id=? AND node=?').get(user.id, node);
    const favorite = 'favorite' in b ? (b.favorite ? 1 : 0) : (cur ? cur.is_favorite : 0);
    const hidden = 'hidden' in b ? (b.hidden ? 1 : 0) : (cur ? cur.is_hidden : 0);
    const tags = 'tags' in b ? cleanTags(b.tags) : (cur ? safeJsonArr(cur.tags) : []);

    if (!favorite && !hidden && tags.length === 0) {
      db.prepare('DELETE FROM user_fissure_pref WHERE user_id=? AND node=?').run(user.id, node);
      return json(res, { pref: { favorite: false, hidden: false, tags: [] } });
    }
    db.prepare(`INSERT INTO user_fissure_pref(user_id,node,is_favorite,is_hidden,tags) VALUES(?,?,?,?,?)
      ON CONFLICT(user_id,node) DO UPDATE SET is_favorite=excluded.is_favorite, is_hidden=excluded.is_hidden, tags=excluded.tags`)
      .run(user.id, node, favorite, hidden, JSON.stringify(tags));
    return json(res, { pref: { favorite: !!favorite, hidden: !!hidden, tags } });
  }

  // PUT /api/resurgence/item/:key — coche Owned d'un item « autre » de la rotation en cours
  // (ship deco/bundle jamais catalogué : pas d'id `item`/`cosmetic` à référencer, cf.
  // src/prime-resurgence.mjs otherItemKey). Body {owned}. Présence de ligne = possédé, comme
  // user_cosmetic — pas de colonne à mettre à jour, juste insérer/retirer la ligne.
  if (seg[0] === 'resurgence' && seg[1] === 'item' && seg[2] && !seg[3] && method === 'PUT') {
    const key = decodeURIComponent(seg[2]).slice(0, 80);
    if (!key) return json(res, { error: 'bad_request' }, 400);
    const b = await readBody(req);
    if (b.owned) {
      db.prepare('INSERT OR IGNORE INTO user_resurgence_item(user_id,item_key) VALUES(?,?)').run(user.id, key);
    } else {
      db.prepare('DELETE FROM user_resurgence_item WHERE user_id=? AND item_key=?').run(user.id, key);
    }
    return json(res, { ok: true, owned: !!b.owned });
  }
}
