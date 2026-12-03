// src/links.mjs — résolveur PUR des liens entre objets d'arsenal « dépendants » et leur
// porteur. Plusieurs familles de liens :
//   • Exaltées → Warframe : l'arme exaltée est accordée par un pouvoir de la frame
//     (Exalted Blade ← Excalibur, Dex Pixia/Diwata ← Titania…). Dérivé du CODENAME
//     (3ᵉ segment de unique_name, /Lotus/Powersuits/<Codename>/…), partagé frame↔exaltée,
//     + matching de variante (base / Prime / Umbra). Possession IMPLICITE = posséder la frame.
//   • Venari → Khora : compagnon exalté, traité comme une exaltée (codename Khora, Pet).
//   • Arme de sentinelle : AUCUN lien à un porteur précis (2026-09-07, corrigé — un pairage
//     canonique Carrier→Sweeper avait été tenté, mais contrairement à une exaltée (accordée à VIE
//     par une seule frame), le joueur équipe LIBREMENT n'importe quelle arme de sentinelle sur
//     n'importe quelle sentinelle en jeu — le pairage figé était donc trompeur (Sweeper faussement
//     présenté comme « signature » de Carrier, invisible sur toute autre sentinelle). Reste un item
//     d'arsenal AUTONOME (category='Sentinel', slot='Weapon'), visible dans la grille générale
//     Companion comme n'importe quel autre item, possession/build indépendants.
//   • Kubrow/Kavat/Vulpaphyla/Predasite → Beast Claws (arme innée synthétique, category='Pet',
//     type='BeastClaws', insérée à l'enrich — cf. scripts/enrich-official.mjs) : pairage par NOM
//     (`<Compagnon> Claws`), retirée de la grille générale (contrairement à l'arme de sentinelle,
//     qui reste dedans — cf. ci-dessus). `petClaws` = porteur→arme, `clawsPet` = back-lien.
//     Possession IMPLICITE cette fois (contrairement à l'arme de sentinelle) : « auto-accordée gratuitement,
//     ne prend pas de place d'inventaire » (wiki, patch U37) — l'utilisateur ne la coche jamais,
//     elle suit la possession du compagnon porteur. Venari/Venari Prime EXCLUS (déjà eux-mêmes en
//     possession implicite via Khora — chaîne à 2 sauts non gérée par `implicitOwner`, cas d'usage
//     marginal, cf. server.mjs).
//   • Compagnon sans Claws résolue (créature absente du catalogue, ou Venari) : drapeau noWeapon.
//
// Entrée : liste d'items bruts { id, name, category, slot, unique_name, is_prime }.
// Sortie : index d'ID (aucune dépendance DB) → server.mjs hydrate les tuiles à la demande.

// Exaltées de Necramech : le chemin ne porte pas de codename de frame exploitable
// (Voidrig & Bonewidow partagent /Lotus/Powersuits/EntratiMech/…) → map par nom.
const NECRA_EXALTED = { Arquebex: 'Voidrig', Ironbride: 'Bonewidow' };

const codenameOf = (un) => (typeof un === 'string' && un.startsWith('/Lotus/Powersuits/')) ? un.split('/')[3] : null;
const variantOf = (name) => /\bUmbra\b/.test(name || '') ? 'umbra' : /\bPrime\b/.test(name || '') ? 'prime' : 'base';

// Construit l'index de liens. Maps d'ID uniquement (hydratation côté serveur).
//   frameExalted : Map<frameId, exaltedId[]>  (exaltées + Venari accordées par la frame)
//   exaltedParent: Map<exaltedId, frameId>    (back-lien « accordé par »)
//   petClaws / clawsPet : Map<id,id> (pairage Beast Claws, bidirectionnel)
//   petNoWeapon  : Set<petId>   (compagnon sans arme séparée résolue : Venari, ou créature dont
//                                la Claws synthétique est absente du catalogue)
//   implicitOwned: Set<itemId>  (exaltées + Venari + Beast Claws : possession = celle du porteur)
export function buildLinks(items) {
  const byName = new Map();           // name → item (dernier gagne ; les noms d'arsenal sont uniques)
  const framesByCode = new Map();     // codename → { base, prime, umbra } : frameId par variante
  for (const it of items) {
    byName.set(it.name, it);
    if (it.category === 'Warframe') {
      const code = codenameOf(it.unique_name);
      if (!code) continue;
      const slot = framesByCode.get(code) || {};
      slot[variantOf(it.name)] = it.id;
      framesByCode.set(code, slot);
    }
  }
  const frameForVariant = (code, variant) => {
    const slot = framesByCode.get(code);
    if (!slot) return null;
    return slot[variant] ?? slot.base ?? slot.prime ?? slot.umbra ?? null;
  };

  const frameExalted = new Map();
  const exaltedParent = new Map();
  const implicitOwned = new Set();
  const attach = (frameId, exaltedId) => {
    if (frameId == null) return;
    exaltedParent.set(exaltedId, frameId);
    implicitOwned.add(exaltedId);
    const arr = frameExalted.get(frameId) || [];
    arr.push(exaltedId);
    frameExalted.set(frameId, arr);
  };

  for (const it of items) {
    // Exaltées (catégorie dédiée) + Venari (Pet « SpecialItems », compagnon exalté de Khora).
    const isVenari = it.category === 'Pet' && /^Venari\b/.test(it.name);
    if (it.category !== 'Exalted' && !isVenari) continue;
    const code = codenameOf(it.unique_name);
    if (code) { attach(frameForVariant(code, variantOf(it.name)), it.id); continue; }
    const frameName = NECRA_EXALTED[it.name];               // exaltées de Necramech (hors Powersuits)
    if (frameName && byName.has(frameName)) attach(byName.get(frameName).id, it.id);
  }

  const petClaws = new Map();
  const clawsPet = new Map();
  for (const it of items) {
    // Arme de sentinelle (category='Sentinel', slot='Weapon') : AUCUN pairage à une sentinelle
    // précise (cf. commentaire d'en-tête) — reste un item d'arsenal autonome, rien à indexer ici.
    if (it.category === 'Pet' && !implicitOwned.has(it.id)) {
      // Beast Claws : pairage par NOM (« <Compagnon> Claws », convention posée à l'enrich synthétique,
      // cf. scripts/enrich-official.mjs). Venari/Venari Prime déjà dans `implicitOwned` (Khora) →
      // écartés par la garde ci-dessus, jamais de Claws pour eux (cf. commentaire d'en-tête).
      const claws = byName.get(`${it.name} Claws`);
      if (claws) { petClaws.set(it.id, claws.id); clawsPet.set(claws.id, it.id); implicitOwned.add(claws.id); }
    }
  }
  const petNoWeapon = new Set();
  for (const it of items) {
    if (it.category === 'Pet' && !implicitOwned.has(it.id) && !petClaws.has(it.id)) petNoWeapon.add(it.id);
  }

  return { frameExalted, exaltedParent, petClaws, clawsPet, petNoWeapon, implicitOwned };
}
