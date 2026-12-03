// routes/helminth.mjs — subsomption Helminth : /api/helminth (liste + état), /api/helminth/:id
// (toggle possédé + aptitude choisie), /api/helminth-innate/:key (capacités innées),
// /api/helminth-owned (aptitudes disponibles pour les menus de config).

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, safeJson, HELMINTH_INNATE, INNATE_BY_KEY } = ctx;

  // GET /api/helminth — Warframes subsumables + abilities + état perso
  if (seg[0] === 'helminth' && !seg[1] && method === 'GET') {
    const rows = db.prepare(`
      SELECT i.id, i.name, i.base_name, i.image_name, i.subsumed_ability, i.abilities,
             COALESCE(h.owned,0) AS owned, h.chosen_ability
      FROM item i LEFT JOIN user_helminth h ON h.item_id=i.id AND h.user_id=?
      WHERE i.is_subsumable=1 AND i.slot != 'Necramech' ORDER BY i.base_name COLLATE NOCASE`).all(user.id);
    // Capacités innées du Helminth (catalogue statique, hors `item`) + état perso.
    const ownedInnate = new Set(
      db.prepare('SELECT ability_key FROM user_helminth_innate WHERE user_id=? AND owned=1').all(user.id).map((r) => r.ability_key)
    );
    return json(res, {
      abilities: rows.map((r) => {
        const chosenName = r.chosen_ability || r.subsumed_ability || null;
        const allAbilities = safeJson(r.abilities) || [];
        const chosenLower = chosenName?.toLowerCase();
        const abilityDef = allAbilities.find((a) => a.name.toLowerCase() === chosenLower) || null;
        return {
          id: r.id, name: r.name, base_name: r.base_name, image_name: r.image_name,
          owned: !!r.owned,
          chosen_ability: chosenName,
          ability_list: allAbilities.length ? allAbilities : null,
          ability_data: abilityDef ? { description: abilityDef.description, imageName: abilityDef.imageName } : null,
        };
      }),
      innate: HELMINTH_INNATE.map((a) => ({
        key: a.key, name: a.name, image_name: a.image, description: a.description, owned: ownedInnate.has(a.key),
      })),
    });
  }

  // PUT /api/helminth/:itemId  {owned, chosen_ability}
  if (seg[0] === 'helminth' && seg[1] && method === 'PUT') {
    const id = +seg[1];
    const b = await readBody(req);
    const cur = db.prepare('SELECT owned,chosen_ability FROM user_helminth WHERE user_id=? AND item_id=?').get(user.id, id) || { owned: 0, chosen_ability: null };
    let owned = b.owned !== undefined ? (b.owned ? 1 : 0) : cur.owned;
    const ability = b.chosen_ability !== undefined ? (b.chosen_ability || null) : cur.chosen_ability;
    if (ability && b.owned === undefined) owned = 1; // choisir une aptitude implique de l'avoir subsumée
    db.prepare(`INSERT INTO user_helminth(user_id,item_id,owned,chosen_ability) VALUES(?,?,?,?)
      ON CONFLICT(user_id,item_id) DO UPDATE SET owned=excluded.owned, chosen_ability=excluded.chosen_ability`)
      .run(user.id, id, owned, ability);
    return json(res, { ok: true });
  }

  // PUT /api/helminth-innate/:key  {owned} — débloquer/verrouiller une capacité innée
  if (seg[0] === 'helminth-innate' && seg[1] && method === 'PUT') {
    const key = seg[1];
    if (!INNATE_BY_KEY.has(key)) return json(res, { error: 'unknown ability' }, 404);
    const b = await readBody(req);
    const owned = b.owned ? 1 : 0;
    db.prepare(`INSERT INTO user_helminth_innate(user_id,ability_key,owned) VALUES(?,?,?)
      ON CONFLICT(user_id,ability_key) DO UPDATE SET owned=excluded.owned`).run(user.id, key, owned);
    return json(res, { ok: true });
  }

  // GET /api/helminth-owned — aptitudes possédées (pour le picker Helminth de configCard).
  // image_name/description résolus ici (icône de l'aptitude dans la frame donneuse) pour que le
  // picker + la tuile "aptitude remplacée" affichent l'icône sans round-trip supplémentaire.
  if (seg[0] === 'helminth-owned' && method === 'GET') {
    const rows = db.prepare(`
      SELECT i.id, i.name, i.subsumed_ability, i.abilities, h.chosen_ability
      FROM item i JOIN user_helminth h ON h.item_id=i.id AND h.user_id=?
      WHERE h.owned=1 ORDER BY i.base_name COLLATE NOCASE`).all(user.id);
    // Innées débloquées : id vide (pas un item) → la config les stocke avec helminth_id=NULL.
    const ownedInnate = new Set(
      db.prepare('SELECT ability_key FROM user_helminth_innate WHERE user_id=? AND owned=1').all(user.id).map((r) => r.ability_key)
    );
    return json(res, {
      abilities: rows.map((r) => {
        const abilityName = r.chosen_ability || r.subsumed_ability || r.name;
        const def = (safeJson(r.abilities) || []).find((a) => a.name && a.name.toLowerCase() === abilityName.toLowerCase());
        return { id: r.id, name: r.name, ability: abilityName, image_name: def?.imageName || null, description: def?.description || null };
      }),
      innate: HELMINTH_INNATE.filter((a) => ownedInnate.has(a.key)).map((a) => ({ id: '', name: 'Helminth', ability: a.name, innate: true, image_name: a.image, description: a.description })),
    });
  }
}
