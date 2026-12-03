// routes/cosmetics.mjs — onglet Acquisition → Cosmetics : catalogue COMPLET (skins/attachements
// de Warframe + tenues/visages/accessoires Operator/Drifter, cf. src/cosmetics.mjs à l'enrich)
// + possession PAR UTILISATEUR (table user_cosmetic, présence de ligne = possédé — un seul état à
// suivre, pas de « maxed » comme les mods). Authed (ex-bare GET public de routes/public.mjs,
// déplacé ici quand la possession a été ajoutée : la route devient mutante).
import { defaultCosmeticOwner, cosmeticWordKey } from '../src/cosmetics.mjs';

// Catalogue + possession de l'utilisateur donné — factorisé au cas où un futur panneau admin
// (profil joueur en lecture seule) en aurait besoin, même esprit que modsCollectionFor.
// Possession IMPLICITE des cosmétiques « Default » (2026-09-10, signalé « les cosmetics de base
// — skin standard du railjack — ne sont pas cochés comme possédés ») : `defaultCosmeticOwner`
// (src/cosmetics.mjs, PUR) dit COMMENT vérifier — `user_cosmetic` reste explicite pour tout le
// reste (l'écrasante majorité du catalogue, réellement acquis), cette possession implicite ne
// s'ajoute QUE si l'explicite est absente (jamais un doublon de logique, jamais un écrasement).
export function cosmeticsCollectionFor(ctx, userId) {
  const rows = ctx.db.prepare(`
    SELECT id,unique_name,name,kind,slot,target,acquisition_method,acquisition_note,description,image_name,wiki_url,introduced
    FROM cosmetic ORDER BY kind, name COLLATE NOCASE`).all();
  const owned = new Set(ctx.db.prepare('SELECT cosmetic_id FROM user_cosmetic WHERE user_id=?')
    .all(userId).map((r) => r.cosmetic_id));
  // Badge "new" (2026-09-11) : uniquement sur la possession EXPLICITE (jamais sur les "Default"
  // possédés implicitement ci-dessous — rien n'a jamais été "importé" pour ceux-là).
  const newIds = new Set(ctx.db.prepare('SELECT cosmetic_id FROM user_cosmetic WHERE user_id=? AND is_new=1')
    .all(userId).map((r) => r.cosmetic_id));
  // Les 2 index ci-dessous ne coûtent une requête chacun QUE s'ils sont réellement consultés
  // (fermeture paresseuse) — la plupart des comptes n'ont de toute façon que quelques dizaines de
  // cosmétiques « Default » à vérifier sur ~4400+ lignes au total, jamais un coût par ligne.
  let itemWords = null;
  const ownedItemWords = () => {
    if (itemWords) return itemWords;
    itemWords = new Set();
    const itemRows = ctx.db.prepare(
      "SELECT i.name FROM item i JOIN user_item u ON u.item_id=i.id WHERE u.user_id=? AND u.owned=1 AND i.category IN ('Sentinel','Archwing','Necramech')",
    ).all(userId);
    for (const r of itemRows) itemWords.add(cosmeticWordKey(r.name));
    return itemWords;
  };
  let speciesSet = null;
  const ownedSpecies = () => {
    if (speciesSet) return speciesSet;
    speciesSet = new Set();
    const petRows = ctx.db.prepare(
      "SELECT i.name FROM item i JOIN user_item u ON u.item_id=i.id WHERE u.user_id=? AND u.owned=1 AND i.category='Pet'",
    ).all(userId);
    for (const r of petRows) for (const sp of ['Kubrow', 'Kavat', 'Predasite', 'Vulpaphyla']) if (r.name.includes(sp)) speciesSet.add(sp);
    return speciesSet;
  };
  return {
    cosmetics: rows.map((c) => {
      if (owned.has(c.id)) return { ...c, owned: true, is_new: newIds.has(c.id) };
      const impl = defaultCosmeticOwner(c.kind, c.name, c.unique_name, c.target);
      if (impl) {
        if (impl.mode === 'always') return { ...c, owned: true, is_new: false };
        if (impl.mode === 'item') return { ...c, owned: ownedItemWords().has(impl.words), is_new: false };
        if (impl.mode === 'species') return { ...c, owned: ownedSpecies().has(impl.species), is_new: false };
      }
      return { ...c, owned: false, is_new: false };
    }),
  };
}

// Marque "vu" (retire le badge "new") un lot de cosmétiques — bulk, même esprit que
// PUT /api/duviri/markers (≤200 par appel). Body { ids:[...] }, scopé user.id.
function markCosmeticsSeen(ctx, userId, ids) {
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger).slice(0, 200);
  if (!list.length) return 0;
  const upd = ctx.db.prepare('UPDATE user_cosmetic SET is_new=0 WHERE user_id=? AND cosmetic_id=? AND is_new=1');
  let n = 0;
  for (const id of list) n += upd.run(userId, id).changes;
  return n;
}

export async function handle(ctx, req, res, seg, method, url, user) {
  const { db, json, readBody } = ctx;
  if (seg[0] !== 'cosmetics') return;

  // GET /api/cosmetics — catalogue complet + possession de l'utilisateur courant.
  if (!seg[1] && method === 'GET') {
    return json(res, cosmeticsCollectionFor(ctx, user.id));
  }

  // PUT /api/cosmetics/seen — efface le badge "new" sur un lot de cosmétiques (cf. wireNewBadges,
  // core.mjs). Body { ids:[...] }, scopé user.id, silencieux (ne fait rien sur un id inconnu).
  if (seg[1] === 'seen' && !seg[2] && method === 'PUT') {
    const b = await readBody(req);
    return json(res, { ok: true, cleared: markCosmeticsSeen(ctx, user.id, b.ids) });
  }

  // PUT /api/cosmetics/:id — bascule la possession. Body { owned:boolean }. Scopé user.id.
  if (seg[1] && /^\d+$/.test(seg[1]) && method === 'PUT') {
    const id = +seg[1];
    if (!db.prepare('SELECT 1 FROM cosmetic WHERE id=?').get(id)) return json(res, { error: 'not found' }, 404);
    const b = await readBody(req);
    const owned = !!b.owned;
    if (owned) {
      db.prepare('INSERT OR IGNORE INTO user_cosmetic(user_id,cosmetic_id) VALUES(?,?)').run(user.id, id);
    } else {
      db.prepare('DELETE FROM user_cosmetic WHERE user_id=? AND cosmetic_id=?').run(user.id, id);
    }
    return json(res, { owned });
  }
}
