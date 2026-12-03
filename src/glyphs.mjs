// src/glyphs.mjs — catalogue des Glyphs (onglet Acquisition → Glyphs & Honoria). Module PUR
// (aucune dépendance, testé test/glyphs.test.mjs). Source = WFCD/warframe-items Glyphs.json (le
// SEUL export structuré des glyphs — ni l'export DE officiel ni le wiki n'en ont un tableau
// complet équivalent).
//
// `GLYPH_ORDER` = les catégories « du jeu » retenues, en EXCLUANT les ~480 glyphs de partenaires
// Twitch (`/AvatarImages/FanChannel/…`, sous-dossier dédié) et le sous-dossier `Sony` (1 glyph
// promo PS4) — même liste et même raisonnement que le picker d'avatar de profil (server.mjs
// `getGlyphs()`, route `/api/avatars`), SOURCE UNIQUE désormais : le picker (choisir son avatar)
// et ce catalogue (suivre sa collection) partagent la même liste plutôt que deux copies risquant
// de diverger. `Other` = 9ᵉ entrée, catch-all pour les glyphs SANS sous-dossier du tout (cf. bug
// ci-dessous), pas une vraie catégorie WFCD.
export const GLYPH_ORDER = ['Warframes', 'Primes', 'Factions', 'Seasonal', 'Events', 'ScarletSpear', 'Minigames', 'Conservation', 'Other'];

// Bug réel corrigé (2026-09-01, signalé « il manque des glyphs ») : la vaste majorité des vrais
// glyphs WFCD (972/1687, vérifié) vivent en `/Lotus/Types/StoreItems/AvatarImages/<Nom>` SANS
// aucun sous-dossier — seuls Warframes/Primes/Factions/Seasonal/Events/ScarletSpear/Minigames/
// Conservation/FanChannel/Sony ont un sous-dossier réel dans les données DE. L'ancien regex à 2
// groupes de `/` (`/AvatarImages/(sous-dossier)/`) exigeait TOUJOURS un sous-dossier, donc rejetait
// silencieusement ces 972 entrées comme si elles étaient hors GLYPH_ORDER — alors que ce sont de
// VRAIS glyphs (`type:'Glyph'`, image valide), pas du bruit partenaire. Seuls les sous-dossiers
// CONNUS mais volontairement hors GLYPH_ORDER (FanChannel, Sony) restent écartés ; l'ABSENCE de
// sous-dossier n'est plus un motif d'exclusion, ces entrées rejoignent la catégorie `Other`.
//
// Enregistrement WFCD brut → forme catalogue { unique_name, name, category, image_name }.
export function parseGlyphsWfcd(list) {
  const out = [];
  for (const x of list || []) {
    if (!x.imageName || !x.uniqueName) continue;
    const idx = String(x.uniqueName).indexOf('/AvatarImages/');
    if (idx === -1) continue;
    const rest = x.uniqueName.slice(idx + '/AvatarImages/'.length); // "<SousDossier>/<Nom>" ou "<Nom>" (plat)
    const slash = rest.indexOf('/');
    const category = slash === -1 ? 'Other' : rest.slice(0, slash);
    if (category !== 'Other' && !GLYPH_ORDER.includes(category)) continue; // FanChannel, Sony, …
    out.push({
      unique_name: x.uniqueName,
      name: x.name || x.uniqueName,
      category,
      image_name: x.imageName,
    });
  }
  return out;
}
