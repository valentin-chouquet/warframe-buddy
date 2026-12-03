// routes/auth.mjs — /api/auth/* : inscription, connexion, déconnexion, session courante.
// Reçoit le contexte partagé `ctx` (helpers + db) construit dans server.mjs ; les blocs de
// route sont identiques à l'ancien monolithe, seules les dépendances passent par `ctx`.

export async function handle(ctx, req, res, seg, method) {
  const {
    json, readBody, isSecure, rateLimit, clientIp, verifyTurnstile, validCreds,
    userExists, createUser, createSession, withAdmin, sessionCookie,
    verifyUser, destroySession, parseCookies, COOKIE_NAME, clearCookie, getUser,
    createGuestUser, claimGuest, GUEST_SESSION_DAYS,
  } = ctx;

  const secure = isSecure(req);
  // Anti-bourrage : 10 tentatives d'auth par IP toutes les 15 min.
  if ((seg[1] === 'register' || seg[1] === 'login' || seg[1] === 'claim') && method === 'POST') {
    if (!rateLimit('auth:' + clientIp(req), 10, 15 * 60 * 1000)) {
      return json(res, { error: 'Too many attempts. Try again in a few minutes.' }, 429);
    }
  }
  // Création de compte invité : silencieuse (aucun identifiant). Débit propre, plus large que
  // l'auth (une visite = un compte), mais borné pour éviter le spam de comptes fantômes.
  if (seg[1] === 'guest' && method === 'POST') {
    if (!rateLimit('guest:' + clientIp(req), 20, 15 * 60 * 1000)) {
      return json(res, { error: 'Too many attempts. Try again in a few minutes.' }, 429);
    }
    const user = createGuestUser();
    const { token, expires } = createSession(user.id, GUEST_SESSION_DAYS);
    return json(res, { user: withAdmin(user) }, 201, { 'Set-Cookie': sessionCookie(token, expires, secure) });
  }
  // « Claim » : un invité connecté attache un pseudo + mot de passe à SON compte (données
  // conservées, aucune migration). Même garde anti-bot que l'inscription classique.
  if (seg[1] === 'claim' && method === 'POST') {
    const cur = getUser(req);
    if (!cur) return json(res, { error: 'not authenticated' }, 401);
    if (!cur.is_guest) return json(res, { error: 'This account is already registered.' }, 409);
    const b = await readBody(req);
    if (!(await verifyTurnstile(b.turnstileToken, clientIp(req)))) {
      return json(res, { error: 'Anti-bot verification failed. Please try again.' }, 400);
    }
    const err = validCreds(b);
    if (err) return json(res, { error: err }, 400);
    if (userExists(b.username.trim())) return json(res, { error: 'This username is already taken.' }, 409);
    const user = claimGuest(cur.id, b.username.trim(), b.password);
    if (!user) return json(res, { error: 'This username is already taken.' }, 409);
    // La session existante reste valide (même user id) → pas de nouveau cookie nécessaire.
    return json(res, { user: withAdmin(user) }, 200);
  }
  if (seg[1] === 'register' && method === 'POST') {
    const b = await readBody(req);
    // Anti-bot : on exige un jeton Turnstile valide AVANT toute création de compte
    // (no-op si Turnstile n'est pas configuré, cf. verifyTurnstile).
    if (!(await verifyTurnstile(b.turnstileToken, clientIp(req)))) {
      return json(res, { error: 'Anti-bot verification failed. Please try again.' }, 400);
    }
    const err = validCreds(b);
    if (err) return json(res, { error: err }, 400);
    if (userExists(b.username.trim())) return json(res, { error: 'This username is already taken.' }, 409);
    const user = createUser(b.username.trim(), b.password);
    const { token, expires } = createSession(user.id);
    return json(res, { user: withAdmin(user) }, 201, { 'Set-Cookie': sessionCookie(token, expires, secure) });
  }
  if (seg[1] === 'login' && method === 'POST') {
    const b = await readBody(req);
    const user = verifyUser((b.username || '').trim(), b.password || '');
    if (!user) return json(res, { error: 'Username or password incorrect.' }, 401);
    const { token, expires } = createSession(user.id);
    return json(res, { user: withAdmin(user) }, 200, { 'Set-Cookie': sessionCookie(token, expires, secure) });
  }
  if (seg[1] === 'logout' && method === 'POST') {
    destroySession(parseCookies(req)[COOKIE_NAME]);
    return json(res, { ok: true }, 200, { 'Set-Cookie': clearCookie(secure) });
  }
  if (seg[1] === 'me' && method === 'GET') {
    const user = getUser(req);
    if (!user) return json(res, { user: null }, 200);
    return json(res, { user: withAdmin(user) });
  }
  return json(res, { error: 'unknown auth route' }, 404);
}
