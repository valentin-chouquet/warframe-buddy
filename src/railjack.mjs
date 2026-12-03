// src/railjack.mjs — Modèle du Railjack (données fixes du jeu) + normalisation côté serveur.
//
// Le Railjack n'est PAS dans le catalogue d'objets (item) : ses FAMILLES d'armement, ses
// emplacements de composant, ses rôles d'équipage, ses compétences et les traits d'équipage
// d'élite sont des ensembles fixes, définis ici une fois. Ce module reste PUR (aucune DB) :
// il porte la STRUCTURE et sert de référence à cleanRailjack().
//
// Les CHIFFRES (stats d'armement, tables de tier des composants, mods Plexus) viennent de la
// base, remplie à l'enrich depuis le wiki (tables rj_armament / rj_component, colonnes
// mod.plexus_*). routes/railjack.mjs assemble « structure d'ici + chiffres de la base » avant
// de renvoyer le catalogue au front. Base non ré-enrichie → tables vides → le front affiche
// la console sans chiffres, sans casser (repli silencieux, cf. CLAUDE.md « Enrich »).

// ---------- Maisons & paliers ----------
// Vérifié wiki : la 4e maison s'écrit « Zetki » (et non « Zekti »).
export const RJ_HOUSES = ['Sigma', 'Lavan', 'Vidar', 'Zetki'];
const RJ_HOUSE_DESC = {
  Sigma: 'Standard issue — no bias, researched in the Dry Dock',
  Lavan: 'Hull, shields & ability Duration',
  Vidar: 'Crit chance, shield recharge & ability Range',
  Zetki: 'Raw damage & ability Strength, fragile',
};
// Paliers de fabrication (MK). Mk IV n'existe QUE pour les armements de MAISON : ni pour le
// Sigma, ni pour aucun composant (vérifié sur Module:Weapons/data/railjack + pages wiki des
// composants, qui s'arrêtent à Mk III). Cf. rjArmMks / RJ_COMP_MKS.
export const RJ_MKS = ['I', 'II', 'III', 'IV'];
export const RJ_COMP_MKS = ['I', 'II', 'III'];

// ---------- Armements ----------
// `houses` = maisons qui fabriquent cette famille. Galvarc et les deux ordonnances n'existent
// qu'en Sigma (vérifié : le wiki n'a aucune variante de maison pour elles).
const SIGMA_ONLY = ['Sigma'];
// Bug réel corrigé (2026-09-07, en creusant « il manque un type de turret ») : Galvarc vivait ici
// comme TOURELLE — faux, vérifié wiki.warframe.com/w/Railjack/Armaments : sa page (« Galvarc »,
// image `OrdnanceGalvarc.png`) est listée sous la section ==Ordnance== avec Milati/Tycho Seeker,
// PAS sous ==Turrets== (qui n'a QUE les 9 familles ci-dessous, aucune 10ᵉ) — Galvarc se recherche
// et se construit exactement comme les autres Ordnance, jamais depuis le rack Tourelle en jeu.
const RJ_TURRETS = [
  ['Apoc', 'Hitscan autocannon', RJ_HOUSES],
  ['Carcinnox', 'Rapid-fire cannon', RJ_HOUSES],
  ['Cryophon', 'Heavy burst, short range', RJ_HOUSES],
  ['Glazio', 'Cold beam, slows hulls', RJ_HOUSES],
  ['Laith', 'Seeking plasma orbs', RJ_HOUSES],
  ['Photor', 'Continuous beam, no heat', RJ_HOUSES],
  ['Pulsar', 'Damage ramps as you fire', RJ_HOUSES],
  ['Talyn', 'Hitscan, ramping damage', RJ_HOUSES],
  ['Vort', 'Electric beam, chains', RJ_HOUSES],
];
const RJ_ORDNANCE = [
  ['Tycho Seeker', 'Guided heavy missile', SIGMA_ONLY],
  ['Milati', 'Unguided rocket barrage', SIGMA_ONLY],
  ['Galvarc', 'Charged beam, pierces hulls', SIGMA_ONLY],
];
// L'artillerie avant est FIXE : un seul canon, ni maison ni MK (cf. rjIsFixed).
const RJ_ARTILLERY = [
  ['Tunguska Cannon', 'Forward artillery — one-shots fighters', SIGMA_ONLY],
];

const toModels = (rows) => rows.map(([name, desc, houses]) => ({ name, desc, houses }));

// Tourelle latérale du Gunner (2026-09-07, demandé « n'oublie pas la turret manquante… celle du
// gunner ») : le vaisseau a en RÉALITÉ 2 postes de tourelle — le Nose Turret du pilote (ci-
// dessus) + les 2 Swivel Turrets (bâbord `PORT_GUNS`/tribord `STARBOARD_GUNS` côté DE) que le
// JOUEUR choisit au Dry Dock — jusqu'ici jugées « hors scope » car opérées par un PNJ (rôle
// Gunner) en mission, à tort. **Un seul SLOT malgré les 2 mounts physiques** : re-précisé par
// l'utilisateur (« les 2 tourelles passagers doivent être et sont les mêmes à l'utilisation ») —
// bâbord et tribord sont TOUJOURS le même modèle/maison/palier (contrainte du jeu, pas un choix
// du joueur), d'où l'absence de `STARBOARD_GUNS` dans un dump réel dès que `PORT_GUNS` suffit à
// décrire les deux. Modéliser 2 slots indépendants (1ʳᵉ version de ce chantier) aurait laissé
// croire qu'ils PEUVENT diverger — jamais le cas, corrigé en un seul `gunnerTurret`. Réutilise le
// MÊME catalogue `RJ_TURRETS` que le Nose Turret (wiki : « the same instance of a turret cannot
// be equipped to the nose and ventral/dorsal slots at the same time » — 2 postes, 2 INSTANCES,
// mais un seul catalogue de modèles).
// `poolKey` : ce slot n'a PAS sa propre identité catalogue — une « Zetki Apoc Mk IV » a les MÊMES
// stats qu'elle soit montée au nez ou sur les flancs, donc `rj_armament.arm_slot` ne stocke
// QU'UNE valeur canonique ('turret') pour les deux plutôt que de dupliquer chaque ligne.
// `rjArmamentRows` (src/railjack-wiki.mjs) n'assigne `arm_slot` qu'aux slots SANS `poolKey` ;
// toute lecture catalogue pour un slot à `poolKey` (front comme serveur) doit résoudre via ce
// champ, jamais via sa propre clé brute.
export const RJ_ARM_SLOTS = [
  { key: 'turret', label: 'Pilot Turret', sub: 'Nose-mounted main gun', models: toModels(RJ_TURRETS) },
  { key: 'gunnerTurret', label: 'Gunner Turret', sub: 'Both swivel mounts, always matched', models: toModels(RJ_TURRETS), poolKey: 'turret' },
  { key: 'ordnance', label: 'Ordnance', sub: 'Heavy launcher', models: toModels(RJ_ORDNANCE) },
  { key: 'artillery', label: 'Forward Artillery', sub: 'Tunguska cannon', models: toModels(RJ_ARTILLERY), fixed: true },
];
// Résout un slot vers la clé catalogue à interroger (`rj_armament.arm_slot`) — lui-même pour un
// slot canonique, son `poolKey` pour un poste qui partage le catalogue d'un autre.
export const rjArmPoolKey = (slotKey) => RJ_ARM_SLOTS.find((s) => s.key === slotKey)?.poolKey || slotKey;

// Composants de coque (maison + MK seulement, pas de « modèle »).
export const RJ_COMP_SLOTS = [
  { key: 'reactor', label: 'Reactor', sub: 'Battle mod Strength / Range / Duration', page: 'Reactor' },
  { key: 'engines', label: 'Engines', sub: 'Top speed, boost & turning', page: 'Engines' },
  { key: 'shield', label: 'Shield Array', sub: 'Shield pool & recharge', page: 'Shield Array' },
  { key: 'plating', label: 'Plating', sub: 'Hull health & armor', page: 'Plating' },
];

// Un emplacement d'artillerie n'offre aucun choix de maison/MK.
export const rjIsFixed = (slotKey) => !!RJ_ARM_SLOTS.find((s) => s.key === slotKey)?.fixed;
// Maisons possibles pour une famille donnée (Sigma seul pour Galvarc/ordonnances/artillerie).
export function rjArmHouses(slotKey, model) {
  const m = RJ_ARM_SLOTS.find((s) => s.key === slotKey)?.models.find((x) => x.name === model);
  return m ? m.houses : SIGMA_ONLY;
}
// MK possibles : le Sigma s'arrête à Mk III, les maisons montent à Mk IV.
export const rjArmMks = (house) => (house === 'Sigma' ? ['I', 'II', 'III'] : RJ_MKS);
// Nom canonique de la variante, tel que le wiki (et donc rj_armament.name) la nomme :
// Sigma → « Apoc Mk III », maison → « Zetki Apoc Mk IV », artillerie → nom nu.
export function rjVariantName(slotKey, model, house, mk) {
  if (!model) return null;
  if (rjIsFixed(slotKey)) return model;
  const tier = mk ? ` Mk ${mk}` : '';
  return house && house !== 'Sigma' ? `${house} ${model}${tier}` : `${model}${tier}`;
}

// ---------- Équipage ----------
export const RJ_ROLES = [
  { key: 'Pilot', code: 'PIL', desc: 'Flies the ship and fires the nose turret' },
  { key: 'Gunner', code: 'GUN', desc: 'Mans the side turrets against fighters' },
  { key: 'Defender', code: 'DEF', desc: 'Repels boarders inside the ship' },
  { key: 'Engineer', code: 'ENG', desc: 'Repairs the hull and refines at the forge' },
];

// CINQ compétences (et non six : « Engineering » n'existe pas — c'est Repair). Chacune a 5
// rangs ; `effects` donne le barème EXACT du wiki, index = rang (0..5).
// Nuance vérifiée : le wiki écrit l'accuracy de Gunnery avec 5 valeurs (« +15/30/45/60/75% »)
// là où toutes les autres pistes en donnent 6 ; le rang 0 sans bonus est le seul sens qui
// s'accorde avec le reste du barème → on préfixe un 0.
export const RJ_COMPETENCIES = [
  { key: 'piloting', label: 'Piloting', code: 'PIL', desc: 'Railjack top speed while this crewmate pilots',
    effects: [{ stat: 'Top speed', unit: '%', sign: '+', values: [0, 5, 10, 15, 20, 25] }] },
  { key: 'gunnery', label: 'Gunnery', code: 'GUN', desc: 'Swivel turret accuracy & heat while this crewmate gunners',
    effects: [
      { stat: 'Heat accretion', unit: '%', sign: '-', values: [0, 10, 20, 30, 40, 50] },
      { stat: 'Accuracy', unit: '%', sign: '+', values: [0, 15, 30, 45, 60, 75] },
    ] },
  { key: 'repair', label: 'Repair', code: 'RPR', desc: 'Hull repair speed & self-healing',
    effects: [
      { stat: 'Repair efficiency', unit: '%', sign: '+', values: [0, 10, 20, 30, 40, 50] },
      { stat: 'Heal rate', unit: '%', sign: '+', values: [0, 2, 4, 6, 8, 10] },
    ] },
  { key: 'combat', label: 'Combat', code: 'CBT', desc: 'Damage against boarders (no effect on enemy ships)',
    effects: [{ stat: 'Damage', unit: '%', sign: '+', values: [0, 40, 80, 120, 160, 200] }] },
  { key: 'endurance', label: 'Endurance', code: 'END', desc: 'Crewmate Health & Shields',
    effects: [
      { stat: 'Health', unit: '', sign: '+', values: [0, 300, 600, 900, 1200, 1500] },
      { stat: 'Shields', unit: '', sign: '+', values: [0, 100, 200, 300, 400, 500] },
    ] },
];

// Traits d'équipage d'élite : un Elite Crewmate en tire un au hasard, conditionné par sa
// compétence la mieux notée (`comp`). C'est le « passif » du membre. Vérifié wiki.
export const RJ_TRAITS = [
  { key: 'engine_tuner', comp: 'piloting', text: '+25% speed for Vidar/Lavan/Zetki engines' },
  { key: 'turret_tuner', comp: 'gunnery', text: '+50% damage for Vidar/Lavan/Zetki turrets' },
  { key: 'repair_sprint', comp: 'repair', text: 'Gain 50% Movement Speed for 10s after repairing' },
  { key: 'field_medic', comp: 'repair', text: 'Heal all teammates for 1000 Health when this crewmate drops below 30% Health (5 min cooldown)' },
  { key: 'last_ditch_crit', comp: 'combat', text: 'Increase Critical Damage by 300% while Health is below 50%' },
  { key: 'marksman', comp: 'combat', text: '+150% Critical Chance with Rifles/Pistols (additive with mods)' },
  { key: 'bulwark', comp: 'endurance', text: 'Activates a protective shield when taking near-lethal damage (60s cooldown)' },
  { key: 'vampiric', comp: 'endurance', text: 'Killing an enemy heals all nearby allies by 500 over 10s' },
];

// Elite Crewmates uniques, recrutables hors Ticker : compétences et trait imposés (vérifié
// wiki). Servent de préréglages en un clic — les points de Command s'ajoutent par-dessus.
export const RJ_ELITES = [
  { key: 'vena', name: 'Vena', from: 'Pontis Tower', desc: 'The queen of gore is ready to join the crew.',
    trait: 'vampiric', comp: { piloting: 0, gunnery: 2, repair: 0, combat: 5, endurance: 5 } },
  { key: 'ryoku', name: 'Ryoku', from: 'Pontis Tower', desc: "Scoria's most deadly assassin, aboard your Railjack to serve.",
    trait: 'last_ditch_crit', comp: { piloting: 0, gunnery: 2, repair: 2, combat: 5, endurance: 3 } },
  { key: 'latrox_une', name: 'Latrox Une', from: 'Necralisk', desc: 'Marooned Corpus researcher, happy to see a non-Infested face.',
    trait: 'bulwark', comp: { piloting: 0, gunnery: 0, repair: 5, combat: 3, endurance: 4 } },
  { key: 'jarka_lar', name: 'Jarka Lar', from: 'Pontis Tower', desc: 'Freed from the Grineer Queens, ready to join your crew.',
    trait: 'marksman', comp: { piloting: 0, gunnery: 2, repair: 0, combat: 5, endurance: 5 } },
];

export const RJ_CREW_SLOTS = 3;   // 3 membres d'équipage PNJ (Command 3/5 débloquent les 2e/3e)
export const RJ_COMP_MAX = 5;     // plafond par compétence
// Budget = points de départ + points de Command. 8 (crédits) / 10 (ressources) / 12 (élite),
// + jusqu'à 3 gagnés aux rangs 2/4/6 de l'intrinsèque Command → 15 au mieux (vérifié wiki).
export const RJ_COMP_BUDGET = 15;

// ---------- Plexus ----------
// Le Plexus est le « build » du Railjack : personnel au joueur, copié par l'équipage PNJ.
// 8 Integrated + 1 Aura consomment la capacité ; les 3 Battle et 3 Tactical n'en consomment
// AUCUNE (vérifié wiki + base : leur base_drain vaut 0). Battle/Tactical se déclinent en
// Defensive / Offensive / Super, un seul de chaque.
export const RJ_PLEXUS_TIERS = ['defensive', 'offensive', 'super'];
export const RJ_PLEXUS_SLOTS = [
  ...Array.from({ length: 8 }, (_, i) => ({ key: `i${i + 1}`, kind: 'integrated', label: `Integrated ${i + 1}` })),
  { key: 'aura', kind: 'aura', label: 'Aura' },
  ...RJ_PLEXUS_TIERS.map((t) => ({ key: `b_${t}`, kind: 'battle', tier: t, label: `Battle · ${t}` })),
  ...RJ_PLEXUS_TIERS.map((t) => ({ key: `t_${t}`, kind: 'tactical', tier: t, label: `Tactical · ${t}` })),
];
export const RJ_PLEXUS_SLOT_KEYS = RJ_PLEXUS_SLOTS.map((s) => s.key);
// Le Plexus arrive avec un Orokin Reactor DÉJÀ posé (wiki) → la capacité n'est pas un toggle :
// 30 de base × 2 = 60, plus le bonus d'Aura. Rang max 30.
export const RJ_PLEXUS_BASE_CAPACITY = 30;
// Polarités natives (wiki : « comes with Vazarin, Madurai and Naramon polarities »). Le wiki ne
// dit pas SUR QUELS slots — bug réel corrigé 2026-09-07 (signalé « toujours un gros problème
// d'ordre de mods/polarités », résolu contre une vraie capture croisée avec le fichier réel de
// l'utilisateur) : l'ex-placement « sur les 3 premiers Integrated » (i1/i2/i3) était un pur
// pari, jamais vérifié — et FAUX. Recalcul du coût des 8 mods de la capture (`polarityCost`,
// core.mjs) contre les valeurs affichées EN JEU isole précisément 3 slots à coût DEMI (native
// présente, coïncidant avec la polarité PROPRE du mod qui y est posé — un joueur optimise
// naturellement en plaçant un mod dont la polarité propre matche le natif du slot, capacité
// gratuite) et 5 slots à coût BRUT (aucune native, aucune Forma) : i2 (le mod qui y est posé a
// sa propre polarité `vazarin`, coût demi confirmé), i3 (`madurai`, coût demi confirmé), i5
// (`naramon`, coût demi confirmé) — les 3 polarités du wiki, mais PAS sur i1/i2/i3. Vérifié sur
// les 8 mods + l'Aura d'un vrai compte : zéro écart résiduel une fois ce placement corrigé (les
// 2 SEULS vrais Forma du fichier, sur 2 AUTRES slots, restent décodés séparément depuis
// `Polarity[]`, cf. resolveRailjackImport). Tout slot reste re-polarisable à la Forma côté front.
export const RJ_PLEXUS_NATIVE_POLARITIES = { i2: 'vazarin', i3: 'madurai', i5: 'naramon' };

// Position BRUTE (DE, `Configs[0].Upgrades[]` du Harness) → clé de slot Integrated (i1..i8) —
// bug réel corrigé 2026-09-07, signalé « toujours un gros problème d'ordre de mods/polarités »,
// résolu contre une capture d'écran RÉELLE en jeu croisée avec le vrai fichier de l'utilisateur.
// Le routage PAR CONTENU (plexus_type/plexus_group/signe du base_drain, cf. `plexusModFits`)
// suffit pour distinguer Aura/Battle/Tactical (chacun UNIQUEMENT identifiable par le mod lui-
// même, jamais ambigu) mais PAS pour numéroter les 8 slots « Integrated » entre eux — content ne
// dit jamais « ceci est i3 plutôt que i7 ». Vérifié sur un vrai fichier (15 entrées : 3 Battle +
// 3 Tactical + 8 Integrated + 1 Aura, DANS CET ORDRE FIXE) comparé position par position à une
// capture réelle : les 6 slots nommés (Battle/Tactical) occupent TOUJOURS les positions BRUTES
// 0-5 (`RJ_PLEXUS_TIERS.length*2`), le bloc Integrated les positions 6-13 — et EN SON SEIN, la
// MÊME convention DE déjà établie pour les slots généraux d'arme (`gen(n)`, src/config-import.mjs
// : « position 0 du tableau brut = DERNIER slot visuel ») s'applique : position brute 6 (1ʳᵉ du
// bloc) = i8 (DERNIER visuellement), position brute 13 (dernière du bloc) = i1 (PREMIER). Les 8
// mods de la capture retombent tous exactement à la position prédite par cette inversion, aucune
// exception — probable convention de sérialisation DE GÉNÉRIQUE (position 0 d'un bloc = dernier
// slot visuel), pas un hasard propre au Plexus. Utilise la POSITION ABSOLUE (pas un compteur de
// « Nᵉ mod Integrated rencontré ») pour rester correct même si un slot intérieur du bloc est vide
// (un `oid` null AU MILIEU du tableau reste à sa position, contrairement à un compteur qui
// dériverait tous les slots suivants d'un cran) — seule la toute fin du tableau peut être omise
// par DE (convention déjà vérifiée ailleurs), jamais l'intérieur.
export const RJ_PLEXUS_INTEGRATED_BLOCK_START = RJ_PLEXUS_TIERS.length * 2; // 6
export function plexusIntegratedSlotAtPosition(rawIndex) {
  const local = rawIndex - RJ_PLEXUS_INTEGRATED_BLOCK_START;
  return local >= 0 && local < 8 ? `i${8 - local}` : null;
}

// ---------- Normalisation (validation serveur) ----------
const ROLE_KEYS = new Set(RJ_ROLES.map((r) => r.key));
const TRAIT_KEYS = new Set(RJ_TRAITS.map((t) => t.key));
const HOUSE_SET = new Set(RJ_HOUSES);
const MK_SET = new Set(RJ_MKS);
const COMP_MK_SET = new Set(RJ_COMP_MKS);
const PLEXUS_SLOT_SET = new Set(RJ_PLEXUS_SLOT_KEYS);
const POLARITY_SET = new Set(['madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'penjaga', 'umbra', 'omni']);
const clampInt = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo; };

// Un armement : { model, house, mk }. Le modèle doit appartenir à la liste de l'emplacement,
// la maison doit fabriquer CETTE famille et le MK exister pour CETTE maison (pas de Sigma
// Mk IV, pas de Zetki Milati) — sinon on retombe sur le défaut le plus proche.
function cleanArmament(slot, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const model = slot.models.find((m) => m.name === raw.model)?.name || null;
  if (!model) return null; // sans modèle choisi, l'emplacement est « vide »
  if (slot.fixed) return { model, house: 'Sigma', mk: null };
  const houses = rjArmHouses(slot.key, model);
  const house = houses.includes(raw.house) ? raw.house : houses[0];
  const mks = rjArmMks(house);
  return { model, house, mk: mks.includes(raw.mk) ? raw.mk : mks[mks.length - 1] };
}
// Un composant : { house, mk } (pas de modèle, pas de Mk IV).
// `rolls` (2026-09-07, demandé un panneau de stats exact) : qualité de roll PAR STAT (0..1),
// connue UNIQUEMENT quand le composant vient d'un import réel (le fingerprint la porte) — jamais
// posée par la saisie manuelle (house/mk seuls, aucun roll à connaître). Objet libre (les clés
// sont des Tags DE, pas une liste fermée ici — la résolution Tag→stat nommé vit dans
// src/railjack-stats.mjs) : seule la FORME (nombres finis dans [0,1]) est validée.
function cleanRolls(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v);
    if (typeof k === 'string' && k && Number.isFinite(n) && n >= 0 && n <= 1) out[k] = n;
  }
  return Object.keys(out).length ? out : undefined;
}
function cleanComponent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!HOUSE_SET.has(raw.house) && !COMP_MK_SET.has(raw.mk)) return null;
  const rolls = cleanRolls(raw.rolls);
  return {
    house: HOUSE_SET.has(raw.house) ? raw.house : 'Sigma',
    mk: COMP_MK_SET.has(raw.mk) ? raw.mk : 'III',
    ...(rolls ? { rolls } : {}),
  };
}
// Un membre d'équipage : { name, role, trait, comp:{…}, weaponItemId }. Vide si rien n'est
// renseigné. `weaponItemId` (2026-09-07, demandé « leurs armes ») = id catalogue de l'arme
// personnelle assignée au membre — n'importe quelle arme POSSÉDÉE en jeu (aucune liste fermée côté
// jeu, contrairement à un armement de vaisseau) : validé ici uniquement comme un entier positif
// (module pur, sans base), re-vérifié contre `item` par routes/railjack.mjs (existence + `slot=
// 'Weapon'`).
function cleanCrew(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = (raw.name || '').toString().trim().slice(0, 40);
  const role = ROLE_KEYS.has(raw.role) ? raw.role : null;
  const trait = TRAIT_KEYS.has(raw.trait) ? raw.trait : null;
  const comp = {};
  let pts = 0;
  for (const c of RJ_COMPETENCIES) {
    const v = clampInt(raw.comp?.[c.key], 0, RJ_COMP_MAX);
    comp[c.key] = v; pts += v;
  }
  const weaponItemId = Number.isInteger(raw.weaponItemId) && raw.weaponItemId > 0 ? raw.weaponItemId : null;
  if (!name && !role && !trait && pts === 0 && !weaponItemId) return null; // slot vide → omis
  return { name, role, trait, comp, weaponItemId };
}
// Le rack Plexus : { slotKey: {id, rank, polarity} }. Les ids de mod ne sont PAS vérifiés ici
// (module pur, sans base) — routes/railjack.mjs les recoupe avec la table `mod`.
function cleanPlexus(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mods = {};
  const mIn = src.mods && typeof src.mods === 'object' ? src.mods : {};
  for (const key of RJ_PLEXUS_SLOT_KEYS) {
    const m = mIn[key];
    if (!m || typeof m !== 'object') continue;
    const id = Number(m.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    const e = { id, rank: clampInt(m.rank, 0, 10) };
    if (POLARITY_SET.has(m.polarity)) e.polarity = m.polarity;
    mods[key] = e;
  }
  const pols = {};
  const pIn = src.polarities && typeof src.polarities === 'object' ? src.polarities : {};
  for (const [key, val] of Object.entries(pIn)) {
    if (PLEXUS_SLOT_SET.has(key) && POLARITY_SET.has(val)) pols[key] = val;
  }
  return { mods, polarities: pols };
}

// Normalise tout le corps de configuration. Renvoie toujours un objet bien formé
// (emplacements absents = null, équipage = tableau aligné sur RJ_CREW_SLOTS).
export function cleanRailjack(body) {
  const b = body && typeof body === 'object' ? body : {};
  const armaments = {};
  for (const slot of RJ_ARM_SLOTS) armaments[slot.key] = cleanArmament(slot, b.armaments?.[slot.key]);
  const components = {};
  for (const slot of RJ_COMP_SLOTS) components[slot.key] = cleanComponent(b.components?.[slot.key]);
  const crewIn = Array.isArray(b.crew) ? b.crew : [];
  const crew = [];
  for (let i = 0; i < RJ_CREW_SLOTS; i++) crew.push(cleanCrew(crewIn[i]));
  return { armaments, components, crew, plexus: cleanPlexus(b.plexus) };
}

// Configuration vide par défaut (nouvel utilisateur, jamais sauvegardée).
export function emptyRailjack() {
  return cleanRailjack({});
}

// Catalogue STRUCTUREL (pas de chiffres : cf. en-tête). routes/railjack.mjs y greffe les
// stats d'armement, les tables de composant et les mods Plexus lus en base.
export const RJ_CATALOG = {
  houses: RJ_HOUSES.map((h) => ({ key: h, desc: RJ_HOUSE_DESC[h] })),
  mks: RJ_MKS,
  compMks: RJ_COMP_MKS,
  armSlots: RJ_ARM_SLOTS,
  compSlots: RJ_COMP_SLOTS,
  roles: RJ_ROLES,
  competencies: RJ_COMPETENCIES,
  traits: RJ_TRAITS,
  elites: RJ_ELITES,
  crewSlots: RJ_CREW_SLOTS,
  compMax: RJ_COMP_MAX,
  compBudget: RJ_COMP_BUDGET,
  plexusSlots: RJ_PLEXUS_SLOTS,
  plexusBaseCapacity: RJ_PLEXUS_BASE_CAPACITY,
  plexusNativePolarities: RJ_PLEXUS_NATIVE_POLARITIES,
};
