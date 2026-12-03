// src/prime-resurgence.mjs — module PUR (testé test/prime-resurgence.test.mjs) : rotation
// Prime Resurgence (Varzia, Maroo's Bazaar). Deux Primes vaultés reviennent ~28 jours, avec
// leurs packs (Regal Aya) et leurs reliques d'origine (Aya) — puis un autre duo prend le relais.
//
// Source VIVANTE (aucune donnée figée à la main) : le worldState brut de DE (déjà fetché/caché
// par fetchWorldState, cf. server.mjs) porte `PrimeVaultTraders[0]` :
//   - `Manifest`      = l'offre EN COURS (packs + items + reliques, prix Aya/Regal Aya réels).
//   - `ScheduleInfo`  = le calendrier COMPLET, publié à l'avance par DE (chaque entrée = une
//     fenêtre avec sa date de fin et son `FeaturedItem`, le SKU du pack vedette).
// La rotation SUIVANTE n'a pas encore de Manifest (elle n'est pas ouverte) : on la déduit du
// `ScheduleInfo` (fenêtre juste après la courante) + son `FeaturedItem` décodé en nom(s) de
// Warframe. `PreviewHiddenUntil` = date à laquelle le jeu RÉVÈLE cette identité (avant, Varzia
// ne montre qu'un compte à rebours) — reproduit ici plutôt que de tout dévoiler d'avance.
//
// Les 6 reliques de la rotation, elles, ne sont nommées NULLE PART dans une source live (ni
// worldState ni warframestat ne les résolvent — seuls les SKU `T<n>VoidProjection…Vault<A|B>`,
// sans le nom réel de la relique). Seule source : le tableau wikitext de
// wiki.warframe.com/w/Prime_Resurgence, qui liste par combo « Frame & Frame » sa
// « CollectedRelics ». Résolu par NOM DE COMBO (extractVaultRelicCodes), pas par le marqueur ☑
// de la page (qui peut traîner en retard après le flip serveur — le nom du combo, lui, ne ment
// jamais une fois qu'on le connaît via le Manifest live).

const ms = (v) => Number(v?.$date?.$numberLong) || 0;

// T<n> → tier de relique (même échelle que le Void Trader/les fissures : Lith..Requiem).
export const PROJECTION_TIER = { T1: 'Lith', T2: 'Meso', T3: 'Neo', T4: 'Axi', T5: 'Requiem' };

// `/Lotus/StoreItems/Types/Game/Projections/T1VoidProjectionRevenantBaruukVaultABronze`
// → { tier: 'Lith', vault: 'A' }. `vault` distingue les reliques dédiées à CHAQUE frame de la
// paire (« Vault A »/« Vault B », vocabulaire du SKU lui-même) ; null si le chemin ne matche pas.
export function parseProjection(itemType) {
  const m = /Projections\/T(\d)VoidProjection.*Vault([A-Z])/.exec(String(itemType || ''));
  if (!m) return null;
  const tier = PROJECTION_TIER[`T${m[1]}`];
  return tier ? { tier, vault: m[2] } : null;
}

// Classe une entrée de Manifest par la FORME de son ItemType (aucune liste à la main) :
//   - 'relic'   : SKU de reliques Void Projections (cf. parseProjection).
//   - 'pack'    : un des 3 packs vedettes (Single/Dual, cf. parseFeaturedItem) — PAS les autres
//                 bundles sous le même dossier Packages/MegaPrimeVault (ex. un set d'armure) qui
//                 restent 'other' (contenu individuel, pas un des 3 "hero packs").
//   - 'catalog' : tout le reste — à résoudre contre `item`/`cosmetic` via `storeLookupPath`.
export function classifyManifestEntry(itemType) {
  const raw = String(itemType || '');
  const projection = parseProjection(raw);
  if (projection) return { kind: 'relic', ...projection };
  if (/Packages\/MegaPrimeVault\//.test(raw) && /Prime(Single|Dual)Pack$/.test(raw)) {
    return { kind: 'pack' };
  }
  return { kind: 'catalog', storeLookupPath: raw.replace('/StoreItems/', '/') };
}

// Le catalogue local (`item`/`cosmetic`) stocke les chemins INTERNES du jeu (`/Lotus/Powersuits/…`),
// le Manifest ses chemins BOUTIQUE (`/Lotus/StoreItems/Powersuits/…` — un seul segment
// `StoreItems` en plus, ailleurs identique). Un simple retrait du 1er segment suffit à faire
// matcher les deux (vérifié : frames, armes ET cosmétiques de packs suivent tous cette règle).
export function storeLookupPath(itemType) {
  return String(itemType || '').replace('/StoreItems/', '/');
}

// Dernier repli d'affichage quand rien au catalogue ne matche (ship decos, bobbleheads : jamais
// modélisés, aucune illustration fiable à proposer) : CamelCase → mots séparés, préfixe de pack
// « MPV » retiré (bruit du SKU, jamais montré au joueur en jeu).
export function humanizeName(itemType) {
  const seg = String(itemType || '').split('/').pop() || '';
  const stripped = seg.replace(/^MPV/, '');
  return stripped
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

// Segmente un nom composé « RevenantBaruuk » en ses Warframes connues, par préfixe glouton
// (le plus long nom qui matche en tête, pour ne pas couper un nom qui en contiendrait un autre
// plus court). `knownNames` = noms de base SANS « Prime » (ex. ['Revenant','Baruuk',…]).
// Renvoie null si un reste ne correspond à aucun nom connu (segmentation impossible → l'appelant
// retombe sur un affichage générique plutôt qu'un résultat inventé).
export function splitFrameNames(compound, knownNames) {
  const sorted = [...(knownNames || [])].filter(Boolean).sort((a, b) => b.length - a.length);
  let rest = String(compound || '');
  const out = [];
  while (rest.length) {
    const hit = sorted.find((n) => rest.startsWith(n));
    if (!hit) return null;
    out.push(hit);
    rest = rest.slice(hit.length);
  }
  return out.length ? out : null;
}

// `/Lotus/…/MPVRevenantBaruukPrimeDualPack` → { packKey:'dual', frames:['Revenant','Baruuk'] }.
// null pour tout SKU hors de cette forme (notamment les « LastChanceItem* », des offres spéciales
// sans frame identifiable — un vrai cas du calendrier DE, traité comme « pas encore résolu »
// plutôt que de deviner).
export function parseFeaturedItem(itemType, knownFrameNames) {
  const m = /MPV(.+)Prime(Single|Dual)Pack$/.exec(String(itemType || ''));
  if (!m) return null;
  const frames = splitFrameNames(m[1], knownFrameNames);
  if (!frames) return null;
  return { packKey: m[2].toLowerCase(), frames };
}

// Fenêtre en cours + prochaine, depuis `PrimeVaultTraders[0]` (vt) brut. `vt.ScheduleInfo[]` est
// TRIÉ par expiry croissante (vérifié sur le calendrier réel DE) : l'entrée courante est celle
// dont `Expiry` matche `vt.Expiry` (le trader porte directement sa propre fenêtre) ; la suivante
// est simplement celle d'après dans le tableau. `previewAt` (PreviewHiddenUntil) gate l'identité
// révélée de la suivante — reproduit le teaser du jeu plutôt que de tout dévoiler d'avance.
export function resolveSchedule(vt, now, knownFrameNames) {
  const start = ms(vt?.Activation);
  const end = ms(vt?.Expiry);
  const schedule = Array.isArray(vt?.ScheduleInfo) ? vt.ScheduleInfo : [];
  const idx = schedule.findIndex((s) => ms(s.Expiry) === end);
  const nextEntry = idx >= 0 ? schedule[idx + 1] : null;
  let next = null;
  if (nextEntry) {
    const previewAt = ms(nextEntry.PreviewHiddenUntil);
    const revealed = !previewAt || now >= previewAt;
    next = {
      start: end,
      end: ms(nextEntry.Expiry),
      previewAt: previewAt || null,
      revealed,
      pack: revealed ? parseFeaturedItem(nextEntry.FeaturedItem, knownFrameNames) : null,
    };
  }
  return { current: { start, end }, next };
}

// Devine l'image wiki d'un item « autre » (jamais catalogué dans `item`/`cosmetic` : ship decos,
// bundles) — SEULEMENT via des motifs assez MÉCANIQUES pour tenir sur une rotation future sans
// qu'une session doive les redécouvrir (vérifiés sur ~30 Primes réels du wiki, page Decorations/
// Orbiter_Decorations) : un bobblehead se nomme toujours « Noggle<Frame>.png » au wiki (jamais
// « <Frame>BobbleHead.png », le nom du SKU DE) ; un bundle de pack (« MPV<X> ») perd juste son
// préfixe boutique. Tout le reste (ex. « Pattern » d'un décor de vaisseau, dont le nom d'affichage
// wiki varie par frame sans règle déductible — Baruuk l'appelle « Mandala ») passe par une table
// CURÉE, complétée au cas par cas plutôt que devinée à l'aveugle (repli honnête : pas d'image
// plutôt qu'un nom de fichier inventé qui casserait silencieusement).
const OTHER_IMAGE_OVERRIDES = {
  BaruukPrimePattern: 'BaruukPrimeMandala.png',
};
export function guessOtherImage(itemType) {
  const seg = String(itemType || '').split('/').pop() || '';
  if (OTHER_IMAGE_OVERRIDES[seg]) return OTHER_IMAGE_OVERRIDES[seg];
  let m = /^(.+)BobbleHead$/.exec(seg);
  if (m) return `Noggle${m[1]}.png`;
  m = /^MPV(.+)$/.exec(seg);
  if (m) return `${m[1]}.png`;
  return null;
}

// Clé stable pour la coche Owned d'un item « autre » (pas d'id catalogue à référencer) — le
// dernier segment du chemin Manifest suffit (unique au sein d'une même rotation).
export function otherItemKey(itemType) {
  return String(itemType || '').split('/').pop() || null;
}

// Un bundle « Armor Set » (`MPV<Codename><Frame>ArmorSet`) N'EST PAS un objet à part : ce sont
// TOUJOURS des pièces individuelles déjà catalogables (`cosmetic`, kind='armor'), nommées
// « <Codename> <Frame> <Pièce> » (ex. « Vetala Prime Chest Plate ») — le préfixe partagé se
// déduit du SKU lui-même, SANS deviner : on retire juste « MPV » et « ArmorSet », le reste est
// littéralement le début du nom de chaque pièce au catalogue (`humanizeName` gère le CamelCase→
// mots, réutilisé ici sur un simple mot composé plutôt qu'un chemin). null hors de cette forme.
// Bug réel corrigé (2026-09-01, signalé « le set est coché possédé dans Cosmetics mais pas dans
// Resurgence ») : un bundle d'armure traité comme un « other » à cocher À PART (son propre
// `user_resurgence_item`) désynchronisait deux vérités sur la même possession — la vraie source
// est TOUJOURS `user_cosmetic` sur les pièces réelles, jamais une coche synthétique dupliquée.
export function armorSetPrefix(itemType) {
  const seg = String(itemType || '').split('/').pop() || '';
  const m = /^MPV(.+)ArmorSet$/.exec(seg);
  return m ? humanizeName(m[1]) : null;
}

// Même mécanique que `armorSetPrefix` ci-dessus, pour le bundle « Sentinel Accessories »
// (`MPV<Codename><Frame>SentAccessories`) — ce n'est pas non plus un objet à part : ce sont les
// pièces `cosmetic` (kind='sentinel_armor') du sentinel Prime assorti (ex. « Ictus Prime Mask/
// Tail/Wings »), nommées « <Préfixe> <Pièce> » comme un Armor Set (2026-09-06, signalé « card sans
// image » — la carte « Ictus Prime Sent Accessories » retombait sur `guessOtherImage`, qui ne
// devine correctement ni un bobblehead ni un bundle « MPV<X> » brut ici puisque le nom réel du
// fichier wiki n'existe pas pour un bundle : il n'a jamais d'image PROPRE, seulement celles de ses
// 3 pièces déjà cataloguées). null hors de cette forme.
export function sentAccessoriesPrefix(itemType) {
  const seg = String(itemType || '').split('/').pop() || '';
  const m = /^MPV(.+)SentAccessories$/.exec(seg);
  return m ? humanizeName(m[1]) : null;
}

// Trouve les reliques d'ORIGINE de la paire `frameNames` (ex. ['Revenant','Baruuk']) dans le
// wikitext de Prime_Resurgence. Le document liste chaque combo UNE SEULE fois (une ligne par
// paire jamais répétée, ses dates de retour s'empilent dans la MÊME cellule) : on repère la
// bonne ligne par son `data-sort-value="Dual X Y"` (comparaison par ENSEMBLE de mots, insensible
// à l'ordre/casse — le nom du combo peut lister les frames dans n'importe quel sens) puis on lit
// tous les `{{Relic|Tier Code}}` jusqu'au prochain marqueur de ligne. null si la paire n'a pas
// (encore) de ligne dans la page — repli honnête, pas une reconstruction devinée.
export function extractVaultRelicCodes(wikitext, frameNames) {
  const text = String(wikitext || '');
  const target = new Set((frameNames || []).map((s) => s.toLowerCase()));
  if (!target.size) return null;
  const markerRe = /data-sort-value="Dual ([^"]+)"/g;
  const marks = [];
  let m;
  while ((m = markerRe.exec(text))) marks.push({ index: m.index, combo: m[1] });
  for (let i = 0; i < marks.length; i++) {
    const tokens = marks[i].combo.trim().split(/\s+/).map((s) => s.toLowerCase());
    if (tokens.length !== target.size || !tokens.every((t) => target.has(t))) continue;
    const segEnd = i + 1 < marks.length ? marks[i + 1].index : text.length;
    const segment = text.slice(marks[i].index, segEnd);
    const codes = [...segment.matchAll(/\{\{Relic\|([^}]+)\}\}/g)].map((r) => r[1].trim()).filter(Boolean);
    if (codes.length) return [...new Set(codes)];
  }
  return null;
}
