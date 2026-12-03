// public/js/riven-families.mjs — Familles d'armes RÉELLEMENT interchangeables pour un même riven
// mod (2026-09-08, confirmé par l'utilisateur + recoupé communautairement : « a Riven mod created
// for one Hek variant will technically work on the others… each variant has a different Riven
// disposition multiplier », thegamer.com/warframe-hek-variants-crafting-best-builds). DIFFÉRENT de
// la classe générique d'un riven (Rifle/Shotgun/Pistol/Melee — bien plus large, PAS interchangeable
// entre 2 armes quelconques de la même classe, ex. un riven Boltor ne fonctionne pas sur un Soma) :
// une "famille riven" DE regroupe un TRÈS PETIT nombre de variantes du MÊME design d'arme qui
// acceptent TOUTES littéralement le même riven mod déjà unveilé, avec une disposition/un affichage
// qui varie selon la variante réellement équipée.
//
// PAS un mécanisme générique déductible depuis les données DE : testé en généralisant le
// `parentName` interne partagé (l'héritage moteur qui a mené à découvrir la famille Hek) à tout le
// catalogue d'armes — 87 groupes trouvés, l'écrasante majorité de simples classes d'engin
// (`LotusAssaultRifle` par ex. regroupe des dizaines d'armes SANS AUCUN rapport entre elles :
// Shedu, une arme de Duviri, le fusil Railjack…). AUCUN signal fiable de compatibilité riven dans
// l'export DE public au-delà du cas déjà vérifié un par un — TABLE CURÉE, chaque entrée confirmée
// individuellement avant ajout, jamais devinée/généralisée automatiquement.
export const RIVEN_WEAPON_FAMILIES = {
  hek: {
    label: 'Hek',
    // Ordre = ordre d'affichage (repli disposition/image "par défaut" = 1er membre, cf.
    // rivenDisposition/resolveRiven, routes/rivens.mjs) — vanilla Hek en tête, disposition la plus
    // haute (1.20), un choix par défaut assumé plutôt qu'arbitraire.
    members: [
      '/Lotus/Weapons/Tenno/Shotgun/QuadShotgun',                        // Hek — disposition 1.20
      '/Lotus/Weapons/Syndicates/SteelMeridian/LongGuns/SMHek',          // Vaykor Hek — 1.15
      '/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Hek/KuvaHekWeapon',      // Kuva Hek — 1.00
    ],
  },
};

// Le fingerprint riven d'une arme de cette famille encode `compat` comme le gabarit interne DE
// PARTAGÉ (`parentName`, jamais l'unique_name d'une variante précise) — table de résolution import
// (routes/account.mjs) ET de reconnaissance manuelle (add-form, POST /api/rivens).
export const RIVEN_FAMILY_BY_COMPAT = {
  '/Lotus/Weapons/Tenno/Shotgun/QuadShotgunBase': 'hek',
};

export function familyKeyForCompat(compat) {
  return (typeof compat === 'string' && RIVEN_FAMILY_BY_COMPAT[compat]) || null;
}

// Clé de famille d'une arme PRÉCISE par son unique_name (item catalogue) — utilisé côté serveur
// pour valider/router l'équipement d'un riven de famille sur le rack d'une arme donnée.
export function familyKeyForUniqueName(uniqueName) {
  if (typeof uniqueName !== 'string') return null;
  for (const [key, fam] of Object.entries(RIVEN_WEAPON_FAMILIES)) {
    if (fam.members.includes(uniqueName)) return key;
  }
  return null;
}
