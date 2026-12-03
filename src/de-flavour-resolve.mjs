// src/de-flavour-resolve.mjs — résolution du VRAI `unique_name` DE du catalogue Sigils (module PUR,
// testé test/de-flavour-resolve.test.mjs), à partir de sources STRUCTURÉES (pas de scraping HTML,
// pas de devinette de nom) :
//
//   - `ExportCustoms.json` (warframe-public-export-plus) liste chaque Sigil sous son unique_name
//     RÉEL (`/Lotus/Upgrades/Skins/…`, identique à `WeaponSkins[].ItemType` d'un dump d'inventaire
//     authentifié) avec un champ `name` (clé de localisation, pas de variante boutique séparée pour
//     les Sigils — vérifié).
//   - `dict.en.json` (même dépôt) résout toute clé de localisation en texte affiché.
//
// Le catalogue `cosmetic.kind='sigil'` est construit depuis le WIKI (`Module:Sigils/data` n'a pas
// de nom lisible pour l'humain autrement que via ce détour) et porte donc un `unique_name`
// SYNTHÉTIQUE. La correspondance entre les deux mondes se fait par TEXTE AFFICHÉ normalisé (la
// seule clé commune fiable) — jamais par un nom de fichier deviné.
//
// **Honoria retiré (2026-09-22, ex-`resolveHonorificRealNames`)** : `Module:Honorias/data` (source
// de `honorific` depuis ce jour, cf. src/honoria.mjs) porte le VRAI `InternalName` DIRECTEMENT sur
// CHAQUE entrée (200/200 vérifiées) — plus besoin de cette résolution séparée ni de son repli à 87%
// (173/199, mesuré sur l'ancienne source), ce module ne couvre donc plus que les Sigils.

// Normalisation minimale mais suffisante pour comparer un nom wiki à un texte DE : espaces
// insécables/curly quotes du wiki ne sont PAS toujours ceux de l'export (vérifié : « Plague-Bearer »
// wiki vs « Plague-bearer » export, casse différente sur un mot ; apostrophe typographique dans
// « 90's Kid » côté export contre apostrophe droite côté wiki).
export function normalizeFlavourText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// `ExportCustoms.json` (objet unique_name → {name,...}) + `dict.en.json` → Map(texte normalisé →
// unique_name RÉEL). Filtré aux entrées dont le chemin contient « Sigil » (dossier `Sigils/` ou
// nom se terminant en `…Sigil`, les deux formes réelles vues dans l'export) — un faux positif
// éventuel ne matcherait de toute façon aucun nom du catalogue, sans risque.
export function resolveSigilRealNames(exportCustoms, dict) {
  const out = new Map();
  if (!exportCustoms || typeof exportCustoms !== 'object') return out;
  for (const [uniqueName, entry] of Object.entries(exportCustoms)) {
    if (!/Sigil/.test(uniqueName)) continue;
    const nameKey = entry && entry.name;
    const raw = nameKey ? dict?.[nameKey] : null;
    if (!raw) continue;
    out.set(normalizeFlavourText(raw), uniqueName);
  }
  return out;
}
