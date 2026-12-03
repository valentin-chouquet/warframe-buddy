// routes/loadouts.mjs — LOADOUTS (presets d'arsenal façon in-game) : /api/loadouts(/options|/:id).
// Un loadout référence des objets EXISTANTS de l'arsenal par slot (Warframe + armes + compagnon +
// Arch-Gun+Focus+Amp — 'warframe', défaut) OU (Archwing/Arch-Gun/Arch-Melee/Necramech — 'vehicle',
// cf. VEHICLE_LOADOUT_SLOTS/src/loadout.mjs, 2026-09-04) OU les 12 slots des deux réunis dans UNE
// SEULE ligne ('combined', cf. COMBINED_LOADOUT_SLOTS, 2026-09-05) + optionnellement un de leurs
// builds. Routes mutantes scopées user.id. `kind` est IMMUABLE après création — un loadout ne
// change jamais de nature, jamais accepté en PUT (`own.kind` seul fait foi).
const VALID_KINDS = new Set(['warframe', 'vehicle', 'combined']);

// Valide un id de loadout LIÉ (2026-09-06, lien permanent Combined→Warframe/Vehicle) : jamais de
// confiance aveugle dans un id venu du client — doit appartenir à CET utilisateur et être du BON
// kind, sinon repli `null` (jamais un lien bancal stocké). Partagée POST (création) / PUT (édition).
function cleanLoadoutLink(db, userId, val, wantKind) {
  const n = Number(val);
  if (!Number.isInteger(n) || n <= 0) return null;
  const src = db.prepare('SELECT id FROM user_loadout WHERE id=? AND user_id=? AND kind=?').get(n, userId, wantKind);
  return src ? src.id : null;
}

// Lien permanent Combined→Warframe/Vehicle : PROPAGATION en écriture (2026-09-09, signalé « je ne
// peux pas ajouter un élément sur mon loadout combined et le faire changer sur la config composant
// ce loadout combined, ex. ajouter un Amp sur le Combined Chroma → pas répercuté sur le loadout
// Warframe Chroma seul »). `resolveLoadout` substitue déjà les clés liées EN LECTURE depuis la
// source à chaque affichage (cf. son commentaire) — un édit posé UNIQUEMENT sur la colonne `slots`
// du Combined lui-même était donc invisible dès la lecture suivante, sans jamais atteindre la
// source : éditer un slot lié depuis l'éditeur Combined ne pouvait structurellement jamais
// persister nulle part. Fix : quand une moitié est LIÉE, les clés de CETTE moitié présentes dans
// `slots` (body de la requête) sont validées et écrites sur la ligne SOURCE elle-même — même
// `cleanLoadoutSlots` que si l'utilisateur éditait ce loadout directement, jamais une confiance
// aveugle. Le Combined garde en plus sa PROPRE copie (écrite par l'appelant comme avant, cf.
// commentaire de resolveLoadout : rester stale/inutilisée tant que le lien tient est sans
// conséquence) — sert de repli fidèle si le lien est retiré plus tard.
// BUG RÉEL évité en vérifiant (jamais livré) : `wasLinkWarframeId`/`wasLinkVehicleId` = le lien
// TEL QU'IL ÉTAIT AVANT cette requête (own.link_warframe_id à la création = toujours absent ; en
// édition, la valeur en base avant l'UPDATE). Ne propage QUE si le lien ÉTAIT DÉJÀ posé à
// l'identique avant cette requête — jamais sur la requête qui l'établit/le change. Raison :
// `loDraft.slots` envoyé par le front est TOUJOURS l'état COMPLET actuel du brouillon ; à la
// création d'un lien tout neuf (ou juste après avoir changé de lien), ce brouillon n'a PAS ENCORE
// été rechargé depuis l'état résolu de la NOUVELLE source (le front le fait dans un round-trip
// séparé juste après, cf. renderLoadoutEditor) — propager à ce moment-là aurait écrit un body
// vide/périmé PAR-DESSUS les vraies données de la source, l'EFFAÇANT (reproduit puis corrigé avant
// livraison : créer un Combined lié à un Warframe déjà rempli, en une seule requête, vidait ce
// Warframe). Un save ULTÉRIEUR (lien inchangé depuis la requête précédente) porte lui un
// `loDraft.slots` fidèle (rechargé entre-temps) — propagation sûre.
function propagateLinkedLoadoutSlots(db, cleanLoadoutSlots, userId, rawSlots, linkWarframeId, linkVehicleId, wasLinkWarframeId, wasLinkVehicleId) {
  if (!rawSlots || typeof rawSlots !== 'object') return;
  if (linkWarframeId && linkWarframeId === wasLinkWarframeId) {
    const wfSlots = cleanLoadoutSlots(userId, rawSlots, 'warframe');
    db.prepare('UPDATE user_loadout SET slots=? WHERE id=? AND user_id=?').run(wfSlots, linkWarframeId, userId);
  }
  if (linkVehicleId && linkVehicleId === wasLinkVehicleId) {
    const vehRaw = {};
    for (const k of Object.keys(rawSlots)) if (k.startsWith('veh_')) vehRaw[k.slice(4)] = rawSlots[k];
    const vehSlots = cleanLoadoutSlots(userId, vehRaw, 'vehicle');
    db.prepare('UPDATE user_loadout SET slots=? WHERE id=? AND user_id=?').run(vehSlots, linkVehicleId, userId);
  }
}

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, listLoadouts, loadoutOptions, loadoutBuild, loadoutModularBuild, cleanLoadoutSlots, resolveLoadout } = ctx;

  // GET /api/loadouts/options?slot=<key>&kind= — palette du picker (objets possédés + builds pour ce slot).
  if (seg[0] === 'loadouts' && seg[1] === 'options' && method === 'GET') {
    const slot = url.searchParams.get('slot');
    const kind = VALID_KINDS.has(url.searchParams.get('kind')) ? url.searchParams.get('kind') : 'warframe';
    return json(res, { slot, items: loadoutOptions(user.id, slot, kind) });
  }

  // GET /api/loadouts/build?item=&config= (ou ?modular=&config=) — build résolu d'un slot pour le
  // récap de stats live (Warframe seul : Vehicle n'a pas de récap agrégé dans ce chantier, cf.
  // docs/features.md). `modular=` (2026-09-08, demandé « pourquoi exclure les modulars des récaps
  // de loadout ? ») route vers `loadoutModularBuild` (user_modular/user_modular_config, séquence
  // d'id SÉPARÉE de `item` — jamais mélangée avec `item=`, cf. son commentaire dans server.mjs).
  if (seg[0] === 'loadouts' && seg[1] === 'build' && method === 'GET') {
    // `config` OMIS (2026-09-06, cf. renderLoadoutRecap synthetic entries) = arme exaltée/Claws
    // jamais construite, PAS une requête malformée : `loadoutBuild`/`loadoutModularBuild` renvoient
    // alors les stats de BASE seules (aucun mod/arcane/helminth/shard à superposer).
    const configParam = url.searchParams.get('config');
    const configId = configParam && /^\d+$/.test(configParam) ? +configParam : null;
    const modularParam = url.searchParams.get('modular');
    if (modularParam) {
      const modularId = +modularParam;
      if (!modularId) return json(res, { error: 'bad_request' }, 400);
      const build = loadoutModularBuild(user.id, modularId, configId);
      if (!build) return json(res, { error: 'not_found' }, 404);
      return json(res, { build });
    }
    const itemId = +url.searchParams.get('item');
    if (!itemId) return json(res, { error: 'bad_request' }, 400);
    const build = loadoutBuild(user.id, itemId, configId);
    if (!build) return json(res, { error: 'not_found' }, 404);
    return json(res, { build });
  }

  // GET /api/loadouts?kind= — loadouts de l'utilisateur (résolus). kind omis = tous les kinds
  // mélangés (capacité générique gardée, plus utilisée par le front depuis que Combined est un
  // vrai kind à part entière — cf. COMBINED_LOADOUT_SLOTS).
  if (seg[0] === 'loadouts' && !seg[1] && method === 'GET') {
    const kindParam = url.searchParams.get('kind');
    const kind = VALID_KINDS.has(kindParam) ? kindParam : null;
    return json(res, { items: listLoadouts(user.id, kind) });
  }

  // POST /api/loadouts — créer {name,icon,slots,notes,kind?,link_warframe_id?,link_vehicle_id?}.
  // kind fixé à la création SEULE. Les 2 derniers (2026-09-06, lien permanent) ne prennent effet
  // que si kind==='combined' — silencieusement ignorés sinon (colonne toujours NULL ailleurs).
  if (seg[0] === 'loadouts' && !seg[1] && method === 'POST') {
    const b = await readBody(req);
    const name = ((b.name || '').trim() || 'Loadout').slice(0, 80);
    const icon = typeof b.icon === 'string' && b.icon ? b.icon.slice(0, 200) : null;
    const kind = VALID_KINDS.has(b.kind) ? b.kind : 'warframe';
    const slots = cleanLoadoutSlots(user.id, b.slots, kind);
    const linkWarframeId = kind === 'combined' && b.link_warframe_id != null ? cleanLoadoutLink(db, user.id, b.link_warframe_id, 'warframe') : null;
    const linkVehicleId = kind === 'combined' && b.link_vehicle_id != null ? cleanLoadoutLink(db, user.id, b.link_vehicle_id, 'vehicle') : null;
    // Pas de propagation ici : une CRÉATION n'a jamais de lien « déjà posé avant cette requête »
    // (cf. commentaire de propagateLinkedLoadoutSlots) — un lien posé dès la création ne peut donc
    // jamais propager, par construction, jamais appelée pour ce cas.
    const pos = db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_loadout WHERE user_id=?').get(user.id).p;
    const r = db.prepare('INSERT INTO user_loadout(user_id,name,icon,slots,notes,position,created_at,kind,link_warframe_id,link_vehicle_id) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(user.id, name, icon, slots, (b.notes || '').slice(0, 500), pos, new Date().toISOString(), kind, linkWarframeId, linkVehicleId);
    return json(res, { id: Number(r.lastInsertRowid) });
  }

  // PUT/DELETE /api/loadouts/:id — éditer (name/icon/slots/notes) ou supprimer (propriété vérifiée).
  if (seg[0] === 'loadouts' && /^\d+$/.test(seg[1] || '') && !seg[2]) {
    const id = +seg[1];
    const own = db.prepare('SELECT * FROM user_loadout WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    if (method === 'DELETE') { db.prepare('DELETE FROM user_loadout WHERE id=?').run(id); return json(res, { ok: true }); }
    if (method === 'PUT') {
      const b = await readBody(req);
      const name = ((b.name || '').trim() || 'Loadout').slice(0, 80);
      // PUT = remplacement complet, mais le front n'envoie que {name,slots} (rename, save). Ne PAS
      // écraser icon/notes quand la clé est absente ; `key in b` distingue « omis » (préserve) de
      // « explicitement vidé » (null/'').
      const icon = 'icon' in b ? (typeof b.icon === 'string' && b.icon ? b.icon.slice(0, 200) : null) : own.icon;
      const notes = 'notes' in b ? (b.notes || '').slice(0, 500) : (own.notes || '');
      // `kind` du body IGNORÉ : celui déjà en base fait foi (immuable, cf. commentaire de tête).
      const slots = cleanLoadoutSlots(user.id, b.slots, own.kind || 'warframe');
      // Lien permanent Combined→Warframe/Vehicle (2026-09-06, demandé « transforme le raccourci en
      // lien permanent ») : `null` explicite dans le body = déliage volontaire ; clé absente =
      // valeur actuelle préservée (même convention que icon/notes ci-dessus). Seul un loadout
      // 'combined' peut poser un lien ; sur les 2 autres kinds la colonne reste toujours NULL.
      const linkWarframeId = own.kind === 'combined' && 'link_warframe_id' in b
        ? (b.link_warframe_id == null ? null : cleanLoadoutLink(db, user.id, b.link_warframe_id, 'warframe'))
        : own.link_warframe_id;
      const linkVehicleId = own.kind === 'combined' && 'link_vehicle_id' in b
        ? (b.link_vehicle_id == null ? null : cleanLoadoutLink(db, user.id, b.link_vehicle_id, 'vehicle'))
        : own.link_vehicle_id;
      if (own.kind === 'combined') propagateLinkedLoadoutSlots(db, cleanLoadoutSlots, user.id, b.slots, linkWarframeId, linkVehicleId, own.link_warframe_id, own.link_vehicle_id);
      // `is_auto_import` NE se remet PLUS à 0 ici (cf. PUT /api/loadouts/:id/auto-import
      // ci-dessous, geste explicite demandé à la place d'un effacement automatique).
      db.prepare('UPDATE user_loadout SET name=?, icon=?, slots=?, notes=?, link_warframe_id=?, link_vehicle_id=? WHERE id=?')
        .run(name, icon, slots, notes, linkWarframeId, linkVehicleId, id);
      return json(res, { loadout: resolveLoadout(db.prepare('SELECT * FROM user_loadout WHERE id=?').get(id)) });
    }
  }

  // PUT /api/loadouts/:id/auto-import — bouton « Mark as reviewed » du chip « Auto imported »
  // (2026-09-05, demandé), même geste explicite que routes/configs.mjs. Toujours 0.
  if (seg[0] === 'loadouts' && /^\d+$/.test(seg[1] || '') && seg[2] === 'auto-import' && method === 'PUT') {
    const id = +seg[1];
    const own = db.prepare('SELECT user_id FROM user_loadout WHERE id=?').get(id);
    if (!own || own.user_id !== user.id) return json(res, { error: 'forbidden' }, 403);
    db.prepare('UPDATE user_loadout SET is_auto_import=0 WHERE id=?').run(id);
    return json(res, { ok: true });
  }
}
