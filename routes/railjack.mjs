// routes/railjack.mjs — config Railjack unique par utilisateur : /api/railjack (GET/PUT).
// Toujours validée/normalisée serveur (cleanRailjack).

import { computeShipStats } from '../src/railjack-stats.mjs';
//
// Le catalogue renvoyé = STRUCTURE (src/railjack.mjs, module pur : familles, rôles,
// compétences, traits, slots du Plexus) + CHIFFRES lus en base (rj_armament, rj_component,
// mods Plexus), remplis à l'enrich depuis le wiki. Tables vides (base non ré-enrichie) → le
// front rend la console sans stats et le rack Plexus sans mods à proposer, sans casser.
// ~129 Ko de JSON, divisés par ~8 par le gzip de json() → une seule requête, pas de pagination.

// Mémoïsé : le catalogue est le MÊME pour tout le monde et ne bouge qu'à l'enrich (qui
// redémarre le process). Évite de relire/reparser 145 armements à chaque ouverture d'onglet.
let cached = null;

function buildCatalog(ctx) {
  if (cached) return cached;
  const { db, safeJson, RJ_CATALOG } = ctx;
  const armaments = db.prepare('SELECT name,family,house,mk,arm_slot,image_name,wiki_url,stats FROM rj_armament ORDER BY family,house,mk')
    .all().map((r) => ({ ...r, stats: safeJson(r.stats) }));
  const components = db.prepare('SELECT comp_slot,house,mk,stats,traits FROM rj_component ORDER BY comp_slot,house,mk')
    .all().map((r) => ({ ...r, stats: safeJson(r.stats) || [], traits: safeJson(r.traits) || [] }));
  // Mods du Plexus : classés par la passe wiki de l'enrich (plexus_type/plexus_group). Un mod
  // d'Aura se reconnaît à son drain NÉGATIF (il ajoute de la capacité), comme partout ailleurs
  // dans l'app — le groupe « Railjack Aura » du wiki le confirme mais ne le définit pas.
  const plexusMods = db.prepare(`SELECT id,name,rarity,polarity,base_drain,fusion_limit,max_stats,level_stats,image_name,wiki_url,plexus_type,plexus_group
    FROM mod WHERE plexus_type IS NOT NULL ORDER BY name`)
    .all().map((r) => ({ ...r, level_stats: safeJson(r.level_stats) || null }));
  cached = { ...RJ_CATALOG, armaments, components, plexusMods };
  return cached;
}

// Un mod Plexus va-t-il dans ce slot ? Integrated (drain > 0) et Aura (drain < 0) se distinguent
// par le SIGNE du drain ; Battle/Tactical par leur type ET leur palier (defensive/offensive/super).
export function plexusModFits(mod, slot) {
  if (slot.kind === 'integrated') return mod.plexus_type === 'integrated' && !(mod.base_drain < 0);
  if (slot.kind === 'aura') return mod.plexus_type === 'integrated' && mod.base_drain < 0;
  return mod.plexus_type === slot.kind && mod.plexus_group === slot.tier;
}

// cleanRailjack est PUR : il valide la FORME du rack Plexus mais ne peut savoir ni qu'un id de
// mod existe, ni qu'il a le droit d'aller dans CE slot. C'est fait ici, contre la base : un mod
// Battle ne peut pas occuper un slot Integrated, ni un mod « offensive » un slot « defensive ».
// Un id inconnu (mod retiré du jeu) est simplement retiré du rack.
export function pruneUnknownMods(ctx, config) {
  if (!Object.keys(config.plexus.mods).length) return config;
  const byId = new Map(buildCatalog(ctx).plexusMods.map((m) => [m.id, m]));
  const slots = new Map(ctx.RJ_CATALOG.plexusSlots.map((s) => [s.key, s]));
  for (const [key, entry] of Object.entries(config.plexus.mods)) {
    const mod = byId.get(entry.id);
    const slot = slots.get(key);
    if (!mod || !slot || !plexusModFits(mod, slot)) { delete config.plexus.mods[key]; continue; }
    // Un rang au-delà du vrai maximum du mod n'a pas de sens (cleanRailjack borne à 10 sans
    // connaître le mod). Les paliers de `level_stats` sont indexés par ce rang.
    const max = mod.fusion_limit > 0 ? mod.fusion_limit : 5;
    if (entry.rank > max) entry.rank = max;
  }
  return config;
}

// Arme personnelle d'un membre d'équipage (`crew[i].weaponItemId`, 2026-09-07, demandé « leurs
// armes ») : contrairement au rack Plexus (catalogue FERMÉ, `pruneUnknownMods` ci-dessus), le jeu
// permet d'assigner N'IMPORTE QUELLE arme Primary/Secondary/Melee possédée — pas de liste fixe à
// recouper, juste une vérification d'existence (id retiré du jeu → jamais un id fantôme qui
// planterait le rendu).
export function pruneCrewWeapons(ctx, config) {
  if (!config.crew.some((c) => c && c.weaponItemId)) return config;
  const { db } = ctx;
  for (const c of config.crew) {
    if (!c || !c.weaponItemId) continue;
    if (!db.prepare("SELECT 1 FROM item WHERE id=? AND slot='Weapon'").get(c.weaponItemId)) c.weaponItemId = null;
  }
  return config;
}
// Résout `weaponItemId` → objet d'affichage {id,name,category,image_name} pour la RÉPONSE JSON
// seule — ne touche JAMAIS `weaponItemId` lui-même (source de vérité persistée) ni ne mute `config`
// en place, pour ne jamais laisser ce champ dénormalisé fuiter dans ce qui est écrit en base
// (`JSON.stringify(config.crew)`, PUT ci-dessous) : un `weaponItem` caché deviendrait obsolète dès
// que l'objet catalogue change (renommage, image) sans qu'aucun code ne pense à le resynchroniser.
export function resolveCrewDisplay(ctx, crew) {
  const ids = crew.filter(Boolean).map((c) => c.weaponItemId).filter(Boolean);
  if (!ids.length) return crew;
  const { db } = ctx;
  const ph = ids.map(() => '?').join(',');
  const byId = new Map(db.prepare(`SELECT id,name,category,image_name FROM item WHERE id IN (${ph})`).all(...ids).map((r) => [r.id, r]));
  return crew.map((c) => (c && c.weaponItemId ? { ...c, weaponItem: byId.get(c.weaponItemId) || null } : c));
}
// Options du picker d'arme personnelle : armes Primary/Secondary/Melee RÉELLEMENT POSSÉDÉES —
// requête PAR UTILISATEUR (jamais mise dans `buildCatalog`, mémoïsé et PARTAGÉ entre tous les
// joueurs — la possession, elle, ne l'est pas).
function crewWeaponOptions(ctx, userId) {
  return ctx.db.prepare(`SELECT i.id,i.name,i.category,i.image_name FROM item i
    JOIN user_item u ON u.item_id=i.id AND u.user_id=?
    WHERE i.slot='Weapon' AND i.category IN ('Primary','Secondary','Melee') AND u.owned=1
    ORDER BY i.name COLLATE NOCASE`).all(userId);
}

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, safeJson, cleanRailjack, emptyRailjack } = ctx;

  if (seg[0] === 'railjack') {
    // GET /api/railjack — catalogue (options + chiffres) + config enregistrée (ou vide).
    if (!seg[1] && method === 'GET') {
      const row = db.prepare('SELECT armaments,components,crew,plexus FROM user_railjack WHERE user_id=?').get(user.id);
      const config = row
        ? cleanRailjack({
          armaments: safeJson(row.armaments), components: safeJson(row.components),
          crew: safeJson(row.crew), plexus: safeJson(row.plexus),
        })
        : emptyRailjack();
      const pruned = pruneCrewWeapons(ctx, pruneUnknownMods(ctx, config));
      const catalog = buildCatalog(ctx);
      return json(res, {
        catalog,
        config: { ...pruned, crew: resolveCrewDisplay(ctx, pruned.crew) },
        crewWeaponOptions: crewWeaponOptions(ctx, user.id),
        shipStats: computeShipStats(pruned.components, catalog.components),
      });
    }
    // PUT /api/railjack — enregistre la config (toujours validée/normalisée serveur).
    if (!seg[1] && method === 'PUT') {
      const b = await readBody(req);
      const config = pruneCrewWeapons(ctx, pruneUnknownMods(ctx, cleanRailjack(b)));
      db.prepare(`INSERT INTO user_railjack(user_id,armaments,components,crew,plexus,updated_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET armaments=excluded.armaments, components=excluded.components,
          crew=excluded.crew, plexus=excluded.plexus, updated_at=excluded.updated_at`)
        .run(user.id, JSON.stringify(config.armaments), JSON.stringify(config.components),
          JSON.stringify(config.crew), JSON.stringify(config.plexus), new Date().toISOString());
      return json(res, {
        config: { ...config, crew: resolveCrewDisplay(ctx, config.crew) },
        crewWeaponOptions: crewWeaponOptions(ctx, user.id),
        shipStats: computeShipStats(config.components, buildCatalog(ctx).components),
      });
    }
  }
}
