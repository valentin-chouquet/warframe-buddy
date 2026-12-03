// src/auth.mjs — Authentification sans dépendance : hachage scrypt + sessions + cookies.
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { getDb } from './db.mjs';

const SESSION_DAYS = 30;
// Session invité longue durée : la persistance « sauvegarde du navigateur » repose sur ce
// cookie (httpOnly, comme un vrai compte). Pas d'expiration auto voulue pour l'instant → on
// pose une échéance très lointaine (10 ans) plutôt qu'un vrai « jamais » (le schéma exige
// expires_at NOT NULL et userFromToken compare la date).
export const GUEST_SESSION_DAYS = 3650;
export const COOKIE_NAME = 'wf_sid';

// Le jeton de session est un secret de type « bearer » : quiconque le possède est
// authentifié. On ne le stocke donc JAMAIS en clair en base — on n'y garde que son
// empreinte SHA-256. Le jeton brut ne vit que dans le cookie du client. Ainsi une
// fuite de la base (dump SQL, sauvegarde volée) ne permet pas de rejouer les sessions.
function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

// ---- Mots de passe (scrypt) ----
function hash(pw, saltHex) {
  return scryptSync(pw, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}
export function createUser(username, password) {
  const db = getDb();
  const salt = randomBytes(16).toString('hex');
  const pw_hash = hash(password, salt);
  const r = db.prepare('INSERT INTO app_user(username,pw_hash,pw_salt,created_at) VALUES(?,?,?,?)')
    .run(username, pw_hash, salt, new Date().toISOString());
  return { id: Number(r.lastInsertRowid), username, is_admin: 0, avatar: null, is_public: 0, is_guest: 0, hide_excalibur_prime: 0 };
}
// Crée un compte INVITÉ : aucun identifiant demandé (pw_hash/pw_salt vides → jamais
// connectable par mot de passe, cf. verifyUser). Le pseudo est un jeton unique généré
// (`guest-<hex>`) — l'utilisateur en choisira un vrai au « claim ». On réessaie sur la rare
// collision de pseudo (contrainte UNIQUE).
export function createGuestUser() {
  const db = getDb();
  const stmt = db.prepare('INSERT INTO app_user(username,pw_hash,pw_salt,created_at,is_guest) VALUES(?,?,?,?,1)');
  const now = new Date().toISOString();
  for (let i = 0; i < 5; i++) {
    const username = 'guest-' + randomBytes(6).toString('hex');
    try {
      const r = stmt.run(username, '', '', now);
      return { id: Number(r.lastInsertRowid), username, is_admin: 0, avatar: null, is_public: 0, is_guest: 1, hide_excalibur_prime: 0 };
    } catch (e) {
      if (!/UNIQUE/i.test(String(e && e.message))) throw e; // collision de pseudo : on retente
    }
  }
  throw new Error('could not allocate a guest username');
}
// Promeut un compte invité en vrai compte : pose username + mot de passe, is_guest→0. Les
// DONNÉES (possession, builds, tâches…) restent attachées au même id → rien à migrer. Refuse
// si l'id n'est pas un invité (un vrai compte ne se ré-inscrit pas). L'unicité du pseudo est
// vérifiée par l'appelant (userExists) ET garantie par la contrainte UNIQUE (retour false ici).
export function claimGuest(userId, username, password) {
  const db = getDb();
  const u = db.prepare('SELECT id, is_guest, hide_excalibur_prime FROM app_user WHERE id=?').get(userId);
  if (!u || !u.is_guest) return null;
  const salt = randomBytes(16).toString('hex');
  try {
    db.prepare('UPDATE app_user SET username=?, pw_hash=?, pw_salt=?, is_guest=0 WHERE id=?')
      .run(username, hash(password, salt), salt, userId);
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) return false; // pseudo pris (course)
    throw e;
  }
  return { id: userId, username, is_admin: 0, avatar: null, is_public: 0, is_guest: 0, hide_excalibur_prime: u.hide_excalibur_prime };
}
export function verifyUser(username, password) {
  const db = getDb();
  const u = db.prepare('SELECT * FROM app_user WHERE username=?').get(username);
  if (!u) return null;
  // Un invité n'a pas de mot de passe (hachage vide) → jamais connectable ainsi.
  if (u.is_guest || !u.pw_hash) return null;
  const candidate = Buffer.from(hash(password, u.pw_salt), 'hex');
  const actual = Buffer.from(u.pw_hash, 'hex');
  if (candidate.length !== actual.length || !timingSafeEqual(candidate, actual)) return null;
  return { id: u.id, username: u.username, is_admin: u.is_admin, avatar: u.avatar, is_public: u.is_public, is_guest: 0, hide_excalibur_prime: u.hide_excalibur_prime };
}
export function userExists(username) {
  return !!getDb().prepare('SELECT 1 FROM app_user WHERE username=?').get(username);
}

// ---- Administration des comptes (CLI, voir scripts/admin.mjs) ----
// La colonne username est UNIQUE COLLATE NOCASE : tous les lookups sont insensibles
// à la casse, comme à la connexion.
export function listUsers() {
  return getDb().prepare('SELECT id, username, created_at, is_admin FROM app_user ORDER BY id').all();
}
export function getUserById(id) {
  return getDb().prepare('SELECT id, username, created_at, is_admin FROM app_user WHERE id=?').get(id) || null;
}
// Promeut ou révoque un administrateur (drapeau is_admin en base).
export function setAdmin(username, isAdmin) {
  return getDb().prepare('UPDATE app_user SET is_admin=? WHERE username=?')
    .run(isAdmin ? 1 : 0, username).changes > 0;
}
// Redéfinit le mot de passe (même schéma scrypt que createUser) et invalide les
// sessions existantes de l'utilisateur — il devra se reconnecter.
export function setPassword(username, password) {
  const db = getDb();
  const u = db.prepare('SELECT id FROM app_user WHERE username=?').get(username);
  if (!u) return false;
  const salt = randomBytes(16).toString('hex');
  db.prepare('UPDATE app_user SET pw_hash=?, pw_salt=? WHERE id=?').run(hash(password, salt), salt, u.id);
  db.prepare('DELETE FROM session WHERE user_id=?').run(u.id);
  return true;
}
// Supprime le compte ; les sessions, possessions, configs et Helminth associés
// partent en cascade (ON DELETE CASCADE + PRAGMA foreign_keys=ON).
export function deleteUser(username) {
  return getDb().prepare('DELETE FROM app_user WHERE username=?').run(username).changes > 0;
}
export function renameUser(oldName, newName) {
  return getDb().prepare('UPDATE app_user SET username=? WHERE username=?').run(newName, oldName).changes > 0;
}

// Efface le badge "New" (`is_new`) restant sur les 5 tables qui le portent, pour UN compte
// (2026-09-19, demandé « je ne comprends pas pourquoi j'ai toujours le badge » — le point de
// notification restait allumé sur un vrai compte sans qu'AUCUN code n'ait de bug : `is_new` est
// posé UNIQUEMENT à l'import, et son 1ᵉʳ gros import réel avait légitimement marqué des centaines
// de lignes d'un coup, avant même que ce badge n'existe — aucun utilisateur ne peut raisonnablement
// survoler des centaines de cartes une par une pour l'éteindre). Le correctif appliqué EN DIRECT ce
// jour-là (via une requête ad hoc, jamais reproductible par l'utilisateur lui-même) ne touchait que
// la copie LOCALE de la base dans l'environnement de dev — jamais la vraie base de PRODUCTION
// (gitignorée, jamais synchronisée par le déploiement, cf. .github/workflows/deploy.yml) — d'où le
// badge resté allumé sur le vrai site malgré le "fix". Cette commande donne à l'utilisateur (ou
// quiconque a accès SSH au serveur réel) un moyen RÉPÉTABLE et sûr d'appliquer le même nettoyage
// directement sur sa propre instance, sans jamais toucher aux données de jeu/build elles-mêmes —
// seulement l'état d'affichage "vu/pas vu".
export function clearNewBadges(username) {
  const db = getDb();
  const user = db.prepare('SELECT id FROM app_user WHERE username=?').get(username);
  if (!user) return null;
  const tables = [
    ['user_item', 'user_id'], ['config', 'user_id'], ['user_modular_config', 'user_id'],
    ['user_cosmetic', 'user_id'], ['user_glyph', 'user_id'], ['user_honorific', 'user_id'],
  ];
  const counts = {};
  for (const [table, col] of tables) {
    counts[table] = db.prepare(`UPDATE ${table} SET is_new=0 WHERE ${col}=? AND is_new=1`).run(user.id).changes;
  }
  return counts;
}

// ---- Sessions ----
// La colonne `session.token` stocke l'EMPREINTE du jeton, pas le jeton lui-même.
export function createSession(userId, days = SESSION_DAYS) {
  const db = getDb();
  const token = randomBytes(32).toString('hex'); // secret renvoyé au client
  const now = new Date();
  const exp = new Date(now.getTime() + days * 86400000);
  db.prepare('INSERT INTO session(token,user_id,created_at,expires_at,last_seen) VALUES(?,?,?,?,?)')
    .run(tokenHash(token), userId, now.toISOString(), exp.toISOString(), now.toISOString());
  return { token, expires: exp };
}
export function destroySession(token) {
  if (token) getDb().prepare('DELETE FROM session WHERE token=?').run(tokenHash(token));
}
export function userFromToken(token) {
  if (!token) return null;
  const db = getDb();
  const s = db.prepare('SELECT * FROM session WHERE token=?').get(tokenHash(token));
  if (!s) return null;
  if (new Date(s.expires_at) < new Date()) { destroySession(token); return null; }
  // Marque la dernière activité (throttlé : au plus 1 écriture / 12 h par session) — signal
  // d'inactivité pour purgeStaleGuests. Best-effort, jamais bloquant pour l'authentification.
  const now = Date.now();
  if (!s.last_seen || now - new Date(s.last_seen).getTime() > 12 * 3600000) {
    try { db.prepare('UPDATE session SET last_seen=? WHERE token=?').run(new Date(now).toISOString(), s.token); } catch {}
  }
  const u = db.prepare('SELECT id,username,is_admin,avatar,is_public,is_guest,hide_excalibur_prime FROM app_user WHERE id=?').get(s.user_id);
  return u || null;
}
// Supprime les sessions expirées (appelé au démarrage + périodiquement).
export function purgeExpiredSessions() {
  return getDb().prepare('DELETE FROM session WHERE expires_at < ?').run(new Date().toISOString()).changes;
}

// Tables portant des DONNÉES utilisateur (colonne user_id). Un invité qui a écrit dans l'une
// d'elles est considéré « actif/investi » → jamais purgé (règle voulue : pas d'expiration pour
// un invité qui a créé du contenu, même sans compte). user_goal_step cascade via user_goal.
// Bug réel corrigé (2026-08-30, trouvé en construisant wipeUserData ci-dessous) : `user_cosmetic`
// (2026-08-29) et `user_duviri_marker` (Duviri) manquaient à cette liste — un invité n'ayant QUE
// des cosmétiques cochés ou des points Duviri ramassés (aucune autre donnée) pouvait être purgé à
// tort comme « inactif sans données », en violation de la règle énoncée ci-dessus. Même liste
// réutilisée par wipeUserData → toute table manquante ici y échapperait aussi silencieusement.
const USER_DATA_TABLES = [
  'user_item', 'user_mod', 'user_arcane', 'user_cosmetic', 'config', 'user_modular', 'user_modular_config',
  'user_loadout', 'user_task', 'user_custom_task', 'user_goal', 'user_helminth',
  'user_helminth_innate', 'user_railjack', 'user_fissure_pref', 'user_riven', 'user_riven_target',
  'user_duviri_marker', 'user_glyph', 'user_honorific', 'user_resurgence_item', 'user_bounty_alert',
];
// Vide les DONNÉES DE JEU d'un compte (mêmes tables que ci-dessus) SANS toucher au compte
// lui-même (login, mot de passe, pseudo, avatar, visibilité) ni à ses sessions — geste volontaire
// depuis le menu Profil de l'utilisateur, PAS une suppression de compte (cf. deleteUser). Toutes
// les tables dépendantes (user_modular_config, user_goal_step…) partent en cascade FK. Transaction
// tout-ou-rien : une table en échec ne laisse jamais un état à moitié vidé.
export function wipeUserData(userId) {
  const db = getDb();
  db.exec('BEGIN');
  try {
    for (const t of USER_DATA_TABLES) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(userId);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
// Purge les comptes INVITÉS qui n'ont AUCUNE donnée ET sont inactifs depuis `days` jours
// (dernière activité = MAX(session.last_seen), à défaut app_user.created_at). Un vrai compte
// n'est jamais touché ; un invité qui a créé quoi que ce soit non plus. La suppression fait
// tomber ses sessions en cascade (ON DELETE CASCADE). Retourne le nombre de comptes purgés.
export function purgeStaleGuests(days = 90) {
  const db = getDb();
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  const noData = USER_DATA_TABLES.map((t) => `NOT EXISTS(SELECT 1 FROM ${t} WHERE user_id=u.id)`).join(' AND ');
  return db.prepare(`
    DELETE FROM app_user WHERE id IN (
      SELECT u.id FROM app_user u
      WHERE u.is_guest=1
        AND COALESCE((SELECT MAX(last_seen) FROM session WHERE user_id=u.id), u.created_at) < ?
        AND ${noData}
    )`).run(cutoff).changes;
}

// ---- Cookies ----
export function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
// `secure` est vrai dès que la connexion cliente est en HTTPS (déduit par le serveur
// depuis X-Forwarded-Proto derrière le reverse proxy, ou TLS direct). En prod on émet
// donc `Secure` : le cookie n'est jamais renvoyé en clair sur HTTP.
export function sessionCookie(token, expires, secure = false) {
  return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Expires=${expires.toUTCString()}`
    + (secure ? '; Secure' : '');
}
export function clearCookie(secure = false) {
  // Les attributs doivent correspondre à ceux de pose pour que le navigateur efface bien.
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` + (secure ? '; Secure' : '');
}
