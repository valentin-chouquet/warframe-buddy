// routes/players.mjs — profils publics en LECTURE SEULE : /api/players(/:username(/catalog|
// /helminth|/railjack|/modular)). Aucune écriture (GET only) ; cible doit être publique (ou soi).
//
// Enregistré AVANT la barrière d'auth (server.mjs) : `user` peut être null.
//   - un PROFIL NOMMÉ (`/api/players/:username…`) est lisible SANS session, comme un build
//     partagé — posséder le lien fait foi, et le profil est public par choix de son propriétaire ;
//   - l'ANNUAIRE (`/api/players`) reste réservé aux connectés : cocher « Public profile » n'a
//     jamais voulu dire « listable/scrapable par n'importe quel visiteur ».
//
// Sous-routes ADMIN-ONLY (/mods, /arcanes, /rivens, /loadouts, /tasks, /goals) : contenu jamais
// montré à un visiteur normal même sur un profil public (hors du périmètre produit des profils
// partagés) — réservées à `viewingAsAdmin`, réutilisent les fonctions déjà scopées par userId des
// domaines respectifs plutôt que de dupliquer leur logique.

import { modsCollectionFor, arcanesCollectionFor } from './catalog.mjs';
import { listRivens } from './rivens.mjs';
import { pruneCrewWeapons, resolveCrewDisplay } from './railjack.mjs';

export async function handle(ctx, req, res, seg, method, url, user, mainlineMajor) {
  const {
    json, db, buildCatalog, safeJson, listModular, cleanRailjack, emptyRailjack, RJ_CATALOG,
    resolvePublicLinks, EXCALIBUR_PRIME_UNAME, isAdmin, listLoadouts, goalToJson, TASKS, customTaskToCatalog,
  } = ctx;

  if (seg[0] === 'players') {
    // GET /api/players — annuaire des profils publics (avec quelques stats). Connectés seuls.
    if (!seg[1] && method === 'GET') {
      if (!user) return json(res, { error: 'not authenticated' }, 401);
      // Le compte de chaque ligne suit la préférence Excalibur Prime DE CE JOUEUR (u.hide_excalibur_prime,
      // pas celle du visiteur) : sa collection, son choix — corrélé par ligne pour l'annuaire entier.
      const rows = db.prepare(`
        SELECT u.id, u.username, u.avatar,
               (SELECT COUNT(*) FROM user_item ui JOIN item i ON i.id=ui.item_id
                WHERE ui.user_id=u.id AND ui.owned=1 AND (u.hide_excalibur_prime=0 OR i.unique_name != ?)) AS owned,
               (SELECT COUNT(*) FROM config c WHERE c.user_id=u.id) AS configs
        FROM app_user u WHERE u.is_public=1 ORDER BY u.username COLLATE NOCASE`).all(EXCALIBUR_PRIME_UNAME);
      return json(res, { players: rows.map((r) => ({ ...r, isSelf: r.id === user.id })) });
    }
    // À partir d'ici : un profil cible. On exige qu'il soit public (ou que ce soit le sien).
    const uname = decodeURIComponent(seg[1]);
    const target = db.prepare('SELECT id, username, avatar, is_public, hide_excalibur_prime FROM app_user WHERE username=? COLLATE NOCASE').get(uname);
    if (!target) return json(res, { error: 'No such player.' }, 404);
    const isSelf = !!user && target.id === user.id; // visiteur anonyme : jamais « soi »
    const viewingAsAdmin = !isSelf && isAdmin(user); // admin : contourne is_public, jamais listé comme "soi"
    if (!target.is_public && !isSelf && !viewingAsAdmin) return json(res, { error: 'This profile is private.' }, 403);

    // GET /api/players/:username — entête de profil (avatar + stats).
    if (!seg[2] && method === 'GET') {
      const excalClause = target.hide_excalibur_prime ? `AND i.unique_name != '${EXCALIBUR_PRIME_UNAME}'` : '';
      const owned = db.prepare(`SELECT COUNT(*) c FROM user_item u JOIN item i ON i.id=u.item_id WHERE u.user_id=? AND u.owned=1 ${excalClause}`).get(target.id).c;
      const configs = db.prepare('SELECT COUNT(*) c FROM config WHERE user_id=?').get(target.id).c;
      const configsWip = db.prepare("SELECT COUNT(*) c FROM config WHERE user_id=? AND (status='in_progress' OR status IS NULL)").get(target.id).c;
      const configsToBuild = db.prepare("SELECT COUNT(*) c FROM config WHERE user_id=? AND status='to_build'").get(target.id).c;
      const configsDone = db.prepare("SELECT COUNT(*) c FROM config WHERE user_id=? AND status='done'").get(target.id).c;
      const helminthOwned = db.prepare('SELECT COUNT(*) c FROM user_helminth WHERE user_id=? AND owned=1').get(target.id).c;
      return json(res, { username: target.username, avatar: target.avatar, is_public: !!target.is_public, isSelf, viewingAsAdmin, owned, configs, configsWip, configsToBuild, configsDone, helminthOwned });
    }
    // GET /api/players/:username/catalog — arsenal possédé + configs (read-only).
    if (seg[2] === 'catalog' && method === 'GET') {
      const data = buildCatalog(target.id, url.searchParams, { ownedOnly: true });
      // Les notes PERSO par item ne sont pas destinées au public (≠ notes de config = rôle de
      // build, volontairement partagées) → on ne les expose pas dans le profil public.
      for (const it of data.items) it.user_notes = '';
      return json(res, data);
    }
    // GET /api/players/:username/helminth — Warframes subsumées (read-only).
    if (seg[2] === 'helminth' && method === 'GET') {
      const rows = db.prepare(`
        SELECT i.id, i.name, i.base_name, i.image_name, i.subsumed_ability, i.abilities, h.chosen_ability
        FROM item i JOIN user_helminth h ON h.item_id=i.id AND h.user_id=?
        WHERE h.owned=1 AND i.is_subsumable=1 AND i.slot != 'Necramech' ORDER BY i.base_name COLLATE NOCASE`).all(target.id);
      return json(res, {
        abilities: rows.map((r) => {
          const chosenName = r.chosen_ability || r.subsumed_ability || null;
          const allAbilities = safeJson(r.abilities) || [];
          const abilityDef = allAbilities.find((a) => a.name.toLowerCase() === chosenName?.toLowerCase()) || null;
          return {
            id: r.id, name: r.name, base_name: r.base_name, image_name: r.image_name, owned: true,
            chosen_ability: chosenName,
            ability_data: abilityDef ? { description: abilityDef.description, imageName: abilityDef.imageName } : null,
          };
        }),
      });
    }
    // GET /api/players/:username/railjack — config Railjack (read-only).
    if (seg[2] === 'railjack' && method === 'GET') {
      const row = db.prepare('SELECT armaments,components,crew FROM user_railjack WHERE user_id=?').get(target.id);
      const config = row
        ? pruneCrewWeapons(ctx, cleanRailjack({ armaments: safeJson(row.armaments), components: safeJson(row.components), crew: safeJson(row.crew) }))
        : emptyRailjack();
      // Arme personnelle d'équipage (cf. routes/railjack.mjs) : résolue pour l'affichage ici aussi
      // — un visiteur lisant un profil public doit voir le nom/l'image, pas juste un id opaque.
      return json(res, { catalog: RJ_CATALOG, config: { ...config, crew: resolveCrewDisplay(ctx, config.crew) } });
    }
    // GET /api/players/:username/links/:id — liens read-only d'un item (exaltées d'une frame,
    // arme signature d'une sentinelle…) avec les builds du joueur sur l'objet lié.
    if (seg[2] === 'links' && seg[3] && method === 'GET') {
      const it = db.prepare('SELECT id,category,slot FROM item WHERE id=?').get(+seg[3]);
      if (!it) return json(res, { error: 'not found' }, 404);
      return json(res, { links: resolvePublicLinks(it, target.id) });
    }
    // GET /api/players/:username/modular — modulaires assemblés + builds (read-only).
    if (seg[2] === 'modular' && method === 'GET') {
      return json(res, { mainlineMajor, items: listModular(target.id, mainlineMajor) });
    }

    // Au-delà : sections réservées à l'admin en train de consulter un profil (jamais montrées à
    // un visiteur normal, public ou non — hors périmètre du profil "partagé").
    if (['mods', 'arcanes', 'rivens', 'loadouts', 'tasks', 'goals'].includes(seg[2]) && !viewingAsAdmin) {
      return json(res, { error: 'Access restricted to administrator.' }, 403);
    }
    // GET /api/players/:username/mods — collection Mods (admin only).
    if (seg[2] === 'mods' && method === 'GET') return json(res, modsCollectionFor(ctx, target.id));
    // GET /api/players/:username/arcanes — collection Arcanes (admin only).
    if (seg[2] === 'arcanes' && method === 'GET') return json(res, arcanesCollectionFor(ctx, target.id));
    // GET /api/players/:username/rivens — inventaire rivens gradé (admin only).
    if (seg[2] === 'rivens' && method === 'GET') return json(res, { items: listRivens(ctx, target.id) });
    // GET /api/players/:username/loadouts — presets d'arsenal (admin only).
    if (seg[2] === 'loadouts' && method === 'GET') return json(res, { items: listLoadouts(target.id) });
    // GET /api/players/:username/tasks — checklist daily/weekly/perso + état (admin only).
    if (seg[2] === 'tasks' && method === 'GET') {
      const rows = db.prepare('SELECT task_id,checked,checked_at,hidden,notify,position FROM user_task WHERE user_id=?').all(target.id);
      const state = {};
      for (const r of rows) state[r.task_id] = { checked: !!r.checked, checked_at: r.checked_at, hidden: !!r.hidden, notify: !!r.notify, position: r.position };
      const tasks = { daily: [...TASKS.daily], weekly: [...TASKS.weekly], other: [...TASKS.other] };
      for (const c of db.prepare('SELECT * FROM user_custom_task WHERE user_id=? ORDER BY position,id').all(target.id)) {
        (tasks[c.category] || tasks.other).push(customTaskToCatalog(c));
      }
      return json(res, { tasks, state });
    }
    // GET /api/players/:username/goals — Kanban d'objectifs (admin only).
    if (seg[2] === 'goals' && method === 'GET') {
      const rows = db.prepare(`SELECT * FROM user_goal WHERE user_id=?
        ORDER BY CASE status WHEN 'todo' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, position, id`).all(target.id);
      return json(res, { goals: rows.map(goalToJson) });
    }
    return json(res, { error: 'unknown player route' }, 404);
  }
}
