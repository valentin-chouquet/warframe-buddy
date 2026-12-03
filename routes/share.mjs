// routes/share.mjs — partage de build en LECTURE SEULE par jeton, SANS session.
// La possession du lien fait foi (capacité opaque) ; aucune donnée privée (notes perso,
// autres builds, identité au-delà du pseudo) n'est exposée. GET only.

export async function handle(ctx, req, res, seg, method) {
  const { json, getSharedBuild } = ctx;

  // GET /api/share/:token — renvoie un unique build read-only (item ou modulaire).
  if (seg[0] === 'share' && seg[1] && method === 'GET') {
    const data = getSharedBuild(seg[1]);
    if (!data) return json(res, { error: 'This shared build no longer exists.' }, 404);
    return json(res, data);
  }
}
