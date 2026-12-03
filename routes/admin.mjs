// routes/admin.mjs — panneau admin (réservé is_admin) : /api/admin/users(/:id(/password)),
// /api/admin/reimport, /api/admin/market(/refresh). Le verrou de réimport (un seul à la fois) est
// porté par ctx.reimport ; celui des prix warframe.market par server.mjs (`startMarketRefresh`).

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, isAdmin, getUserById, deleteUser, setPassword, reimport, startReimport, getMarketPrices, startMarketRefresh } = ctx;

  if (seg[0] === 'admin') {
    if (!isAdmin(user)) return json(res, { error: 'Access restricted to administrator.' }, 403);

    // GET /api/admin/users — liste des comptes + quelques stats
    if (seg[1] === 'users' && !seg[2] && method === 'GET') {
      const rows = db.prepare(`
        SELECT u.id, u.username, u.created_at, u.is_admin,
               (SELECT COUNT(*) FROM user_item ui WHERE ui.user_id=u.id AND ui.owned=1) AS owned,
               (SELECT COUNT(*) FROM config c WHERE c.user_id=u.id) AS configs
        FROM app_user u ORDER BY u.id`).all();
      return json(res, { users: rows.map((r) => ({ ...r, isSelf: r.id === user.id, isAdmin: isAdmin(r) })) });
    }

    // DELETE /api/admin/users/:id — supprimer un compte (jamais le sien)
    if (seg[1] === 'users' && seg[2] && !seg[3] && method === 'DELETE') {
      const id = +seg[2];
      if (id === user.id) return json(res, { error: 'You cannot delete your own account.' }, 400);
      const target = getUserById(id);
      if (!target) return json(res, { error: 'Account not found.' }, 404);
      deleteUser(target.username);
      return json(res, { ok: true });
    }

    // POST /api/admin/users/:id/password { password } — réinitialiser un mot de passe
    if (seg[1] === 'users' && seg[2] && seg[3] === 'password' && method === 'POST') {
      const id = +seg[2];
      const b = await readBody(req);
      if ((b.password || '').length < 6) return json(res, { error: 'Password must be at least 6 characters.' }, 400);
      const target = getUserById(id);
      if (!target) return json(res, { error: 'Account not found.' }, 404);
      setPassword(target.username, b.password);
      return json(res, { ok: true });
    }

    // POST /api/admin/reimport — DÉMARRE l'enrichissement du catalogue (un seul à la fois) et rend
    // la main tout de suite (202). L'enrich dure ~20-60 s (batching wiki ; ex ~12-14 min) : réseau
    // variable, l'attendre dans la requête la rendait otage du navigateur/proxy. Le front repolle
    // GET /api/admin/reimport (même patron que le refresh warframe.market).
    if (seg[1] === 'reimport' && method === 'POST') {
      if (!startReimport()) return json(res, { error: 'An import is already in progress.' }, 409);
      return json(res, { running: true }, 202);
    }
    // GET /api/admin/reimport — état du job (en cours / résumé / erreur). Survit à la fermeture de
    // l'onglet ; remis à zéro par un redémarrage du serveur (état en mémoire, comme `_wm`).
    if (seg[1] === 'reimport' && method === 'GET') {
      const { running, startedAt, finishedAt, summary, error } = reimport;
      return json(res, { running, startedAt, finishedAt, summary, error });
    }

    // GET /api/admin/market — état du cache de prix warframe.market (âge, nb d'offres valorisées,
    // refresh en cours). Le refresh normal est HORAIRE ; rien d'autre ne le déclenche (ni une visite
    // de la page Syndicates, ni un redémarrage du serveur — le cache est persisté en `meta`).
    if (seg[1] === 'market' && !seg[2] && method === 'GET') {
      const { prices, fetchedAt, refreshing } = getMarketPrices();
      return json(res, { fetchedAt, refreshing, count: Object.keys(prices).length });
    }

    // POST /api/admin/market/refresh?scope=fast|full — force un rafraîchissement. Répond TOUT DE
    // SUITE : le tour tourne en tâche de fond et publie les prix au fil de l'eau. **scope** :
    // `fast` = syndicats + pièces des reliques DISPONIBLES (le plus fréquent) ; `full` = tout, y
    // compris les pièces des reliques vaultées (défaut, ~5 min). 409 si un refresh tourne déjà.
    if (seg[1] === 'market' && seg[2] === 'refresh' && method === 'POST') {
      const scope = url.searchParams.get('scope') === 'fast' ? 'fast' : 'full';
      if (!startMarketRefresh(scope)) return json(res, { error: 'A price refresh is already running.' }, 409);
      return json(res, { ok: true, refreshing: true, scope });
    }

    return json(res, { error: 'unknown admin route' }, 404);
  }
}
