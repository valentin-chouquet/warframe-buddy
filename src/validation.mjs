// src/validation.mjs — Validateurs/normaliseurs PURS du corps des requêtes (aucun accès DB
// ni réseau). Extraits de server.mjs pour être testables en isolation (node:test) et garder
// le serveur maître des valeurs stockées : on ne persiste que des clés/valeurs connues.

// Catégories autorisées pour une tâche personnalisée.
export const CUSTOM_CATS = new Set(['daily', 'weekly', 'other']);

// Valide / nettoie le corps d'une tâche perso. Renvoie null si invalide. La période
// (cycle « other », ex. « 8h », « 2d ») n'est gardée que pour la catégorie « other » ;
// « ref » ancre ce cycle à l'instant de création. « reset_hour » (catégorie « daily » seule)
// = heure LOCALE de reset 0..23 (comme la Sortie à heure fixe) ; « group_label » = section
// d'affichage personnalisée découplée de la catégorie (= comportement de reset).
export function normalizeCustomTask(b) {
  const text = String(b?.text || '').trim().slice(0, 300);
  const category = String(b?.category || '').trim();
  if (!text || !CUSTOM_CATS.has(category)) return null;
  const clean = (v) => { const s = String(v || '').trim().slice(0, 200); return s || null; };
  let period = null, ref = null;
  if (category === 'other') {
    const p = String(b?.period || '').trim().toLowerCase();
    if (/^(\d+[dhms])+$/.test(p)) { period = p; ref = new Date().toISOString(); }
  }
  let reset_hour = null;
  if (category === 'daily' && b?.reset_hour != null && String(b.reset_hour).trim() !== '') {
    const h = Number(b.reset_hour);
    if (Number.isInteger(h) && h >= 0 && h <= 23) reset_hour = h;
  }
  let group_label = (() => { const s = String(b?.group || '').trim().slice(0, 40); return s || null; })();
  // « Ranger sous Daily » quand la catégorie EST déjà daily = redondant → pas de section perso
  // (la tâche vit dans sa section native). Un group ≠ catégorie (ex. cat other, group « Daily ») reste.
  if (group_label && group_label.toLowerCase() === category) group_label = null;
  return { text, category, location: clean(b?.location), npc: clean(b?.npc), info: clean(b?.info), period, ref, reset_hour, group_label };
}

// Archon Shards d'une config Warframe : tableau de ≤5 slots {c:couleur, t:tauforged 0/1}.
// Les slots invalides deviennent null ; on retire les null en fin de tableau. Renvoie une
// chaîne JSON (à stocker) ou null si rien à garder.
export const SHARD_COLORS = ['crimson', 'amber', 'azure', 'emerald', 'topaz', 'violet'];
// Bonus autorisés par couleur (le serveur reste maître : un id de bonus inconnu ou
// n'appartenant pas à la couleur du slot est ignoré). Miroir de SHARD_BONUSES côté front
// (public/app.js) — garder les deux listes synchrones.
export const SHARD_BONUS_IDS = {
  crimson: ['melee_cd', 'pri_status', 'sec_crit', 'strength', 'duration'],
  amber:   ['max_energy_spawn', 'health_orb', 'energy_orb', 'casting_speed', 'parkour'],
  azure:   ['health', 'shield', 'energy', 'armor', 'health_regen'],
  emerald: ['toxin_status', 'toxin_heal', 'corrosive_ability', 'corrosive_stacks'],
  topaz:   ['blast_health', 'blast_shield', 'heat_crit', 'radiation_ability'],
  violet:  ['electric_ability', 'pri_electric', 'melee_cd_energy', 'health_energy'],
};
export function cleanShards(raw) {
  if (!Array.isArray(raw)) return null;
  const out = raw.slice(0, 5).map((s) => {
    if (!(s && typeof s === 'object' && SHARD_COLORS.includes(s.c))) return null;
    const slot = { c: s.c, t: s.t ? 1 : 0 };
    if (s.b && (SHARD_BONUS_IDS[s.c] || []).includes(s.b)) slot.b = s.b;
    return slot;
  });
  while (out.length && out[out.length - 1] === null) out.pop(); // retire les slots vides en fin
  return out.length ? JSON.stringify(out) : null;
}

// Tags de complétude d'un build (set fixe, cf. BUILD_TAGS côté front). On ne stocke que des clés
// connues, dédupliquées et dans un ordre stable, pour rester maître de l'affichage. Ordre GLOBAL
// demandé (2026-09-06) : mods généraux → mods Prime → mods unmaxed → aura → exilus → stance →
// riven → arcane → arcane unmaxed → helminth → shards (Archon puis Tauforged, mutuellement
// exclusifs selon l'état réel — cf. `shard_tauforged_missing` ci-dessous) → Incarnon traits en
// dernier (absent de la demande explicite, laissé en fin pour ne pas perturber la séquence
// demandée). `mod_missing`/`aura_missing`/`stance_missing` sont NOUVEAUX (avant cette passe, seuls
// Prime/Unmaxed existaient pour les slots généraux/aura/stance — rien ne signalait un slot général
// ou l'Aura/la Stance simplement VIDE). `shard_tauforged_missing` (NOUVEAU) : une Warframe qui a
// bien ses 5 Archon Shards mais pas toutes Tauforged doit voir CE tag plutôt que `shard_missing`
// (qui redeviendrait trompeur — les shards ne « manquent » plus, seule leur qualité manque).
export const BUILD_TAGS = [
  'mod_missing', 'mod_prime_missing', 'mod_unmaxed',
  'aura_missing', 'exilus_missing', 'stance_missing',
  'riven_missing',
  'arcane_missing', 'arcane_unmaxed',
  'helminth_missing',
  'shard_missing', 'shard_tauforged_missing',
  'incarnon_traits_missing',
];
export function cleanTags(raw) {
  if (!Array.isArray(raw)) return null;
  const out = BUILD_TAGS.filter((k) => raw.includes(k));
  return out.length ? JSON.stringify(out) : null;
}

// Perks Incarnon choisis pour une config : map {tier: option}. On ne garde que les paliers
// existant dans le catalogue de l'arme (item.incarnon_perks) et les options valides de ce
// palier (esprit cleanShards/cleanTags : le serveur reste maître des valeurs stockées).
// `catalog` = tiers parsés [{tier, options:[…]}] de l'item, ou null/[] si arme non Incarnon.
export function cleanIncarnonPerks(raw, catalog) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(catalog) || !catalog.length) return null;
  const out = {};
  for (const t of catalog) {
    const chosen = raw[t.tier];
    // options = [{n:nom, e:effet}] (ou anciennes chaînes nues) → on valide sur le NOM.
    const names = (t.options || []).map((o) => (typeof o === 'string' ? o : o && o.n)).filter(Boolean);
    if (typeof chosen === 'string' && names.includes(chosen)) out[t.tier] = chosen;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
