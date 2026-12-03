// routes/home.mjs — page d'accueil agrégée de l'utilisateur courant : /api/home.
// Lecture seule : ne fait qu'agréger l'existant (possession par slot, totaux, builds
// favoris épinglés, snapshot du board Goals). Aucune écriture. Session requise (barrière server.mjs).

export async function handle(ctx, req, res, seg, method, url, user, mainlineMajor) {
  const { json, db, isUpToDate, resolveModular, MODULAR_KINDS, getVersions, EXCALIBUR_PRIME_UNAME, excaliburPrimeHidden } = ctx;
  if (seg[0] !== 'home' || method !== 'GET') return;
  const uid = user.id;
  // Pastilles "New" des menus/onglets (2026-09-12, demandé) : présence SEULE d'au moins une carte
  // `is_new` par domaine (cf. .badge-new/wireNewBadges) — read-only, jamais un compteur exact
  // (une seule requête EXISTS par domaine, pas un COUNT). Regroupé ici (agrégateur cross-domaine
  // déjà établi pour Home) plutôt qu'éclaté dans chaque routes/*.mjs propriétaire de sa table.
  if (seg[1] === 'new-badges') {
    const exists = (sql) => !!db.prepare(sql).get(uid);
    // Items = grille catalogue (items possédés fraîchement + builds neufs) ET assemblages
    // modulaires (leurs configs partagent la MÊME grille "All" côté front, cf. wireNewBadges
    // {item,modular} sur #catalog) — un seul signal pour le sous-onglet Items/onglet Arsenal.
    const items = exists('SELECT 1 FROM user_item WHERE user_id=? AND is_new=1')
      || exists('SELECT 1 FROM config WHERE user_id=? AND is_new=1')
      || exists('SELECT 1 FROM user_modular_config WHERE user_id=? AND is_new=1');
    const cosmetics = exists('SELECT 1 FROM user_cosmetic WHERE user_id=? AND is_new=1');
    const glyphs = exists('SELECT 1 FROM user_glyph WHERE user_id=? AND is_new=1')
      || exists('SELECT 1 FROM user_honorific WHERE user_id=? AND is_new=1');
    return json(res, { items, cosmetics, glyphs });
  }
  const version = (getVersions().latest || {}).version || null;
  // Excalibur Prime masqué (préférence perso, cf. onglet Profil) : exclu du slot Warframe ET
  // des totaux globaux, comme s'il n'existait pas dans le catalogue de cet utilisateur.
  const hideExcal = excaliburPrimeHidden(uid);
  const excalClause = hideExcal ? "AND i.unique_name != '" + EXCALIBUR_PRIME_UNAME + "'" : '';

  // Possession par slot d'arsenal (exclut les exaltées : accordées par une frame, pas suivies à part).
  const SLOT_ORDER = ['Warframe', 'Weapon', 'Companion', 'Archwing', 'Necramech'];
  const catRows = db.prepare(`
    SELECT i.slot AS slot, COUNT(*) AS total, SUM(CASE WHEN u.owned=1 THEN 1 ELSE 0 END) AS owned
    FROM item i LEFT JOIN user_item u ON u.item_id=i.id AND u.user_id=?
    WHERE i.category != 'Exalted' AND i.slot IS NOT NULL ${excalClause}
    GROUP BY i.slot`).all(uid);
  const catMap = new Map(catRows.map((r) => [r.slot, { slot: r.slot, total: r.total, owned: r.owned || 0 }]));
  const categories = SLOT_ORDER.filter((s) => catMap.has(s)).map((s) => catMap.get(s))
    .concat(catRows.filter((r) => !SLOT_ORDER.includes(r.slot)).map((r) => ({ slot: r.slot, total: r.total, owned: r.owned || 0 })));

  const one = (sql, ...a) => db.prepare(sql).get(uid, ...a).c;
  const stats = {
    items: db.prepare(`SELECT COUNT(*) c FROM item i WHERE 1=1 ${excalClause}`).get().c,
    owned: one(`SELECT COUNT(*) c FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.owned=1 ${excalClause}`),
    masteryOwned: db.prepare('SELECT COALESCE(SUM(i.mastery_req),0) c FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.owned=1').get(uid).c,
    configs: one('SELECT COUNT(*) c FROM config WHERE user_id=?'),
    configsWip: one("SELECT COUNT(*) c FROM config WHERE user_id=? AND (status='in_progress' OR status IS NULL)"),
    configsToBuild: one("SELECT COUNT(*) c FROM config WHERE user_id=? AND status='to_build'"),
    configsDone: one("SELECT COUNT(*) c FROM config WHERE user_id=? AND status='done'"),
    helminthOwned: one('SELECT COUNT(*) c FROM user_helminth WHERE user_id=? AND owned=1'),
    modular: one('SELECT COUNT(*) c FROM user_modular WHERE user_id=?'),
    incarnonTotal: db.prepare('SELECT COUNT(*) c FROM item WHERE is_incarnon=1').get().c,
    incarnonOwned: one('SELECT COUNT(*) c FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.owned=1 AND i.is_incarnon=1'),
    incarnonUnlocked: one('SELECT COUNT(*) c FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.incarnon=1 AND i.is_incarnon=1'),
  };

  // Builds favoris (épinglés). Item + modulaire, forme commune pour la grille d'accueil.
  const favItems = db.prepare(`
    SELECT c.id, c.name, c.status, c.build_version, c.notes, c.template_url, c.item_id,
           i.name AS item_name, i.image_name, i.is_prime, i.slot, i.category, i.mastery_req
    FROM config c JOIN item i ON i.id=c.item_id
    WHERE c.user_id=? AND c.is_favorite=1
    ORDER BY i.base_name COLLATE NOCASE, c.position, c.id`).all(uid).map((c) => ({
      kind: 'item', config_id: c.id, item_id: c.item_id, config_name: c.name,
      status: c.status || 'in_progress', build_version: c.build_version, notes: c.notes || '',
      template_url: c.template_url || null, name: c.item_name, image_name: c.image_name,
      is_prime: !!c.is_prime, slot: c.slot, category: c.category, mastery_req: c.mastery_req,
      up_to_date: isUpToDate(c.build_version, mainlineMajor),
    }));
  const favMod = db.prepare(`
    SELECT mc.id, mc.name, mc.status, mc.build_version, mc.notes, mc.template_url,
           m.id AS modular_id, m.kind, m.name AS modular_name, m.parts
    FROM user_modular_config mc JOIN user_modular m ON m.id=mc.modular_id
    WHERE mc.user_id=? AND mc.is_favorite=1
    ORDER BY mc.position, mc.id`).all(uid).map((mc) => {
      const r = resolveModular({ id: mc.modular_id, kind: mc.kind, name: mc.modular_name, parts: mc.parts });
      return {
        kind: 'modular', config_id: mc.id, modular_id: mc.modular_id, config_name: mc.name,
        status: mc.status || 'in_progress', build_version: mc.build_version, notes: mc.notes || '',
        template_url: mc.template_url || null, name: mc.modular_name,
        image_name: r.image_name, is_prime: false, slot: 'Modular',
        category: (MODULAR_KINDS[mc.kind] || {}).label || mc.kind,
        up_to_date: isUpToDate(mc.build_version, mainlineMajor),
      };
    });
  const favorites = [...favItems, ...favMod];

  // Snapshot du board Goals : compteurs + les objectifs en cours (les plus prioritaires).
  const goalCounts = { todo: 0, in_progress: 0, done: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM user_goal WHERE user_id=? GROUP BY status').all(uid))
    if (goalCounts[r.status] != null) goalCounts[r.status] = r.c;
  const goalsActive = db.prepare(`
    SELECT id, title, priority, horizon FROM user_goal
    WHERE user_id=? AND status='in_progress' ORDER BY priority DESC, position, id LIMIT 6`).all(uid);

  return json(res, { mainlineMajor, version, stats, categories, favorites, goals: { counts: goalCounts, active: goalsActive } });
}
