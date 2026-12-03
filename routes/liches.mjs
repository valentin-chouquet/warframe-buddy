// routes/liches.mjs — onglet Liches : catalogue de TOUTES les armes de Lich (Kuva Lich /
// Sisters of Parvos "Tenet" / Coda Lich), avec possession + bonus Valence (élément+%, 25-60%)
// de l'utilisateur. Lecture seule ici (GET /api/liches) : la possession et le bonus restent
// mutés par les routes déjà existantes et déjà scopées user.id (PUT /api/items/:id/ownership
// et PUT /api/items/:id/kuva-bonus, routes/catalog.mjs — les mêmes que le build creator,
// cf. #mKuvaBonus/app.js) pour ne pas dupliquer la logique de possession/validation du bonus.
export function handle(ctx, req, res, seg, method, url, user) {
  const { db, json, isKuvaTenetCoda, KUVA_BONUS_MAX_PCT, KUVA_BONUS_MIN_PCT } = ctx;
  if (seg[0] !== 'liches') return;

  // GET /api/liches — les 3 armes de Lich sont toutes nommées `<Kuva|Tenet|Coda> <base>`
  // (cf. isKuvaTenetCoda) : filtre SQL large par préfixe puis re-vérifié par la même fonction
  // que le reste de l'app (source unique de vérité sur ce qui compte comme arme de Lich).
  if (!seg[1] && method === 'GET') {
    const rows = db.prepare(`
      SELECT i.id, i.name, i.category, i.image_name,
             COALESCE(u.owned,0) AS owned, u.kuva_bonus_element, u.kuva_bonus_pct
      FROM item i LEFT JOIN user_item u ON u.item_id=i.id AND u.user_id=?
      WHERE i.name LIKE 'Kuva %' OR i.name LIKE 'Tenet %' OR i.name LIKE 'Coda %'
      ORDER BY i.name COLLATE NOCASE
    `).all(user.id);
    const factionOf = (name) => (name.startsWith('Kuva') ? 'kuva' : name.startsWith('Tenet') ? 'sister' : 'coda');
    const items = rows.filter((r) => isKuvaTenetCoda(r.name)).map((r) => ({
      id: r.id, name: r.name, category: r.category, image_name: r.image_name,
      owned: !!r.owned, kuva_bonus_element: r.kuva_bonus_element || null, kuva_bonus_pct: r.kuva_bonus_pct ?? null,
      faction: factionOf(r.name),
    }));
    return json(res, { items, maxPct: KUVA_BONUS_MAX_PCT, minPct: KUVA_BONUS_MIN_PCT });
  }
}
