// server.mjs — Serveur HTTP natif (zéro dépendance npm) : API REST + auth + front statique.
// Lancement : node --experimental-sqlite server.mjs   (puis http://localhost:3000)

import { createServer } from 'node:http';
import { gzipSync, brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname, normalize } from 'node:path';
import { getDb, getMeta, setMeta } from './src/db.mjs';
import { TASKS } from './src/tasks-catalog.mjs';
import { RJ_CATALOG, cleanRailjack, emptyRailjack } from './src/railjack.mjs';
import { MODULAR_KINDS, isModularKind, slotsOf } from './src/modular.mjs';
import { kitgunBaseStats, zawBaseStats, houndBaseStats, moaBaseStats, ampBaseStats } from './src/modular-combat.mjs';
import { LOADOUT_SLOTS, LOADOUT_SLOT_KEYS, VEHICLE_LOADOUT_SLOT_KEYS, loadoutSlotDef, shapeLoadoutSlots, slotsForKind, companionWeaponPool, sentinelWeaponPool } from './src/loadout.mjs';
import { HELMINTH_INNATE, INNATE_BY_KEY, INNATE_BY_NAME } from './src/helminth-innate.mjs';
import { normalizeCustomTask, cleanShards, cleanTags, cleanIncarnonPerks } from './src/validation.mjs';
import { buildLinks } from './src/links.mjs';
import { startLevelStatsBackfill } from './src/level-stats-backfill.mjs';
import { groupSyndicateWares } from './src/syndicates.mjs';
import { parseFissures, eraRelicTiers, ERA_ORDER } from './src/fissures.mjs';
import { relicValue } from './src/relic-value.mjs';
import {
  classifyManifestEntry, humanizeName, parseFeaturedItem, resolveSchedule, extractVaultRelicCodes,
  guessOtherImage, otherItemKey, armorSetPrefix, sentAccessoriesPrefix,
} from './src/prime-resurgence.mjs';
import {
  MOD_SLOTS, ARCANE_SLOTS, POLARITIES, modSlotsFor, baseCapacityFor, isStanceMod, isPostureMod, isAuraSlotKey,
  modDrain, polarityCost, auraBonus, companionCreaturePenjagaCost, fusionLimitOf, arcaneMaxRankOf,
  modCompatTags, modularModCompatTags, arcaneCompatTags, arcaneCompatTagsForSlot, modularArcaneCompatTags, modularArcaneCompatTagsForSlot, modularSlotCategory,
  exaltedCompatType, sentinelWeaponCompatType, beastClawsCompatTags, petCompatTags, arcaneSlotsFor, modularArcaneSlotsFor,
  isKuvaTenetCoda, KUVA_BONUS_ELEMENTS, KUVA_BONUS_MAX_PCT, KUVA_BONUS_MIN_PCT,
} from './src/mod-compat.mjs';
// Riven équipé dans un slot général du rack (cf. resolveModLoadout/cleanModLoadout plus bas) :
// module PUR partagé front↔serveur (comme routes/rivens.mjs, importé via ../public/js/).
import { rivenModText, rivenDisplayStats, RIVEN_BASE_DRAIN, RIVEN_MAX_RANK } from './public/js/riven-grade.mjs';
// Routes par domaine : chaque module exporte `handle(ctx, req, res, seg, method, url, user?, mainlineMajor?)`
// et n'écrit une réponse que si seg[0] lui correspond. `ctx` (construit plus bas) fournit db + helpers.
import * as authRoutes from './routes/auth.mjs';
import * as publicRoutes from './routes/public.mjs';
import * as accountRoutes from './routes/account.mjs';
import * as playersRoutes from './routes/players.mjs';
import * as catalogRoutes from './routes/catalog.mjs';
import * as homeRoutes from './routes/home.mjs';
import * as configRoutes from './routes/configs.mjs';
import * as modularRoutes from './routes/modular.mjs';
import * as loadoutsRoutes from './routes/loadouts.mjs';
import * as helminthRoutes from './routes/helminth.mjs';
import * as tasksRoutes from './routes/tasks.mjs';
import * as goalsRoutes from './routes/goals.mjs';
import * as railjackRoutes from './routes/railjack.mjs';
import * as shareRoutes from './routes/share.mjs';
import * as adminRoutes from './routes/admin.mjs';
import * as fissuresRoutes from './routes/fissures.mjs';
import * as rivensRoutes from './routes/rivens.mjs';
import * as duviriRoutes from './routes/duviri.mjs';
import * as lichesRoutes from './routes/liches.mjs';
import * as cosmeticsRoutes from './routes/cosmetics.mjs';
import * as glyphsRoutes from './routes/glyphs.mjs';
import * as bountyAlertsRoutes from './routes/bounty-alerts.mjs';
import { GLYPH_ORDER, parseGlyphsWfcd } from './src/glyphs.mjs';
import { mapThumbName } from './src/duviri-map.mjs';
import { mergeWeaponPassive } from './src/weapon-passives.mjs';
import { mergeWarframePassive } from './src/warframe-passives.mjs';
import { parseHubMissionObjectives } from './src/bounty-wiki.mjs';
import {
  createUser, verifyUser, userExists, createSession, destroySession,
  userFromToken, parseCookies, sessionCookie, clearCookie, COOKIE_NAME,
  purgeExpiredSessions, purgeStaleGuests, getUserById, deleteUser, setPassword, wipeUserData,
  createGuestUser, claimGuest, GUEST_SESSION_DAYS,
} from './src/auth.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(__dirname, 'public');
const IMG_CACHE = join(__dirname, 'data', 'img-cache');
const CDN = 'https://cdn.warframestat.us/img/';
// Repli pour les items tout neufs (ajoutés via le complément wiki le jour d'une
// mise à jour) que le CDN communautaire n'héberge pas encore. Special:FilePath
// redirige vers le fichier réel ; fetch suit la redirection.
const WIKI_IMG = 'https://wiki.warframe.com/w/Special:FilePath/';
// Vignettes MediaWiki : /images/thumb/<Fichier>/<largeur>px-<Fichier>. Sert les IMAGES ÉNORMES
// qu'on ne veut pas servir en pleine résolution (fond de carte de Duviri : 4000×4000, 8 Mo →
// 2048px = 3,3 Mo). Déclenché par la forme du NOM demandé (« 2048px-Duviri_map_with_caves.png »),
// pas par une liste : le proxy reste name-based. Le CDN communautaire n'a évidemment pas de
// vignettes wiki → cette source est la seule essayée pour ces noms.
const WIKI_THUMB = 'https://wiki.warframe.com/images/thumb/';
const THUMB_RE = /^(\d{2,4})px-(.+\.(?:png|jpe?g|webp|gif))$/i;
const PORT = process.env.PORT || 3000;
const db = getDb();

// Ensemble des identifiants de tâches valides (parents + sous-tâches) : borne les
// écritures /api/tasks/:id aux clés réellement présentes dans le catalogue.
const validTaskIds = new Set();
for (const cat of Object.values(TASKS)) for (const t of cat) {
  validTaskIds.add(t.id);
  for (const s of t.subtasks || []) validTaskIds.add(s.id);
}

// Transforme une ligne user_custom_task en objet « catalogue » consommé par le client
// (même forme que les tâches statiques + drapeau custom et clé d'état préfixée catégorie).
function customTaskToCatalog(c) {
  return {
    id: `${c.category}_custom_${c.id}`,
    customId: c.id,
    custom: true,
    category: c.category,
    text: c.text,
    location: c.location || undefined,
    npc: c.npc || undefined,
    info: c.info || undefined,
    period: c.period || undefined,
    ref: c.ref || undefined,
    reset_hour: c.reset_hour != null ? c.reset_hour : undefined,
    group: c.group_label || undefined,
  };
}

// Une clé d'état « <cat>_custom_<id> » est valide si la tâche perso existe pour l'user.
function isOwnedCustomTask(userId, taskId) {
  const m = /^(?:daily|weekly|other)_custom_(\d+)$/.exec(taskId);
  if (!m) return false;
  return !!db.prepare('SELECT 1 FROM user_custom_task WHERE id=? AND user_id=?').get(Number(m[1]), userId);
}

// Sérialise un objectif (user_goal) pour le client : sous-étapes ordonnées + résumé de
// l'item lié (vignette/accès rapide). « progress » alimente la barre côté frontend.
function goalToJson(g) {
  const steps = db.prepare('SELECT id,text,done,position FROM user_goal_step WHERE goal_id=? ORDER BY position,id').all(g.id)
    .map((s) => ({ id: s.id, text: s.text, done: !!s.done }));
  let item = null;
  if (g.item_id) {
    const it = db.prepare('SELECT id,name,slot,image_name,is_prime FROM item WHERE id=?').get(g.item_id);
    if (it) {
      // Configs de cet item pour CE compte : alimente le sélecteur de config côté modale.
      const cfgs = db.prepare('SELECT id,name,status FROM config WHERE item_id=? AND user_id=? ORDER BY position,id').all(g.item_id, g.user_id);
      item = { id: it.id, name: it.name, slot: it.slot, image_name: it.image_name, is_prime: !!it.is_prime, configs: cfgs };
    }
  }
  // Config liée (libellé affiché sur la carte). Mise à NULL automatiquement si supprimée.
  let config = null;
  if (g.config_id) {
    const c = db.prepare('SELECT id,name FROM config WHERE id=? AND user_id=?').get(g.config_id, g.user_id);
    if (c) config = { id: c.id, name: c.name };
  }
  return {
    id: g.id, title: g.title, notes: g.notes || '', item_id: g.item_id || null, item,
    config_id: g.config_id || null, config, horizon: g.horizon || 'mid',
    priority: g.priority, status: g.status, position: g.position,
    created_at: g.created_at, done_at: g.done_at || null, steps,
    progress: { done: steps.filter((s) => s.done).length, total: steps.length },
  };
}

// Valide/normalise le corps d'un objectif. Renvoie null si invalide (titre obligatoire).
// userId : nécessaire pour vérifier que la config liée appartient bien à l'utilisateur.
function normalizeGoal(b, userId) {
  const title = (b.title || '').toString().trim().slice(0, 200);
  if (!title) return null;
  const priority = [0, 1, 2].includes(Number(b.priority)) ? Number(b.priority) : 1;
  const status = ['todo', 'in_progress', 'done'].includes(b.status) ? b.status : 'todo';
  const horizon = ['short', 'mid', 'long'].includes(b.horizon) ? b.horizon : 'mid';
  const notes = (b.notes || '').toString().slice(0, 2000);
  let item_id = null;
  if (b.item_id != null && b.item_id !== '') {
    const id = Number(b.item_id);
    if (Number.isInteger(id) && db.prepare('SELECT 1 FROM item WHERE id=?').get(id)) item_id = id;
  }
  // La config n'est retenue que si un item est lié ET qu'elle appartient à l'utilisateur
  // pour cet item précis (cohérence : pas de config orpheline ou d'un autre item).
  let config_id = null;
  if (item_id && b.config_id != null && b.config_id !== '') {
    const cid = Number(b.config_id);
    if (Number.isInteger(cid) && db.prepare('SELECT 1 FROM config WHERE id=? AND user_id=? AND item_id=?').get(cid, userId, item_id)) config_id = cid;
  }
  return { title, notes, item_id, config_id, horizon, priority, status };
}

// Replace un objectif dans sa colonne (status) en respectant la priorité par défaut :
// l'ordre manuel des autres cartes est préservé, le goal est inséré avant la première
// carte de priorité strictement inférieure (à priorité égale, il passe après). Renumérote
// la colonne de façon contiguë (position 0..n). Utilisé à la création et au changement de
// statut (le réordonnancement explicite à la souris passe, lui, par /goals/reorder).
function placeGoalByPriority(userId, status, goalId, priority) {
  const others = db.prepare('SELECT id,priority FROM user_goal WHERE user_id=? AND status=? AND id<>? ORDER BY position,id')
    .all(userId, status, goalId);
  let idx = others.findIndex((o) => o.priority < priority);
  if (idx < 0) idx = others.length;
  const ordered = [...others.slice(0, idx).map((o) => o.id), goalId, ...others.slice(idx).map((o) => o.id)];
  const upd = db.prepare('UPDATE user_goal SET position=? WHERE id=?');
  ordered.forEach((id, i) => upd.run(i, id));
}

// ---------- Configuration de déploiement (variables d'environnement) ----------
// TRUST_PROXY=1   → l'app tourne derrière un reverse proxy (Caddy/nginx) qui termine
//                   le TLS ; on fait alors confiance à X-Forwarded-Proto / -For.
// SECURE_COOKIES=1→ force l'attribut Secure sur les cookies (utile si la détection
//                   automatique ne suffit pas). En général déduit de X-Forwarded-Proto.
// MAX_BODY_BYTES  → taille max d'un corps de requête (défaut 64 Ko ; nos JSON sont minuscules).
const TRUST_PROXY = ['1', 'true', 'yes'].includes((process.env.TRUST_PROXY || '').toLowerCase());
const FORCE_SECURE = ['1', 'true', 'yes'].includes((process.env.SECURE_COOKIES || '').toLowerCase());
const MAX_BODY = Number(process.env.MAX_BODY_BYTES || 64 * 1024);

// ---- Anti-bot Cloudflare Turnstile ----
// TURNSTILE_SITEKEY : clé PUBLIQUE (exposée au front via /api/config, c'est normal).
// TURNSTILE_SECRET  : clé secrète de validation serveur. Si l'une manque → désactivé
//                     (utile en dev) : verifyTurnstile() laisse passer.
const TURNSTILE_SITEKEY = process.env.TURNSTILE_SITEKEY || '';
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET || '';
const turnstileEnabled = !!(TURNSTILE_SITEKEY && TURNSTILE_SECRET);

// Validation serveur du jeton Turnstile auprès de Cloudflare (fetch natif → zéro dépendance,
// fetch sortant côté serveur donc sans impact CSP). Désactivé (true) si non configuré.
async function verifyTurnstile(token, ip) {
  if (!turnstileEnabled) return true;
  if (!token) return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: TURNSTILE_SECRET, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await r.json();
    return !!data.success;
  } catch { return false; }
}

// Connexion cliente chiffrée ? Derrière le proxy on lit l'en-tête de transfert ;
// sinon on regarde si la socket est en TLS (cas HTTPS direct).
function isSecure(req) {
  if (FORCE_SECURE) return true;
  if (TRUST_PROXY) {
    const proto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    if (proto) return proto === 'https';
  }
  return !!req.socket.encrypted;
}
// IP cliente réelle : derrière le proxy, premier maillon de X-Forwarded-For ;
// sinon l'adresse de la socket. Sert au rate limiting / aux logs.
function clientIp(req) {
  if (TRUST_PROXY) {
    const xff = (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return req.socket.remoteAddress || 'unknown';
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.wasm': 'application/wasm', '.gz': 'application/gzip' };

// Seuil sous lequel compresser ne vaut pas le coup (en-têtes + CPU > octets gagnés).
const COMPRESS_MIN = 1024;
function acceptsGzip(req) { return /\bgzip\b/.test(req.headers['accept-encoding'] || ''); }
function json(res, data, status = 200, headers = {}) {
  let body = Buffer.from(JSON.stringify(data));
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Vary': 'Accept-Encoding', ...headers };
  // Le catalogue complet pèse plusieurs centaines de Ko de JSON : gzip le divise par ~8.
  // Compression synchrone assumée (payloads bornés, déploiement mono-utilisateur/petit groupe).
  if (body.length >= COMPRESS_MIN && res.req && acceptsGzip(res.req)) {
    body = gzipSync(body);
    h['Content-Encoding'] = 'gzip';
  }
  res.writeHead(status, h);
  res.end(body);
}
// Lit le corps JSON en bornant sa taille : un client malveillant ne peut pas saturer
// la mémoire en envoyant un flux infini. Au-delà de MAX_BODY on coupe et on lève 413.
function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let b = ''; let len = 0;
    req.on('data', (c) => {
      len += c.length;
      if (len > max) {
        // On cesse de bufferiser (pause) et on rejette : le handler répondra 413.
        // Surtout NE PAS détruire la socket ici, sinon la réponse n'atteint pas le client.
        req.pause();
        const e = new Error('Request body too large'); e.statusCode = 413;
        return reject(e);
      }
      b += c;
    });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
    req.on('error', reject);
  });
}

// ---------- En-têtes de sécurité ----------
// Appliqués à TOUTES les réponses (API, statique, images). Posés via setHeader avant
// l'écriture de l'en-tête de statut : Node les fusionne avec ceux de writeHead.
// CSP stricte : tout vient de la même origine. Le front n'a aucun script/style inline
// ni ressource tierce (images servies via le proxy /img/ same-origin).
// Turnstile, quand activé, charge un script + un iframe depuis challenges.cloudflare.com.
// On n'élargit la CSP que dans ce cas (sinon on garde la politique 100 % same-origin).
// Constante par process (ne dépend que de turnstileEnabled) → assemblée une seule fois.
const CSP_VALUE = (() => {
  const ts = turnstileEnabled ? ' https://challenges.cloudflare.com' : '';
  // `wasm-unsafe-eval` : autorise la COMPILATION WebAssembly (l'OCR riven tesseract.js, chargé à
  // la demande depuis /vendor/) — ne permet PAS l'eval de chaînes JS (bien plus sûr qu'unsafe-eval).
  // `worker-src 'self' blob:` : tesseract.js démarre un Web Worker (same-origin, plus un blob de fallback).
  return "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; "
    + `script-src 'self' 'wasm-unsafe-eval'${ts}; worker-src 'self' blob:; connect-src 'self'${ts}; frame-src${ts || " 'none'"}; `
    + "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
})();
function applySecurityHeaders(req, res) {
  const secure = isSecure(req);
  res.setHeader('Content-Security-Policy', CSP_VALUE);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY'); // redondant avec frame-ancestors, pour vieux navigateurs
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // HSTS uniquement sur HTTPS : force le navigateur à ne plus jamais parler en clair.
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

// ---------- Rate limiting (en mémoire, fenêtre fixe) ----------
// Suffisant pour un déploiement mono-instance. Clé = IP (+ portée). Protège les
// endpoints sensibles (auth) du bourrage de mots de passe.
const rlBuckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const e = rlBuckets.get(key);
  if (!e || e.resetAt <= now) { rlBuckets.set(key, { count: 1, resetAt: now + windowMs }); return true; }
  if (e.count >= max) return false;
  e.count++; return true;
}

// ---------- Anti-CSRF (défense en profondeur) ----------
// SameSite=Lax empêche déjà l'envoi du cookie sur une requête mutante cross-site.
// On ajoute une vérification d'origine : sur POST/PUT/DELETE, l'en-tête Origin (toujours
// présent depuis un navigateur) doit pointer vers notre hôte. Les clients hors-navigateur
// (curl) omettent Origin et restent autorisés (le cookie SameSite les protège déjà).
function sameOrigin(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// ---------- Versions : mainline / hotfix ----------
// La dernière version par date (pour l'affichage du bandeau).
function latestVersionRow() {
  return db.prepare(`SELECT version,name,date FROM game_version WHERE version IS NOT NULL AND date IS NOT NULL ORDER BY date DESC LIMIT 1`).get() || null;
}
// Lignes de version dédupliquées par (major,minor) : minor 0 = MAINLINE, sinon HOTFIX.
function releaseLines() {
  const rows = db.prepare(`
    SELECT major, minor, MAX(date) AS date,
           (SELECT name FROM game_version g2 WHERE g2.major=g.major AND g2.minor=g.minor ORDER BY patch DESC, date DESC LIMIT 1) AS name
    FROM game_version g
    WHERE major > 0
    GROUP BY major, minor
    ORDER BY major DESC, minor DESC`).all();
  return rows.map((r, i) => ({
    value: `${r.major}.${r.minor}`,
    major: r.major,
    minor: r.minor,
    kind: r.minor === 0 ? 'mainline' : 'hotfix',
    latest: i === 0,
    name: r.name,
    date: r.date,
  }));
}
// Major « plancher » pour le statut à jour : major de la mainline la plus récente
// AFFICHÉE comme MAINLINE (on exclut la toute dernière ligne, étiquetée LATEST).
// => un build sur la dernière mainline (ou plus récent) est considéré à jour.
function mainlineMajorFromLines(lines) {
  if (!lines.length) return 0;
  const floor = lines.find((l, i) => i > 0 && l.kind === 'mainline');
  return floor ? floor.major : lines[0].major;
}

// Cache des données de version. La table game_version ne change qu'au réimport du
// catalogue : recalculer ces requêtes (sous-requêtes corrélées) à chaque appel API
// serait du gaspillage. On mémorise le résultat avec un TTL court — assez réactif si
// l'enrichissement tourne dans un autre process (CLI) — et on l'invalide explicitement
// après un réimport déclenché depuis le web (effet immédiat).
const VERSION_TTL_MS = 60 * 1000;
let _versionCache = null;
function getVersions() {
  if (_versionCache && Date.now() < _versionCache.expiresAt) return _versionCache;
  const lines = releaseLines();
  _versionCache = {
    lines,
    latest: latestVersionRow(),
    mainlineMajor: mainlineMajorFromLines(lines),
    expiresAt: Date.now() + VERSION_TTL_MS,
  };
  return _versionCache;
}
function invalidateVersionCache() { _versionCache = null; }

// ---------- Liens entre objets dépendants et leur porteur (exaltées↔frame, sentinelle↔arme) ----------
// Index d'ID construit une fois depuis le catalogue (src/links.mjs, pur). Invalidé au réimport.
let _linkCache = null;
function getLinks() {
  if (_linkCache) return _linkCache;
  const items = db.prepare('SELECT id,name,category,slot,unique_name,is_prime FROM item').all();
  _linkCache = buildLinks(items);
  return _linkCache;
}
function invalidateLinkCache() { _linkCache = null; }
// Tuile minimale d'un item lié (image + nom + possession), pour le front.
function linkTile(id, userId) {
  const it = db.prepare('SELECT id,name,slot,category,image_name,is_prime FROM item WHERE id=?').get(id);
  if (!it) return null;
  // Possession implicite (exaltée/Venari) : déduite de la frame, pas d'une ligne user_item propre.
  const ownerId = isImplicitOwned(id) ? implicitOwner(id) : id;
  const owned = ownerId != null && !!(db.prepare('SELECT owned FROM user_item WHERE user_id=? AND item_id=?').get(userId, ownerId) || {}).owned;
  return { id: it.id, name: it.name, slot: it.slot, category: it.category, image_name: it.image_name, is_prime: !!it.is_prime, owned };
}
// Possession IMPLICITE : une exaltée / Venari est « possédée » dès que sa frame l'est ; des
// Beast Claws dès que leur compagnon l'est (`clawsPet` = back-lien). L'arme de sentinelle N'EN
// FAIT PAS PARTIE (possession propre, éditable comme n'importe quel item — cf. src/links.mjs).
function implicitOwner(itemId) { const L = getLinks(); return L.exaltedParent.get(itemId) ?? L.clawsPet.get(itemId) ?? null; }
function isImplicitOwned(itemId) { return getLinks().implicitOwned.has(itemId); }
// Résout l'aptitude Helminth choisie (imageName+description) — factorisé car appelé 2x par config
// depuis 2026-07-16 (forme principale ET forme jumelle, cf. config.alt_helminth_*, chaque forme a
// SES propres aptitudes donc son propre choix). Frame source (helminthId) ou capacité innée sinon.
function resolveHelmAbility(hasHelm, helminthId, helminthAbility) {
  if (!hasHelm || !helminthAbility) return null;
  if (helminthId) {
    const fr = db.prepare('SELECT abilities FROM item WHERE id=?').get(helminthId);
    return (safeJson(fr && fr.abilities) || []).find((x) => x.name && x.name.toLowerCase() === helminthAbility.toLowerCase()) || null;
  }
  const inn = INNATE_BY_NAME.get(helminthAbility.toLowerCase());
  return inn ? { imageName: inn.image, description: inn.description } : null;
}
// Configs d'un item pour un user, mises en forme comme buildCatalog (utilisé pour exposer les
// builds read-only d'une exaltée/arme liée sur un profil public, sans passer par buildCatalog
// — qui exclut les exaltées de la grille). Résout l'icône du pouvoir Helminth (rare ici).
function shapeConfigs(userId, itemId) {
  const { mainlineMajor } = getVersions();
  const itemRow = db.prepare('SELECT category, type, name FROM item WHERE id=?').get(itemId) || {};
  const cat = itemRow.category || null;
  const typ = itemRow.type || null;
  const rows = db.prepare('SELECT id,name,build_version,notes,has_helminth,helminth_id,helminth_ability,helminth_slot,alt_has_helminth,alt_helminth_id,alt_helminth_ability,alt_helminth_slot,status,archon_shards,tags,incarnon_perks,template_url,mod_loadout,arcane_loadout,reactor,alt_mod_loadout,alt_arcane_loadout,alt_reactor,alt_form,is_new FROM config WHERE user_id=? AND item_id=? ORDER BY position, id').all(userId, itemId);
  return rows.map((c) => {
    const ab = resolveHelmAbility(c.has_helminth, c.helminth_id, c.helminth_ability);
    const abAlt = resolveHelmAbility(c.alt_has_helminth, c.alt_helminth_id, c.alt_helminth_ability);
    return { id: c.id, name: c.name, build_version: c.build_version, notes: c.notes || '', has_helminth: !!c.has_helminth, helminth_ability: c.helminth_ability, helminth_slot: c.helminth_slot, helminth_image: ab ? ab.imageName : null, helminth_desc: ab ? (ab.description || null) : null, alt_has_helminth: !!c.alt_has_helminth, alt_helminth_ability: c.alt_helminth_ability, alt_helminth_slot: c.alt_helminth_slot, alt_helminth_image: abAlt ? abAlt.imageName : null, alt_helminth_desc: abAlt ? (abAlt.description || null) : null, status: c.status || 'in_progress', archon_shards: safeJson(c.archon_shards) || [], tags: safeJson(c.tags) || [], incarnon_perks: safeJsonObj(c.incarnon_perks), template_url: c.template_url || null, up_to_date: isUpToDate(c.build_version, mainlineMajor), reactor: c.reactor === 0 ? 0 : 1, alt_form: !!c.alt_form, is_new: !!c.is_new, mod_loadout: resolveModLoadout(c.mod_loadout, cat, itemRow.name, typ, userId, itemId), arcane_loadout: resolveArcaneLoadout(c.arcane_loadout, itemArcaneSlots(itemId)), alt_reactor: c.alt_reactor === 0 ? 0 : 1, alt_mod_loadout: resolveModLoadout(c.alt_mod_loadout, cat, itemRow.name, typ, userId, itemId), alt_arcane_loadout: resolveArcaneLoadout(c.alt_arcane_loadout, itemArcaneSlots(itemId)) };
  });
}
// Liens read-only d'un item pour un profil public : mêmes familles que resolveItemLinks, mais
// chaque tuile « buildable » (exaltée/Venari/Beast Claws) porte ses configs + en-tête, pour que
// le modal public les ouvre sans round-trip supplémentaire. L'arme de sentinelle N'A PAS de lien
// (2026-09-07) : le joueur l'équipe librement sur n'importe quelle sentinelle, cf. src/links.mjs.
function resolvePublicLinks(item, targetUserId) {
  const L = getLinks();
  const tile = (id) => {
    const it = db.prepare('SELECT id,name,slot,category,type,mastery_req,image_name,is_prime,base_stats,weapon_passive,warframe_passive FROM item WHERE id=?').get(id);
    if (!it) return null;
    const list = shapeConfigs(targetUserId, id);
    return { id: it.id, name: it.name, slot: it.slot, category: it.category, type: it.type, mastery_req: it.mastery_req, image_name: it.image_name, is_prime: !!it.is_prime, base_stats: mergeWarframePassive(mergeWeaponPassive(safeJsonObj(it.base_stats), it.weapon_passive), it.warframe_passive), configs: { list } };
  };
  const out = {};
  // Necramech (Voidrig→Arquebex, Bonewidow→Ironbride) porte aussi des exaltées, cf. NECRA_EXALTED
  // (src/links.mjs) — sans ce 2ᵉ cas, `frameExalted` les résout bien mais la fiche du Necramech ne
  // les affiche jamais (bug réel corrigé 2026-08-10, signalé par l'utilisateur : « il manque les
  // armes exaltées des necramechs et leur build »).
  if (item.category === 'Warframe' || item.category === 'Necramech') {
    const ex = (L.frameExalted.get(item.id) || []).map(tile).filter(Boolean);
    if (ex.length) out.exalted = ex;
  }
  if (L.petClaws.has(item.id)) out.weapon = tile(L.petClaws.get(item.id));
  if (L.clawsPet.has(item.id)) { out.companion = tile(L.clawsPet.get(item.id)); out.implicitOwned = true; }
  if (L.petNoWeapon.has(item.id)) out.noWeapon = true;
  return out;
}
// Payload `links` joint à GET /api/items/:id (et aux fiches read-only des profils publics).
// L'arme de sentinelle N'A PAS de lien (2026-09-07, cf. src/links.mjs) : ce n'est pas une
// exaltée, le joueur peut l'équiper sur n'importe quelle sentinelle possédée.
function resolveItemLinks(item, userId) {
  const L = getLinks();
  const out = {};
  if (item.category === 'Warframe' || item.category === 'Necramech') {
    const ex = (L.frameExalted.get(item.id) || []).map((id) => linkTile(id, userId)).filter(Boolean);
    if (ex.length) out.exalted = ex;
  }
  if (L.exaltedParent.has(item.id)) {
    out.grantedBy = linkTile(L.exaltedParent.get(item.id), userId);
    out.implicitOwned = true;
  }
  // Beast Claws : comme une exaltée (possession implicite = celle du compagnon porteur).
  if (L.petClaws.has(item.id)) out.weapon = linkTile(L.petClaws.get(item.id), userId);
  if (L.clawsPet.has(item.id)) { out.companion = linkTile(L.clawsPet.get(item.id), userId); out.implicitOwned = true; }
  if (L.petNoWeapon.has(item.id)) out.noWeapon = true;
  return out;
}
// À jour si le build n'est PAS en dessous de la dernière mainline (comparaison de major).
function isUpToDate(buildVersion, mainlineMajor) {
  if (!buildVersion) return false;
  const major = parseInt(String(buildVersion).split('.')[0], 10);
  if (Number.isNaN(major)) return false;
  return major >= mainlineMajor;
}

// ---------- Helpers configs / helminth (par utilisateur) ----------
// cleanShards / cleanTags / cleanIncarnonPerks : validateurs purs extraits dans
// src/validation.mjs (importés en tête de fichier, testés par node:test).
function summarize(list) {
  const total = list.length;
  const upToDate = list.filter((c) => c.up_to_date).length;
  const withHelminth = list.filter((c) => c.has_helminth).length;
  const withShards = list.filter((c) => Array.isArray(c.archon_shards) && c.archon_shards.some((s) => s)).length;
  const done = list.filter((c) => c.status === 'done').length;
  const toBuild = list.filter((c) => c.status === 'to_build').length;
  const inProgress = total - done - toBuild;
  const autoImport = list.filter((c) => c.is_auto_import).length;
  return { total, upToDate, outdated: total - upToDate, withHelminth, withShards, done, toBuild, inProgress, autoImport };
}

// ---------- Helpers BUILD CREATOR (mods + arcanes par config) ----------
// Simulation de capacité (esprit cleanModularParts : le serveur reste maître). `mod_loadout` /
// `arcane_loadout` = JSON {slot:{id,rank,polarity?}} sur les slots connus (MOD_SLOTS/ARCANE_SLOTS,
// src/mod-compat.mjs). Slot Aura réservé aux mods `compat='AURA'` (PAS polarity='aura' — la
// polarité d'un mod Aura est sa polarité normale, ex. Steel Charge='madurai' ; compat='AURA' est
// le seul marqueur fiable, vérifié en base). Il DONNE de la capacité au lieu d'en coûter (cf.
// auraBonus). Assemblage partiel toléré (brouillon). `category` pilote la disposition des slots
// (modSlotsFor — Necramech/Pet n'ont ni Aura ni Exilus mais plus de slots généraux, cf. mod-compat.mjs) ;
// omis (modulaires, catégorie inconnue) → disposition standard (Aura+Exilus+8 généraux). `type`
// affine la disposition au sein d'une catégorie (Sentinelle créature vs arme, Pet créature vs
// Beast Claws — cf. modSlotsFor) ; omis → repli sur la catégorie seule (comportement historique).
// `userId`/`itemId` (2026-08-31, demandé « pouvoir mettre le mod riven dans la config de l'arme
// correspondante ») : requis pour accepter un slot `{riven_id}` (riven équipé, cf. resolveModLoadout
// pour l'hydratation) — sans eux, un tel slot retombe silencieusement sur sa polarité seule (repli
// honnête). `modularPartId` (2026-08-31, Kitgun/Zaw) : pièce PRINCIPALE (Chamber/Strike) assemblée
// sur CE modulaire, cf. modularRivenPartId (routes/modular.mjs) — alternative à `itemId` (les deux
// ne sont jamais fournis en même temps, un riven catalogue et un riven de pièce sont des chemins
// disjoints), null pour amp/moa/hound (pas de riven).
function cleanModLoadout(raw, category = null, type = null, name = null, userId = null, itemId = null, modularPartId = null) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  const usedRivens = new Set(); // même riven physique posé 2 fois dans le build → 2ᵉ occurrence ignorée
  for (const slot of modSlotsFor(category, type, name)) {
    const sel = raw[slot];
    if (!sel || typeof sel !== 'object') continue;
    const polarity = POLARITIES.includes(sel.polarity) ? sel.polarity : null;
    // `placed` = coché "Forma déjà posée en jeu" (checklist front, cf. formaHTML) — pur suivi
    // manuel, indépendant du calcul de coût/capacité, persiste seulement si une polarité existe.
    const placed = polarity ? !!sel.placed : false;
    // Riven équipé : seulement les slots GÉNÉRAUX (s1..s8) — un riven n'est ni Aura, ni Stance,
    // ni Exilus, ni Posture en jeu (vérifié wiki, comme tout mod « normal »). Propriété VÉRIFIÉE
    // (id + user_id + item_id/modular_part_id de LA riven, pas un choix client de confiance) :
    // c'est le seul point qui empêche un joueur d'équiper le riven d'un autre compte, ou sur une
    // arme/pièce qu'il ne cible pas.
    if (sel.riven_id && userId && (itemId || modularPartId) && !isAuraSlotKey(slot) && slot !== 'stance' && slot !== 'exilus' && slot !== 'posture') {
      const rid = +sel.riven_id;
      if (!usedRivens.has(rid)) {
        // Famille de riven partagée (2026-09-08, ex. Hek/Vaykor Hek/Kuva Hek) : un riven de famille
        // n'a jamais `item_id` posé (cf. routes/rivens.mjs), donc jamais matché par le SELECT
        // direct ci-dessus — accepté en 2ᵉ recours SEULEMENT si cet `itemId` appartient à la MÊME
        // famille que la riven (familyKeyForItemId, résolution serveur, jamais une confiance
        // aveugle dans un id d'arme envoyé par le client).
        const r = itemId
          ? (db.prepare('SELECT id FROM user_riven WHERE id=? AND user_id=? AND item_id=?').get(rid, userId, itemId)
            || (() => {
              const famKey = rivensRoutes.familyKeyForItemId(ctx, itemId);
              return famKey ? db.prepare('SELECT id FROM user_riven WHERE id=? AND user_id=? AND riven_family=?').get(rid, userId, famKey) : null;
            })())
          : db.prepare('SELECT id FROM user_riven WHERE id=? AND user_id=? AND modular_part_id=?').get(rid, userId, modularPartId);
        if (r) { out[slot] = { riven_id: r.id, polarity, placed }; usedRivens.add(r.id); continue; }
      } else continue;
    }
    if (!sel.id) {
      // Polarité seule (Forma simulée sur un slot vide, sans mod posé) : persiste quand même,
      // sinon "ajouter une polarité avant de poser un mod" se perd au premier reload.
      if (polarity) out[slot] = { polarity, placed };
      continue;
    }
    const m = db.prepare('SELECT id, polarity, compat, type, fusion_limit, base_drain FROM mod WHERE id=?').get(+sel.id);
    if (!m) continue;
    if (isAuraSlotKey(slot) && (m.compat || '').toUpperCase() !== 'AURA') continue; // seul un mod Aura peut occuper ce slot (aura + aura2 de Jade)
    if (slot === 'stance' && !isStanceMod(m)) continue; // seul un mod de Stance peut occuper ce slot
    if (slot !== 'stance' && isStanceMod(m)) continue; // un mod de Stance n'entre QUE dans son slot dédié
    if (slot === 'posture' && !isPostureMod(m)) continue; // seul un mod de Posture peut occuper ce slot (Beast Claws)
    if (slot !== 'posture' && isPostureMod(m)) continue; // un mod de Posture n'entre QUE dans son slot dédié
    const rank = Math.min(Math.max(+sel.rank || 0, 0), fusionLimitOf(m));
    out[slot] = { id: m.id, rank, polarity, placed };
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
// `slots` = clés autorisées pour CET objet (arcaneSlotsFor/modularArcaneSlotsFor — un weapon
// n'a qu'UN arcane, une Warframe deux, un Necramech/Archwing/compagnon aucun, cf. mod-compat.mjs).
// Repli ARCANE_SLOTS si omis (appelant qui n'a pas encore le contexte catégorie/type).
// `slotCompat` (optionnel) : fonction slot → tags de types d'arcane autorisés POUR CE SLOT (compat
// STRICTE par emplacement, ex. Arch-Gun a1=Primary / a2=Secondary). Absent → aucun filtre de type
// (comportement homogène historique). Un arcane hors pool du slot est silencieusement écarté.
function cleanArcaneLoadout(raw, slots = ARCANE_SLOTS, slotCompat = null) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const slot of slots) {
    const sel = raw[slot];
    if (!sel || typeof sel !== 'object' || !sel.id) continue;
    const a = db.prepare('SELECT id, max_rank, type FROM arcane WHERE id=?').get(+sel.id);
    if (!a) continue;
    if (slotCompat) {
      const tags = slotCompat(slot);
      if (tags && !tags.includes(String(a.type || '').toUpperCase())) continue; // arcane hors pool de ce slot
    }
    const rank = Math.min(Math.max(+sel.rank || 0, 0), arcaneMaxRankOf(a));
    out[slot] = { id: a.id, rank };
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
// Hydrate un mod_loadout stocké pour l'affichage : image/nom/polarité/rareté/coût par slot rempli
// + capacité {used,base} (base = capacité SANS réacteur, cf. baseCapacityFor + bonus Aura — le
// réacteur est un toggle front qui double `base`, cf. app.js applyReactor, jamais appliqué ici).
// Slots vides = null (le front affiche autant de tuiles que modSlotsFor(category) en compte).
// Slots d'arcane autorisés pour un item d'arsenal donné (category/type) — cf. arcaneSlotsFor.
function itemArcaneSlots(itemId) {
  const it = db.prepare('SELECT name, category, type FROM item WHERE id=?').get(itemId);
  return it ? arcaneSlotsFor(it.category, it.type, it.name) : ARCANE_SLOTS;
}
// Résolveur de compat STRICTE par emplacement d'arcane d'un item (Arch-Gun : a1=Primary,
// a2=Secondary). Passé à cleanArcaneLoadout pour rejeter un arcane hors pool du slot. Item inconnu
// → null (pas de contrainte, comme avant).
function itemArcaneSlotCompat(itemId) {
  const it = db.prepare('SELECT category, type FROM item WHERE id=?').get(itemId);
  if (!it) return null;
  return (slot) => arcaneCompatTagsForSlot(it.category, it.type, slot);
}
// Valide un choix de bonus Valence {element, pct} pour une arme Kuva/Tenet/Coda (cf.
// isKuvaTenetCoda/KUVA_BONUS_ELEMENTS, src/mod-compat.mjs) : element dans la liste connue,
// pct entier 25-60 (le roll ne descend jamais sous 25% en jeu). Renvoie null si l'objet n'est
// pas concerné ou l'entrée invalide (repli silencieux, esprit validation.mjs) — jamais de crash
// sur un corps de requête malformé.
function cleanKuvaBonus(itemName, raw) {
  if (!isKuvaTenetCoda(itemName) || !raw || typeof raw !== 'object') return null;
  const element = KUVA_BONUS_ELEMENTS.includes(raw.element) ? raw.element : null;
  if (!element) return null;
  const pct = Math.min(Math.max(Math.round(+raw.pct || 0), KUVA_BONUS_MIN_PCT), KUVA_BONUS_MAX_PCT);
  return { element, pct };
}
// Un compagnon-créature (Sentinelle/Pet — PAS son arme séparée, PAS Beast Claws) a « four
// matching-polarity slots on every companion » pour les mods de PRÉCEPTE (Penjaga, SANS Forma —
// wiki.warframe.com/w/Precept). Le dump d'inventaire ne porte JAMAIS d'entrée `Polarity[]` pour un
// slot NATIF (ce n'est pas une Forma posée) — `sel.polarity` stocké reste donc honnêtement `null`.
// `companionCreaturePenjagaCost` (native Penjaga slots sans Forma) déplacée dans
// src/mod-compat.mjs (2026-09-07, testable) — voir le commentaire là-bas pour le détail.
// `ownerUserId` (2026-08-31) : PROPRIÉTAIRE de la config, pas le viewer — requis pour hydrater un
// slot riven (`{riven_id}`, cf. cleanModLoadout), null → un tel slot retombe sur `mod:null` (repli
// silencieux, esprit déjà établi : un id de mod inconnu se comporte pareil).
// `itemId` (2026-09-08, familles de riven partagées, ex. Hek/Vaykor Hek/Kuva Hek) : l'arme
// PROPRIÉTAIRE de ce rack — nécessaire pour qu'un riven de famille équipé ici affiche la
// disposition/le grade de CETTE variante précise plutôt que le défaut générique de la famille (cf.
// rivenDisposition/resolveRiven, routes/rivens.mjs). `null` → repli sur le défaut, comme avant.
function resolveModLoadout(rawJson, category = null, itemName = null, type = null, ownerUserId = null, itemId = null) {
  const chosen = safeJsonObj(rawJson) || {};
  const slotKeys = modSlotsFor(category, type, itemName);
  const ids = slotKeys.map((s) => chosen[s] && !chosen[s].riven_id && chosen[s].id).filter(Boolean);
  const byId = new Map();
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    for (const m of db.prepare(`SELECT id,name,image_name,rarity,polarity,compat,type,fusion_limit,base_drain,wiki_url,max_stats,level_stats,set_uid,set_name,set_count,set_bonus FROM mod WHERE id IN (${ph})`).all(...ids)) byId.set(m.id, m);
  }
  // Rivens équipés : batch-résolus + gradés via la MÊME fonction que l'onglet Rivens (`listRivens`,
  // routes/rivens.mjs — grade/nom d'arme déjà résolus, zéro duplication de SQL ni de formule).
  // Guardé sur `ownerUserId` ET la présence d'au moins un `riven_id` : la quasi-totalité des builds
  // n'en ont aucun, pas de requête `user_riven` en plus dans le cas courant.
  const rivenIds = slotKeys.map((s) => chosen[s] && chosen[s].riven_id).filter(Boolean);
  const rivenById = new Map();
  if (rivenIds.length && ownerUserId) {
    for (const r of rivensRoutes.listRivens(ctx, ownerUserId)) rivenById.set(r.id, r);
  }
  let used = 0, bonus = 0;
  const slots = slotKeys.map((slot) => {
    const sel = chosen[slot];
    if (sel && sel.riven_id) {
      let r = rivenById.get(+sel.riven_id);
      // Riven de FAMILLE (2026-09-08) : `listRivens` l'a déjà résolue avec le défaut GÉNÉRIQUE de
      // sa famille (repli, cf. resolveRiven) — ré-résout FRAIS pour l'arme RÉELLEMENT propriétaire
      // de CE rack (`itemId`), disposition/grade doivent refléter la variante où le riven est
      // vraiment équipé. Coût négligeable : 1 requête en plus SEULEMENT quand un riven de famille
      // (rare) est équipé, la voie commune (l'écrasante majorité des builds) ne la paie jamais.
      if (r && r.riven_family && itemId) {
        const raw = db.prepare('SELECT * FROM user_riven WHERE id=? AND user_id=?').get(r.id, ownerUserId);
        if (raw) r = rivensRoutes.resolveRiven(ctx, raw, itemId);
      }
      // `!r.grade` NE disqualifie PLUS le riven (piège corrigé) : un type UNGRADED (sentinelle,
      // cf. UNGRADED_RIVEN_TYPES) a `grade:null` par CONCEPTION, pas par arme non résolue — le
      // rejeter aurait fait disparaître silencieusement tout riven de sentinelle équipé au
      // prochain chargement du build.
      if (!r) return { slot, polarity: sel.polarity || null, placed: !!sel.placed, mod: null, rank: 0, cost: 0 };
      // Coût = même formule GÉNÉRIQUE que tout mod (base_drain=6, fusion_limit=8, +1/rang) —
      // approximation assumée de la vraie courbe en jeu (6→18, sourcée par recoupement
      // communautaire, pas un tableau par rang vérifié wiki), cf. riven-grade.mjs.
      const drain = modDrain(RIVEN_BASE_DRAIN, RIVEN_MAX_RANK, r.rank);
      const cost = polarityCost(drain, sel.polarity, r.polarity);
      used += cost;
      // Stats AFFICHÉES, gradées ou non (rivenDisplayStats) — un riven de sentinelle (sans table
      // de valeurs vérifiée, donc sans grade) donne quand même SES valeurs telles que saisies.
      const dispStats = rivenDisplayStats(r);
      return {
        slot, polarity: sel.polarity || null, placed: !!sel.placed, rank: r.rank,
        mod: {
          id: r.id, isRiven: true, riven_id: r.id, name: r.riven_name || r.weapon_name, image_name: r.image_name,
          rarity: 'Legendary', polarity: r.polarity, compat: r.weapon_name, type: null,
          fusion_limit: RIVEN_MAX_RANK, base_drain: RIVEN_BASE_DRAIN, wiki_url: null,
          // `max_stats` = texte "effet" généré depuis les stats affichées (rivenModText,
          // riven-grade.mjs) — consommé tel quel par modEffectText/parseModEffects, comme
          // n'importe quel vrai mod.
          max_stats: rivenModText(dispStats, r.riven_type), level_stats: null,
          set_uid: null, set_name: null, set_count: null, set_bonus: null,
          // Portés pour le calcul des stats riven NON modélisées (rivenUnmodeledStats, app.js) —
          // sans ça il faudrait re-fetch le riven côté front pour reconstruire la section
          // "Riven — other stats" du readout.
          rivenStats: dispStats, rivenType: r.riven_type,
        },
        cost,
      };
    }
    const m = sel ? byId.get(sel.id) : null;
    if (!sel || !m) return { slot, polarity: sel ? sel.polarity || null : null, placed: sel ? !!sel.placed : false, mod: null, rank: 0, cost: 0 };
    // Stance/Posture : base_drain NÉGATIF chez WFCD comme l'Aura — et comme l'Aura, ils DONNENT de
    // la capacité en jeu (vérifié wiki.warframe.com/w/Polarity : « Stance mods follow the same
    // capacity bonus system as Aura mods » — ×2 si polarité assortie, -20 % si différente ; Posture
    // = même mécanique côté Beast Claws, cf. modSlotsFor).
    const drain = modDrain(m.base_drain, fusionLimitOf(m), sel.rank);
    const isBonusSlot = isAuraSlotKey(slot) || slot === 'stance' || slot === 'posture';
    // Slot NATIF Penjaga d'un compagnon-créature (2026-09-07, signalé sur captures réelles : Helios
    // Prime « Targeting Receptor »/Oxylus « Assault Mode » calculés au coût BRUT au lieu du coût de
    // MATCH, alors qu'aucune Forma n'y est stockée) — cf. `companionCreaturePenjagaCost` ci-dessous
    // pour la source/la limite de cette règle. Sert UNIQUEMENT au calcul du coût — jamais la
    // `polarity` RENVOYÉE (icône affichée), qui reste `sel.polarity` tel quel (honnête, ce qui est
    // vraiment stocké) : la leçon du 3ᵉ correctif ci-dessus (repli natif Equinox/Hildryn, faux sur
    // 2 comptes réels) s'applique à l'affichage, pas au calcul — ici c'est un coût CONFIRMÉ par
    // capture réelle qui est en jeu, pas une polarité devinée à colorier.
    const costPolarity = companionCreaturePenjagaCost(category, type, sel.polarity, m.polarity);
    if (isBonusSlot) { bonus += auraBonus(drain, costPolarity, m.polarity); }
    else { used += polarityCost(drain, costPolarity, m.polarity); }
    return {
      slot, polarity: sel.polarity || null, placed: !!sel.placed, rank: sel.rank,
      // `level_stats` = effet PAR RANG (index = rang) : le rang d'un mod est éditable dans le build
      // creator, le readout de stats lit le palier du rang équipé (modEffectText, buildstats.mjs).
      // NULL sur base non ré-enrichie → le front replie sur `max_stats` (effet au rang max).
      // `?? 6` PAS `|| 6` : plusieurs mods de Précepte (ex. Targeting Receptor) ont un
      // `base_drain` LÉGITIMEMENT à 0 en base — `||` traiterait ce 0 comme absent et le
      // remplacerait par 6, corrompant à la fois l'affichage ET le recalcul de coût côté front
      // (modTileCost relit ce champ). Bug réel trouvé en vérifiant le correctif Penjaga
      // (2026-09-07) : Targeting Receptor affichait un coût de 5 au lieu du 2 réellement calculé
      // par le serveur — la bonne valeur de coût était déjà juste, seul CE champ d'affichage
      // mentait, et le front s'y fiait pour son propre recalcul.
      mod: { id: m.id, name: m.name, image_name: m.image_name, rarity: m.rarity, polarity: m.polarity, compat: m.compat, type: m.type || null, fusion_limit: fusionLimitOf(m), base_drain: m.base_drain ?? 6, wiki_url: m.wiki_url, max_stats: m.max_stats || null, level_stats: safeJsonArr(m.level_stats), set_uid: m.set_uid || null, set_name: m.set_name || null, set_count: m.set_count || null, set_bonus: safeJsonArr(m.set_bonus) },
      cost: isBonusSlot ? 0 : polarityCost(drain, costPolarity, m.polarity),
    };
  });
  // `base` = capacité de base BRUTE (rang max), `bonus` = capacité donnée par Aura/Stance À PART.
  // Le réacteur double SEULEMENT `base` (in-game : « Capacity sources » = Base + Half rank, ×2
  // Orokin Reactor, PUIS + Aura) → total = base×réacteur + bonus. Ne JAMAIS replier bonus dans base
  // (sinon le réacteur double aussi l'Aura, ex. Growing Power 14 → 88 au lieu de 74, bug signalé).
  return { slots, capacity: { used, base: baseCapacityFor(category, itemName), bonus } };
}
function resolveArcaneLoadout(rawJson, slots = ARCANE_SLOTS) {
  const chosen = safeJsonObj(rawJson) || {};
  const ids = slots.map((s) => chosen[s] && chosen[s].id).filter(Boolean);
  const byId = new Map();
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    for (const a of db.prepare(`SELECT id,name,image_name,rarity,type,max_rank,description FROM arcane WHERE id IN (${ph})`).all(...ids)) byId.set(a.id, a);
  }
  return slots.map((slot) => {
    const sel = chosen[slot];
    const a = sel ? byId.get(sel.id) : null;
    if (!sel || !a) return { slot, arcane: null, rank: 0 };
    return { slot, rank: Math.min(sel.rank || 0, arcaneMaxRankOf(a)), arcane: { id: a.id, name: a.name, image_name: a.image_name, rarity: a.rarity, max_rank: arcaneMaxRankOf(a), description: a.description || null } };
  });
}

// ---------- Helpers MODULAIRES (kitgun / amp / zaw / moa) ----------
// Valide les pièces choisies par l'utilisateur contre le catalogue `modular_part` (le serveur
// reste maître, esprit cleanShards/cleanRailjack). Accepte un assemblage PARTIEL (slots non
// remplis tolérés) pour ne pas bloquer un brouillon. Renvoie une chaîne JSON {slot:unique_name}.
function cleanModularParts(kind, raw) {
  const slots = slotsOf(kind);
  if (!slots.length || !raw || typeof raw !== 'object') return null;
  const out = {};
  const check = db.prepare('SELECT 1 FROM modular_part WHERE unique_name=? AND kind=? AND part_slot=?');
  for (const slot of slots) {
    const un = raw[slot];
    if (typeof un === 'string' && un && check.get(un, kind, slot)) out[slot] = un;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
// Classe (Primary/Secondary) d'un ASSEMBLAGE Kitgun, dérivée de SA pièce Grip (`grip_class`) — un
// Kitgun n'est PAS interchangeable entre les 2 catégories en jeu (2026-09-08, loadouts). Repli
// 'secondary' si Grip absent/non résolu (même repli que `resolveModular` pour le calcul de stats
// de combat, cf. plus bas). `partsRaw` = colonne `user_modular.parts` (JSON brut, pas encore parsé).
function kitgunGripClassOf(partsRaw) {
  const chosen = safeJson(partsRaw) || {};
  if (!chosen.Grip) return 'secondary';
  const p = db.prepare("SELECT grip_class FROM modular_part WHERE unique_name=? AND kind='kitgun' AND part_slot='Grip'").get(chosen.Grip);
  return (p && p.grip_class) || 'secondary';
}
// Résout une ligne user_modular en objet d'affichage : pièces (nom/image/MR par slot dans
// l'ordre du kind) + image de carte (pièce « primary » : Chamber/Prism/Strike/Model).
function resolveModular(row) {
  const slots = slotsOf(row.kind);
  const chosen = safeJson(row.parts) || {};
  const uns = slots.map((s) => chosen[s]).filter(Boolean);
  const byUn = new Map();
  if (uns.length) {
    const ph = uns.map(() => '?').join(',');
    for (const p of db.prepare(`SELECT id,unique_name,name,image_name,part_slot,mastery_req,grip_class,combat_stats FROM modular_part WHERE unique_name IN (${ph})`).all(...uns))
      byUn.set(p.unique_name, p);
  }
  const parts = slots.map((s) => {
    const un = chosen[s] || null;
    const p = un ? byUn.get(un) : null;
    // `modular_part_id` (2026-08-31) : SEULEMENT utile sur le slot "primary" (Chamber/Strike) —
    // le picker de riven du build creator s'en sert pour filtrer les rivens compatibles avec CETTE
    // pièce (cf. GET /api/rivens, resolveRiven.modular_part_id). Exposé pour tout part_slot rempli
    // (coût nul, la valeur est déjà en mémoire), le front ne lit que celui du slot primary.
    return { slot: s, unique_name: un, name: p ? p.name : null, image_name: p ? p.image_name : null, mastery_req: p ? p.mastery_req : 0, modular_part_id: p ? p.id : null };
  });
  const primarySlot = MODULAR_KINDS[row.kind] ? MODULAR_KINDS[row.kind].primary : null;
  const primary = parts.find((p) => p.slot === primarySlot);
  // Stats de combat (2026-08-31, demandé « recap des stats pour les Kitguns et Zaw… avec les
  // stats qui changent selon les mods » puis « ajout de l'encart statistiques comme sur les pages
  // companion pour les Hounds et Moas » puis 2026-09-06 « les modulaires (tous) ont-ils leurs
  // stats calculées ? ») : combine Chamber+Grip+Loader (kitgun) / Strike+Grip (zaw) / Core+Bracket
  // (hound) / Core+Gyro (moa) / Prism+Scaffold+Brace (amp) via src/modular-combat.mjs — même
  // contrat `base_stats` qu'une arme/un compagnon catalogue, consommé TEL QUEL par
  // buildStatsPanelHTML/computeWeaponStats/computeFrameStats (zéro nouvelle formule). Pièce(s) pas
  // encore assemblée(s) (brouillon, aucun kind exempté) → null, panneau masqué comme pour tout
  // objet sans base_stats connu (comportement déjà établi).
  let baseStats = null;
  if (row.kind === 'kitgun') {
    const chamber = byUn.get(chosen.Chamber);
    const grip = byUn.get(chosen.Grip);
    const loader = byUn.get(chosen.Loader);
    if (chamber && chamber.combat_stats) {
      baseStats = kitgunBaseStats(
        safeJsonObj(chamber.combat_stats), loader && loader.combat_stats ? safeJsonObj(loader.combat_stats) : null,
        (grip && grip.grip_class) || 'secondary', grip ? grip.name : null,
      );
    }
  } else if (row.kind === 'zaw') {
    const strike = byUn.get(chosen.Strike);
    const grip = byUn.get(chosen.Grip);
    if (strike && strike.combat_stats) {
      baseStats = zawBaseStats(safeJsonObj(strike.combat_stats), grip && grip.combat_stats ? safeJsonObj(grip.combat_stats) : null);
    }
  } else if (row.kind === 'hound') {
    const core = byUn.get(chosen.Core);
    const bracket = byUn.get(chosen.Bracket);
    if (core && core.combat_stats) {
      baseStats = houndBaseStats(safeJsonObj(core.combat_stats), bracket && bracket.combat_stats ? safeJsonObj(bracket.combat_stats) : null);
    }
  } else if (row.kind === 'moa') {
    const core = byUn.get(chosen.Core);
    const gyro = byUn.get(chosen.Gyro);
    if (core && core.combat_stats) {
      baseStats = moaBaseStats(safeJsonObj(core.combat_stats), gyro && gyro.combat_stats ? safeJsonObj(gyro.combat_stats) : null);
    }
  } else if (row.kind === 'amp') {
    const prism = byUn.get(chosen.Prism);
    const scaffold = byUn.get(chosen.Scaffold);
    const brace = byUn.get(chosen.Brace);
    if (prism && prism.combat_stats) {
      baseStats = ampBaseStats(
        safeJsonObj(prism.combat_stats), scaffold && scaffold.combat_stats ? safeJsonObj(scaffold.combat_stats) : null,
        brace && brace.combat_stats ? safeJsonObj(brace.combat_stats) : null,
      );
    }
  }
  return { id: row.id, kind: row.kind, name: row.name, notes: row.notes || '', parts, image_name: primary ? primary.image_name : null, base_stats: baseStats, is_auto_import: !!row.is_auto_import };
}
// Liste les modulaires d'un utilisateur + leurs builds (forme identique à buildCatalog :
// configs = { ...summarize(list), list }). Partagé par la route propriétaire et la route
// publique read-only (cf. /api/players/:username/modular).
function listModular(uid, mainlineMajor) {
  const rows = db.prepare('SELECT * FROM user_modular WHERE user_id=? ORDER BY position, id').all(uid);
  const kindByModId = new Map(rows.map((r) => [r.id, r.kind]));
  const allCfg = db.prepare('SELECT id,modular_id,name,build_version,notes,status,tags,template_url,share_token,is_favorite,is_auto_import,import_missing,is_new,mod_loadout,arcane_loadout,reactor FROM user_modular_config WHERE user_id=? ORDER BY position, id').all(uid);
  const byMod = new Map();
  for (const c of allCfg) {
    const entry = { id: c.id, name: c.name, build_version: c.build_version, notes: c.notes || '', status: c.status || 'in_progress', tags: safeJsonArr(c.tags), template_url: c.template_url || null, share_token: c.share_token || null, is_favorite: !!c.is_favorite, is_auto_import: !!c.is_auto_import, import_missing: !!c.import_missing, is_new: !!c.is_new, up_to_date: isUpToDate(c.build_version, mainlineMajor), reactor: c.reactor === 0 ? 0 : 1, mod_loadout: resolveModLoadout(c.mod_loadout, modularSlotCategory(kindByModId.get(c.modular_id)), null, null, uid), arcane_loadout: resolveArcaneLoadout(c.arcane_loadout, modularArcaneSlotsFor(kindByModId.get(c.modular_id))) };
    if (!byMod.has(c.modular_id)) byMod.set(c.modular_id, []);
    byMod.get(c.modular_id).push(entry);
  }
  return rows.map((r) => { const list = byMod.get(r.id) || []; return { ...resolveModular(r), is_new: list.some((c) => c.is_new), configs: { ...summarize(list), list } }; });
}

// ---------- Helpers LOADOUTS (presets d'arsenal façon in-game) ----------
// Valide les slots choisis par l'utilisateur (corps de requête) contre le catalogue `item` + la
// possession + la propriété de la config. Esprit cleanModularParts : le serveur reste maître,
// assemblage PARTIEL toléré (slots vides OK). Renvoie une chaîne JSON {key:{item_id,config_id}}
// ou null. Un build référencé puis supprimé retombe à config_id=null à la résolution (resolveLoadout).
// `companion_weapon` (2026-09-07) dépend du slot `companion` déjà traité — `companionPool` retient
// ce qu'il a résolu (`companionWeaponPool`, src/loadout.mjs) au fil de l'itération, DOIT rester
// après `companion` dans `slotsForKind` (cf. commentaire d'en-tête de LOADOUT_SLOTS).
function cleanLoadoutSlots(uid, raw, kind = 'warframe') {
  const shaped = shapeLoadoutSlots(raw, kind);
  const out = {};
  let companionPool = null;
  for (const def of slotsForKind(kind)) {
    const sel = shaped[def.key];
    if (!sel) { if (def.key === 'companion') companionPool = null; continue; }
    // Slot modulaire (Amp, Companion) : possession IMPLICITE (la ligne user_modular existe =
    // assemblé), pas de user_item à vérifier. Config optionnelle contre user_modular_config.
    // Présence de `sel.modular_id` (pas la définition statique du slot) décide cette branche —
    // Companion est HYBRIDE, peut recevoir soit ceci soit une sélection item ci-dessous.
    if (def.modularKinds && sel.modular_id) {
      const ph = def.modularKinds.map(() => '?').join(',');
      const m = db.prepare(`SELECT id,kind,parts FROM user_modular WHERE id=? AND user_id=? AND kind IN (${ph})`).get(sel.modular_id, uid, ...def.modularKinds);
      if (!m) { if (def.key === 'companion') companionPool = null; continue; }
      // `modularGripClass` (Primary/Secondary du slot Kitgun) : un Kitgun Grip-Secondary ne peut
      // jamais être ENREGISTRÉ dans le slot Primary et réciproquement, même si le client le tente
      // directement — le VRAI garde-fou, pas seulement l'exclusion du picker ci-dessus.
      if (def.modularGripClass && m.kind === 'kitgun' && kitgunGripClassOf(m.parts) !== def.modularGripClass) continue;
      let configId = null;
      if (sel.config_id) {
        const c = db.prepare('SELECT id FROM user_modular_config WHERE id=? AND user_id=? AND modular_id=?').get(sel.config_id, uid, m.id);
        if (c) configId = c.id;
      }
      out[def.key] = { modular_id: m.id, config_id: configId };
      if (def.key === 'companion') companionPool = companionWeaponPool(m.kind);
      continue;
    }
    if (!sel.item_id) { if (def.key === 'companion') companionPool = null; continue; }
    // L'item doit exister, occuper le bon slot (+ category/type si le slot les impose) et être possédé.
    const it = db.prepare('SELECT id,slot,category,type,unique_name FROM item WHERE id=?').get(sel.item_id);
    if (!it || it.slot !== def.slot) { if (def.key === 'companion') companionPool = null; continue; }
    if (def.category && it.category !== def.category) { if (def.key === 'companion') companionPool = null; continue; }
    if (def.type && it.type !== def.type) { if (def.key === 'companion') companionPool = null; continue; }
    // Companion Weapon : n'a de sens que si le compagnon déjà traité (juste au-dessus) EST une
    // sentinelle catalogue ou un MOA modulaire (pool 'shared') ou un Hound modulaire (pool 'hound',
    // 3 armes seulement) — sinon (Pet, ou compagnon absent) le slot reste vide, jamais un choix
    // incohérent stocké (le client n'a aucune autorité sur cette contrainte, cf. cleanModLoadout).
    if (def.key === 'companion_weapon' && sentinelWeaponPool(it.unique_name) !== companionPool) continue;
    const owned = db.prepare('SELECT owned FROM user_item WHERE user_id=? AND item_id=?').get(uid, sel.item_id);
    if (!owned || !owned.owned) continue;
    // Config optionnelle : doit appartenir à l'utilisateur ET porter sur ce même item.
    let configId = null;
    if (sel.config_id) {
      const c = db.prepare('SELECT id FROM config WHERE id=? AND user_id=? AND item_id=?').get(sel.config_id, uid, sel.item_id);
      if (c) configId = c.id;
    }
    out[def.key] = { item_id: sel.item_id, config_id: configId };
    if (def.key === 'companion') companionPool = companionWeaponPool(it.category);
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
// Résout une ligne user_loadout en objet d'affichage : chaque slot (dans l'ordre du kind de CETTE
// ligne, cf. slotsForKind) hydraté en { key, label, item:{…}|null, config:{…}|null }. icon =
// row.icon || portrait de la pièce héros (Warframe pour kind='warframe', frame Archwing pour
// kind='vehicle' — aucune des deux définitions n'a de slot 'warframe' ET 'archframe' à la fois,
// un seul des deux `find` peut matcher).
function resolveLoadout(row) {
  const { mainlineMajor } = getVersions();
  const kind = row.kind || 'warframe';
  let chosen = safeJson(row.slots) || {};
  // Lien PERMANENT vers un loadout Warframe/Vehicle source (2026-09-06, demandé « transforme le
  // raccourci en lien permanent ») : un Combined LIÉ ne stocke plus l'état de la moitié liée dans
  // sa propre colonne `slots` (celle-ci peut rester stale/vide, sans conséquence) — à CHAQUE
  // lecture, on substitue les clés concernées par l'état ACTUEL, EN DIRECT, du loadout source
  // (raw `{item_id,config_id}`, jamais un id inventé). Une clé absente côté source (jamais
  // remplie, OU vidée depuis) est retirée ici aussi — un slot vidé sur Titania doit se vider sur
  // le Combined, pas rester bloqué sur une ancienne valeur. Lien cassé/source supprimée (le DELETE
  // de loadout nettoie `link_*_id` à la source, cf. routes/loadouts.mjs) → repli silencieux sur
  // `row.slots` tel quel, jamais une erreur.
  if (kind === 'combined') {
    if (row.link_warframe_id) {
      const src = db.prepare("SELECT slots FROM user_loadout WHERE id=? AND user_id=? AND kind='warframe'").get(row.link_warframe_id, row.user_id);
      if (src) {
        const srcSlots = safeJson(src.slots) || {};
        const next = { ...chosen };
        for (const key of LOADOUT_SLOT_KEYS) { if (srcSlots[key]) next[key] = srcSlots[key]; else delete next[key]; }
        chosen = next;
      }
    }
    if (row.link_vehicle_id) {
      const src = db.prepare("SELECT slots FROM user_loadout WHERE id=? AND user_id=? AND kind='vehicle'").get(row.link_vehicle_id, row.user_id);
      if (src) {
        const srcSlots = safeJson(src.slots) || {};
        const next = { ...chosen };
        for (const key of VEHICLE_LOADOUT_SLOT_KEYS) { const ck = `veh_${key}`; if (srcSlots[key]) next[ck] = srcSlots[key]; else delete next[ck]; }
        chosen = next;
      }
    }
  }
  const slots = slotsForKind(kind).map((def) => {
    const sel = chosen[def.key];
    // Slot modulaire (Amp, Companion) : hydraté depuis user_modular/user_modular_config
    // (resolveModular pour name/image, même fonction que la page Modulaires) — `item` garde la
    // MÊME forme que les autres slots (le front n'a qu'un seul code de rendu), flag
    // `isModular`/`modularKind` en plus pour router le clic vers l'éditeur modulaire au lieu de la
    // fiche item. `sel.modular_id` (présence du CHAMP, pas la définition statique du slot) décide
    // cette branche : Companion est HYBRIDE (item Pet/Sentinel OU modulaire Hound/MOA), la branche
    // item juste en dessous reste son repli normal.
    if (def.modularKinds && sel && sel.modular_id) {
      const ph = def.modularKinds.map(() => '?').join(',');
      const m = db.prepare(`SELECT * FROM user_modular WHERE id=? AND user_id=? AND kind IN (${ph})`).get(sel.modular_id, row.user_id, ...def.modularKinds);
      if (!m) return { key: def.key, label: def.label, item: null, config: null };
      const resolved = resolveModular(m);
      let config = null;
      if (sel.config_id) {
        const c = db.prepare('SELECT id,name,status,build_version FROM user_modular_config WHERE id=? AND user_id=? AND modular_id=?').get(sel.config_id, row.user_id, m.id);
        if (c) config = { id: c.id, name: c.name, status: c.status || 'in_progress', build_version: c.build_version || null, up_to_date: isUpToDate(c.build_version, mainlineMajor) };
      }
      const kindLabel = (MODULAR_KINDS[m.kind] || {}).label || m.kind;
      return {
        key: def.key, label: def.label,
        item: { id: resolved.id, name: resolved.name, slot: def.slot || kindLabel, category: kindLabel, image_name: resolved.image_name, is_prime: false, mastery_req: 0, isModular: true, modularKind: m.kind },
        config,
      };
    }
    if (!sel || !sel.item_id) return { key: def.key, label: def.label, item: null, config: null };
    const it = db.prepare('SELECT id,name,slot,category,type,image_name,is_prime,mastery_req FROM item WHERE id=?').get(sel.item_id);
    if (!it) return { key: def.key, label: def.label, item: null, config: null };
    let config = null;
    if (sel.config_id) {
      const c = db.prepare('SELECT id,name,status,build_version FROM config WHERE id=? AND user_id=? AND item_id=?').get(sel.config_id, row.user_id, sel.item_id);
      if (c) config = { id: c.id, name: c.name, status: c.status || 'in_progress', build_version: c.build_version || null, up_to_date: isUpToDate(c.build_version, mainlineMajor) };
    }
    return {
      key: def.key, label: def.label,
      item: { id: it.id, name: it.name, slot: it.slot, category: it.category, image_name: it.image_name, is_prime: !!it.is_prime, mastery_req: it.mastery_req },
      config,
    };
  });
  const hero = slots.find((s) => s.key === 'warframe' || s.key === 'archframe');
  const icon = row.icon || (hero && hero.item ? hero.item.image_name : null);
  const filled = slots.filter((s) => s.item).length;
  // Filled/total FIGÉS sur les slots RÉELS ci-dessus (avant d'ajouter les entrées synthétiques
  // ci-dessous) : une arme exaltée n'est jamais un slot à REMPLIR soi-même, elle ne doit pas
  // gonfler le « N/8 gear » (même principe que companion_claws côté récap de stats, app.js).
  // BUG RÉEL corrigé (2026-09-08, signalé « 7/9 au lieu de 8/9, le zaw n'est pas compté même
  // s'il s'affiche ») : `companion_weapon` compte TOUJOURS dans les 9 slots du dénominateur,
  // même quand le compagnon actuel le rend structurellement INFRANCHISSABLE (un Pet — Kubrow/
  // Kavat/… — n'a jamais d'emplacement d'arme séparé, `companionWeaponPool` renvoie `null` pour
  // lui, cf. `cleanLoadoutSlots` qui applique déjà cette même règle à l'écriture) — l'éditeur
  // MASQUE déjà cette rangée entière dans ce cas (`renderLoadoutEditor`, jamais affichée comme
  // "à remplir"), mais le compteur continuait d'en tenir compte : un loadout par ailleurs
  // COMPLET pour un joueur avec un Kubrow plafonnait à N/9 au lieu de N/8, ce qui ressemblait à
  // un slot manquant (le Zaw du joueur, seul autre slot notable, était injustement soupçonné —
  // vérifié : son propre comptage n'a jamais été en cause). Retiré du dénominateur (ET du
  // numérateur, par construction — il ne peut de toute façon jamais être `filled`) dès que le
  // compagnon actuel ne supporte pas ce slot ; kind='vehicle' n'a pas cette clé, non concerné.
  let total = slotsForKind(kind).length;
  if (kind === 'warframe' || kind === 'combined') {
    const companionSlot = slots.find((s) => s.key === 'companion');
    const pool = companionSlot && companionSlot.item
      ? companionWeaponPool(companionSlot.item.isModular ? companionSlot.item.modularKind : companionSlot.item.category)
      : null;
    if (!pool) total -= 1;
  }
  const warframeSlot = slots.find((s) => s.key === 'warframe');
  if (warframeSlot && warframeSlot.item) slots.push(...exaltedLoadoutSlots(warframeSlot.item.id, row.user_id, 'warframe'));
  const necraKey = kind === 'combined' ? 'veh_necramech' : 'necramech';
  const necraSlot = slots.find((s) => s.key === necraKey);
  if (necraSlot && necraSlot.item) slots.push(...exaltedLoadoutSlots(necraSlot.item.id, row.user_id, necraKey));
  return {
    id: row.id, name: row.name, icon, kind, notes: row.notes || '', position: row.position, slots, filled,
    total, is_auto_import: !!row.is_auto_import,
    link_warframe_id: row.link_warframe_id || null, link_vehicle_id: row.link_vehicle_id || null,
  };
}
// Arme(s) exaltée(s) d'une Warframe/Necramech DÉJÀ choisie dans ce loadout, ajoutées en entrées
// SYNTHÉTIQUES read-only (2026-09-06, demandé « si le loadout comporte une Warframe/Necramech
// ayant une arme exaltée, l'ajouter et l'afficher ») : possession IMPLICITE (cf. src/links.mjs,
// `frameExalted` couvre Warframe ET Necramech depuis le fix 2026-08-10), jamais un slot à choisir
// soi-même — dérivée automatiquement du parent déjà sélectionné, MÊME esprit que `companion_claws`
// côté récap de stats (app.js) mais résolue ICI, côté serveur, pour que le rail (collapsed card)
// en profite aussi sans round-trip supplémentaire. Build = la config favorite de l'exaltée, sinon
// la 1ʳᵉ ; sans AUCUNE config, la tuile reste affichée quand même (comme un slot vide normal) —
// contrairement au récap qui exige un build, le rail montre déjà des tuiles vides ailleurs.
function exaltedLoadoutSlots(parentItemId, uid, parentKey) {
  const L = getLinks();
  const ids = L.frameExalted.get(parentItemId) || [];
  const { mainlineMajor } = getVersions();
  const out = [];
  for (const id of ids) {
    const it = db.prepare('SELECT id,name,slot,category,type,image_name,is_prime,mastery_req FROM item WHERE id=?').get(id);
    if (!it) continue;
    const cfgs = db.prepare('SELECT id,name,status,build_version,is_favorite FROM config WHERE user_id=? AND item_id=? ORDER BY is_favorite DESC, position, id').all(uid, id);
    const c = cfgs[0] || null;
    const config = c ? { id: c.id, name: c.name, status: c.status || 'in_progress', build_version: c.build_version || null, up_to_date: isUpToDate(c.build_version, mainlineMajor) } : null;
    out.push({
      key: `${parentKey}_exalted_${id}`, label: it.name, synthetic: true,
      item: { id: it.id, name: it.name, slot: it.slot, category: it.category, image_name: it.image_name, is_prime: !!it.is_prime, mastery_req: it.mastery_req },
      config,
    });
  }
  return out;
}
// Liste les loadouts d'un utilisateur (résolus). Ordre = position puis id. `kind` optionnel filtre
// (onglets Warframe/Véhicule de l'UI, cf. routes/loadouts.mjs) — omis = tous kinds confondus
// (onglet Combined).
function listLoadouts(uid, kind = null) {
  const rows = kind
    ? db.prepare('SELECT * FROM user_loadout WHERE user_id=? AND kind=? ORDER BY position, id').all(uid, kind)
    : db.prepare('SELECT * FROM user_loadout WHERE user_id=? ORDER BY position, id').all(uid);
  return rows.map(resolveLoadout);
}
// Palette du picker d'un slot : objets POSSÉDÉS éligibles (slot/category/type et/ou modularKinds)
// + leurs builds (forme allégée). [] si la clé de slot est inconnue pour CE kind. Un slot HYBRIDE
// (Companion : `modularKinds` ET `slot` tous deux définis) renvoie les DEUX familles concaténées —
// items en tête (ordre déjà alphabétique côté SQL), modulaires ensuite (`unique_name` ajouté aux
// items, utile au front pour classer une arme de sentinelle dans `sentinelWeaponPool`).
function loadoutOptions(uid, slotKey, kind = 'warframe') {
  const def = loadoutSlotDef(slotKey, kind);
  if (!def) return [];
  const { mainlineMajor } = getVersions();
  const out = [];
  // Slot(s) modulaire(s) (Amp, Companion) : palette = les user_modular des kinds acceptés
  // (possession implicite) + leurs configs — même forme de retour que la branche item ci-dessous
  // (configs allégées), flag `isModular`/`modularKind` en plus pour que le picker sache créer une
  // sélection {modular_id} au lieu de {item_id} et distinguer 2 objets aux id numériquement égaux
  // (séquences autoincrement DISTINCTES `item`/`user_modular`, collision possible — cf. front).
  if (def.modularKinds) {
    const ph = def.modularKinds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM user_modular WHERE user_id=? AND kind IN (${ph}) ORDER BY position, id`).all(uid, ...def.modularKinds);
    for (const r of rows) {
      // `modularGripClass` (Primary/Secondary du slot Kitgun, cf. src/loadout.mjs) : un Kitgun
      // Grip-Secondary n'apparaît jamais dans le picker Primary et réciproquement.
      if (def.modularGripClass && r.kind === 'kitgun' && kitgunGripClassOf(r.parts) !== def.modularGripClass) continue;
      const resolved = resolveModular(r);
      const cfgs = db.prepare('SELECT id,name,status,build_version FROM user_modular_config WHERE user_id=? AND modular_id=? ORDER BY position, id').all(uid, r.id)
        .map((c) => ({ id: c.id, name: c.name, status: c.status || 'in_progress', build_version: c.build_version || null, up_to_date: isUpToDate(c.build_version, mainlineMajor) }));
      out.push({ id: resolved.id, name: resolved.name, category: (MODULAR_KINDS[r.kind] || {}).label || r.kind, image_name: resolved.image_name, is_prime: false, mastery_req: 0, isModular: true, modularKind: r.kind, configs: cfgs });
    }
  }
  if (def.slot) {
    const where = ['i.slot=?', 'u.owned=1'];
    const args = [uid, def.slot];
    if (def.category) { where.push('i.category=?'); args.push(def.category); }
    if (def.type) { where.push('i.type=?'); args.push(def.type); }
    const rows = db.prepare(`
      SELECT i.id,i.name,i.category,i.image_name,i.is_prime,i.mastery_req,i.unique_name
      FROM item i JOIN user_item u ON u.item_id=i.id AND u.user_id=?
      WHERE ${where.join(' AND ')}
      ORDER BY i.base_name COLLATE NOCASE, i.is_prime`).all(...args);
    if (rows.length) {
      // Précharge les configs de ces items en une requête.
      const ids = rows.map((r) => r.id);
      const ph = ids.map(() => '?').join(',');
      const cfgByItem = new Map();
      for (const c of db.prepare(`SELECT id,item_id,name,status,build_version FROM config WHERE user_id=? AND item_id IN (${ph}) ORDER BY position, id`).all(uid, ...ids)) {
        if (!cfgByItem.has(c.item_id)) cfgByItem.set(c.item_id, []);
        cfgByItem.get(c.item_id).push({ id: c.id, name: c.name, status: c.status || 'in_progress', build_version: c.build_version || null, up_to_date: isUpToDate(c.build_version, mainlineMajor) });
      }
      for (const r of rows) out.push({
        id: r.id, name: r.name, category: r.category, image_name: r.image_name, is_prime: !!r.is_prime, mastery_req: r.mastery_req, unique_name: r.unique_name,
        configs: cfgByItem.get(r.id) || [],
      });
    }
  }
  return out;
}
// Payload de build RÉSOLU d'un slot de loadout (item possédé + une de ses configs), destiné au
// RÉCAP de stats en direct de l'éditeur (calcul front via public/js/buildstats.mjs) : base_stats +
// aptitudes effectives (Helminth substitué) + bonus Valence Kuva + slots mods/arcanes résolus +
// shards bruts. Même esprit que getSharedBuild/buildCatalog, pour UN couple item+config seul (le
// récap n'a besoin que des ≤8 slots configurés, pas de la palette entière). null si non possédé /
// config étrangère. Résout le pouvoir Helminth subsumé comme buildCatalog (helmAbilOf, factorisé ici).
function loadoutBuild(uid, itemId, configId) {
  const it = db.prepare('SELECT id,name,slot,category,type,base_stats,abilities,is_incarnon,incarnon_perks,weapon_passive,warframe_passive,weapon_class FROM item WHERE id=?').get(itemId);
  if (!it) return null;
  // Possession EFFECTIVE (bug réel corrigé 2026-09-05, cf. CLAUDE.md « companion siphon ») : cette
  // fonction ne servait avant qu'à des items DE SLOT DIRECT (jamais implicitement possédés), le
  // check `user_item.owned` brut suffisait. Devenue appelée aussi pour Beast Claws (possession
  // implicite via le compagnon, cf. src/links.mjs) — même repli qu'`effectiveOwned`
  // (routes/catalog.mjs)/`linkTile` ci-dessus, sinon toute Claws/exaltée/arme de sentinelle
  // n'ayant jamais eu de ligne `user_item` propre échouerait systématiquement ici.
  const ownerId = isImplicitOwned(itemId) ? implicitOwner(itemId) : itemId;
  const owned = ownerId != null && db.prepare('SELECT owned FROM user_item WHERE user_id=? AND item_id=?').get(uid, ownerId);
  if (!owned || !owned.owned) return null;
  // `configId` absent (2026-09-06, demandé « il manque la seconde arme [exaltée] » — courant
  // qu'un joueur n'ait jamais construit les DEUX armes exaltées d'une Warframe, cf.
  // exaltedLoadoutSlots) : repli sur un config VIDE plutôt qu'un échec total — stats de BASE du
  // catalogue seules, aucun mod/arcane/helminth/shard à superposer (tous les champs lus plus bas
  // sur `c` tolèrent déjà `null`, cf. resolveModLoadout/resolveArcaneLoadout). Un `configId`
  // EXPLICITEMENT fourni mais introuvable (mauvais id, appartient à un autre item/user) reste,
  // lui, un vrai échec — comportement inchangé.
  let c;
  if (configId) {
    c = db.prepare('SELECT * FROM config WHERE id=? AND user_id=? AND item_id=?').get(configId, uid, itemId);
    if (!c) return null;
  } else {
    c = { id: null, has_helminth: 0, helminth_ability: null, helminth_id: null, helminth_slot: null, incarnon_perks: null, mod_loadout: null, arcane_loadout: null, archon_shards: null };
  }
  const isWf = it.slot === 'Warframe';
  let abilities = isWf ? (safeJson(it.abilities) || []) : null;
  // Aptitude Helminth subsumée (imageName+description dans la frame source, ou catalogue innée).
  if (isWf && abilities && abilities.length && c.has_helminth && c.helminth_ability && c.helminth_slot != null) {
    let helm = null;
    if (!c.helminth_id) {
      const inn = INNATE_BY_NAME.get(c.helminth_ability.toLowerCase());
      helm = inn ? { description: inn.description } : null;
    } else {
      const fr = db.prepare('SELECT abilities FROM item WHERE id=?').get(c.helminth_id);
      helm = (fr ? (safeJson(fr.abilities) || []) : []).find((x) => x.name && x.name.toLowerCase() === c.helminth_ability.toLowerCase()) || null;
    }
    if (helm && c.helminth_slot >= 0 && c.helminth_slot < abilities.length) {
      abilities = abilities.map((a, i) => (i === c.helminth_slot
        ? { name: c.helminth_ability, description: helm.description || null }
        : { name: a.name, description: a.description }));
    }
  }
  const kb = isKuvaTenetCoda(it.name) ? db.prepare('SELECT kuva_bonus_element, kuva_bonus_pct FROM user_item WHERE user_id=? AND item_id=?').get(uid, itemId) : null;
  return {
    item_id: it.id, config_id: c.id, name: it.name, category: it.category, type: it.type,
    // Sous-type d'arme WFCD (Rifle/Shotgun/Sniper/Bow/Pistol/Dual Pistols/Throwing) — 2026-09-06,
    // demandé « que du conditionnel qui peut vraiment être activé » : nécessaire à `loCrossEff`
    // (app.js) pour vérifier qu'un buff cross-slot nommant un SOUS-TYPE précis (Arcane Momentum
    // « Sniper Rifles », Arcane Tempo « Shotguns »…) cible bien CETTE arme, pas n'importe quelle
    // arme de sa classe générique — cf. `classifyCrossStat`/`CROSS_SUBTYPE_WEAPON_CLASS`.
    weapon_class: it.weapon_class || null,
    // safeJsonObj(null) renvoie {} (jamais null) — TRUTHY, ferait passer le filtre du récap
    // (app.js loRecapHTML, `x.build.base_stats`) pour un item SANS stats (Tektolyst Artifact,
    // Beast Claws) et afficherait un onglet fantôme « No base stats for this item » plutôt que de
    // masquer proprement le slot, cf. même piège déjà corrigé pour GET /api/items/:id
    // (routes/catalog.mjs, CLAUDE.md Beast Claws).
    base_stats: mergeWarframePassive(mergeWeaponPassive(it.base_stats ? safeJsonObj(it.base_stats) : null, it.weapon_passive), it.warframe_passive),
    abilities,
    kuvaBonus: kb && kb.kuva_bonus_element ? { type: kb.kuva_bonus_element, pct: kb.kuva_bonus_pct || 0 } : null,
    // Incarnon evolutions (2026-09-05, cf. CLAUDE.md « perks Incarnon chiffrables ») : catalogue
    // {tier,options:[{n,e}]} + choix du joueur {tier:nom} — le récap de loadout (app.js loRecapHTML)
    // les plie dans le panneau conditionnel via parseIncarnonPerkEffect, comme le build creator.
    incarnonCatalog: it.is_incarnon ? safeJsonArr(it.incarnon_perks) : null,
    incarnonChosen: safeJsonObj(c.incarnon_perks),
    modSlots: resolveModLoadout(c.mod_loadout, it.category, it.name, it.type, uid, it.id).slots,
    arcaneSlots: resolveArcaneLoadout(c.arcane_loadout, arcaneSlotsFor(it.category, it.type, it.name)),
    shards: safeJson(c.archon_shards) || [],
  };
}
// Équivalent MODULAIRE de `loadoutBuild` ci-dessus (2026-09-08, demandé « pourquoi exclure les
// modulars des récaps de loadout ? » → implémenté) : Kitgun/Zaw/Amp/Hound/MOA n'existent pas dans
// `item` (ligne `user_modular`, séquence autoincrement SÉPARÉE — passer un `modular_id` à
// `loadoutBuild` risquerait de tomber par coïncidence sur un `item.id` sans rapport), donc jusqu'ici
// TOUJOURS exclus du récap (`!s.isModular`, app.js). Réutilise `resolveModular` (même `base_stats`
// que la fiche PROPRE du modulaire, Chamber+Grip+Loader/Strike+Grip/Core+Bracket/Core+Gyro/
// Prism+Scaffold+Brace, cf. src/modular-combat.mjs — zéro nouvelle formule) + `resolveModLoadout`/
// `resolveArcaneLoadout` avec `modularSlotCategory(kind)`/`modularArcaneSlotsFor(kind)` (même
// résolution DÉJÀ utilisée par `listModular` pour la page Modulaires elle-même). Possession
// IMPLICITE (la ligne existe = assemblé) — pas de `user_item` à vérifier. `configId` absent (même
// esprit que `loadoutBuild`) → stats de BASE seules. Champs SANS équivalent modulaire (abilities,
// kuvaBonus, incarnon, weapon_class WFCD, shards) restent `null` — jamais devinés.
function loadoutModularBuild(uid, modularId, configId) {
  const row = db.prepare('SELECT * FROM user_modular WHERE id=? AND user_id=?').get(modularId, uid);
  if (!row) return null;
  const resolved = resolveModular(row);
  let c;
  if (configId) {
    c = db.prepare('SELECT id, mod_loadout, arcane_loadout FROM user_modular_config WHERE id=? AND user_id=? AND modular_id=?').get(configId, uid, modularId);
    if (!c) return null;
  } else {
    c = { id: null, mod_loadout: null, arcane_loadout: null };
  }
  return {
    modular_id: row.id, config_id: c.id, name: resolved.name,
    category: (MODULAR_KINDS[row.kind] || {}).label || row.kind, type: row.kind, isModular: true,
    weapon_class: null,
    base_stats: resolved.base_stats, abilities: null, kuvaBonus: null, incarnonCatalog: null, incarnonChosen: null,
    modSlots: resolveModLoadout(c.mod_loadout, modularSlotCategory(row.kind), null, null, uid).slots,
    arcaneSlots: resolveArcaneLoadout(c.arcane_loadout, modularArcaneSlotsFor(row.kind)),
    shards: [],
  };
}
// Résout un jeton de partage (capacité opaque) en un build read-only complet, SANS session :
// la possession du lien suffit. Couvre les builds d'item (config) et de modulaire
// (user_modular_config). Renvoie { item, owner } façonné comme l'attend openPublicBuild côté
// front (item.configs.list = [le build partagé]), ou null si le jeton est inconnu.
function getSharedBuild(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{16,64}$/.test(token)) return null;
  const { mainlineMajor } = getVersions();

  // Build d'item classique.
  const c = db.prepare('SELECT * FROM config WHERE share_token=?').get(token);
  if (c) {
    const it = db.prepare('SELECT id,name,slot,category,type,mastery_req,image_name,is_prime,base_stats,alt_base_stats,abilities,alt_abilities,polarities,exilus_polarity,aura_polarity,alt_aura_polarity,weapon_passive,warframe_passive FROM item WHERE id=?').get(c.item_id);
    if (!it) return null;
    // `ownerPublic` : le nom de l'auteur ne devient un lien vers son dossier que si son profil
    // est public (sinon /api/players/:u répondrait 403 au visiteur anonyme).
    const ownerRow = db.prepare('SELECT username, is_public, is_guest FROM app_user WHERE id=?').get(c.user_id) || {};
    // Un invité n'a qu'un pseudo technique (guest-xxxx) : ne pas l'exposer dans la vue publique.
    const owner = ownerRow.is_guest ? null : (ownerRow.username || null);
    const ownerPublic = !!ownerRow.is_public;
    const ab = resolveHelmAbility(c.has_helminth, c.helminth_id, c.helminth_ability);
    const abAlt = resolveHelmAbility(c.alt_has_helminth, c.alt_helminth_id, c.alt_helminth_ability);
    const cfg = { id: c.id, name: c.name, build_version: c.build_version, notes: c.notes || '', has_helminth: !!c.has_helminth, helminth_ability: c.helminth_ability, helminth_slot: c.helminth_slot, helminth_image: ab ? ab.imageName : null, helminth_desc: ab ? (ab.description || null) : null, alt_has_helminth: !!c.alt_has_helminth, alt_helminth_ability: c.alt_helminth_ability, alt_helminth_slot: c.alt_helminth_slot, alt_helminth_image: abAlt ? abAlt.imageName : null, alt_helminth_desc: abAlt ? (abAlt.description || null) : null, status: c.status || 'in_progress', archon_shards: safeJson(c.archon_shards) || [], tags: safeJson(c.tags) || [], incarnon_perks: safeJsonObj(c.incarnon_perks), template_url: c.template_url || null, up_to_date: isUpToDate(c.build_version, mainlineMajor), reactor: c.reactor === 0 ? 0 : 1, alt_form: !!c.alt_form, mod_loadout: resolveModLoadout(c.mod_loadout, it.category, it.name, it.type, c.user_id, it.id), arcane_loadout: resolveArcaneLoadout(c.arcane_loadout, arcaneSlotsFor(it.category, it.type, it.name)), alt_reactor: c.alt_reactor === 0 ? 0 : 1, alt_mod_loadout: resolveModLoadout(c.alt_mod_loadout, it.category, it.name, it.type, c.user_id, it.id), alt_arcane_loadout: resolveArcaneLoadout(c.alt_arcane_loadout, arcaneSlotsFor(it.category, it.type, it.name)) };
    // Bonus Valence (élément+%) : propriété de l'exemplaire du PROPRIÉTAIRE du build partagé
    // (user_item.kuva_bonus_*, cf. cleanKuvaBonus), pas du visiteur anonyme sans session.
    const kb = isKuvaTenetCoda(it.name) ? db.prepare('SELECT kuva_bonus_element, kuva_bonus_pct FROM user_item WHERE user_id=? AND item_id=?').get(c.user_id, it.id) : null;
    // base_stats/alt_base_stats : NULL passé tel quel (jamais safeJsonObj(null)={} truthy — même
    // piège que loadoutBuild ci-dessus), sinon un build Tektolyst/Beast Claws partagé afficherait
    // un panneau de stats fantôme au visiteur.
    return { owner, ownerPublic, item: { id: it.id, name: it.name, slot: it.slot, category: it.category, type: it.type, mastery_req: it.mastery_req, image_name: it.image_name, is_prime: !!it.is_prime, base_stats: mergeWarframePassive(mergeWeaponPassive(it.base_stats ? safeJsonObj(it.base_stats) : null, it.weapon_passive), it.warframe_passive), alt_base_stats: mergeWarframePassive(mergeWeaponPassive(it.alt_base_stats ? safeJsonObj(it.alt_base_stats) : null, it.weapon_passive), it.warframe_passive), abilities: safeJson(it.abilities) || null, alt_abilities: safeJson(it.alt_abilities) || null, polarities: safeJson(it.polarities) || [], exilus_polarity: it.exilus_polarity || null, aura_polarity: it.aura_polarity || null, alt_aura_polarity: it.alt_aura_polarity || null, kuva_bonus_element: kb ? kb.kuva_bonus_element : null, kuva_bonus_pct: kb ? kb.kuva_bonus_pct : null, configs: { list: [cfg] } } };
  }

  // Build de modulaire (kitgun/amp/zaw/moa) : pas d'id d'item réel, en-tête dérivé de la pièce primaire.
  const mc = db.prepare('SELECT * FROM user_modular_config WHERE share_token=?').get(token);
  if (mc) {
    const m = db.prepare('SELECT * FROM user_modular WHERE id=?').get(mc.modular_id);
    if (!m) return null;
    const ownerRow = db.prepare('SELECT username, is_public, is_guest FROM app_user WHERE id=?').get(mc.user_id) || {};
    const owner = ownerRow.is_guest ? null : (ownerRow.username || null);
    const ownerPublic = !!ownerRow.is_public;
    const r = resolveModular(m);
    const label = (MODULAR_KINDS[m.kind] || {}).label || m.kind;
    const cfg = { id: mc.id, name: mc.name, build_version: mc.build_version, notes: mc.notes || '', status: mc.status || 'in_progress', tags: safeJsonArr(mc.tags), template_url: mc.template_url || null, up_to_date: isUpToDate(mc.build_version, mainlineMajor), reactor: mc.reactor === 0 ? 0 : 1, mod_loadout: resolveModLoadout(mc.mod_loadout, modularSlotCategory(m.kind), null, null, mc.user_id), arcane_loadout: resolveArcaneLoadout(mc.arcane_loadout, modularArcaneSlotsFor(m.kind)) };
    // En-tête dérivé de la pièce primaire (un assemblage n'est pas un `item` du catalogue) :
    // ni polarités natives ni base_stats, `slot:'Modular'` comme dans l'éditeur. Ce `return`
    // manquait : tout lien de partage d'un build MODULAIRE tombait sur le `return null` final
    // → « This shared build no longer exists » alors que le jeton était valide.
    return { owner, ownerPublic, item: { id: null, name: r.name, slot: 'Modular', category: label, type: null, mastery_req: 0, image_name: r.image_name, is_prime: false, base_stats: null, abilities: null, polarities: [], exilus_polarity: null, kuva_bonus_element: null, kuva_bonus_pct: null, configs: { list: [cfg] } } };
  }
  return null;
}

// ---------- Auth ----------
function getUser(req) { return userFromToken(parseCookies(req)[COOKIE_NAME]); }
// Statut admin = drapeau is_admin en base (promu via le CLI : admin.mjs grant <pseudo>).
function isAdmin(user) { return !!(user && user.is_admin); }
// Ajoute le drapeau isAdmin à l'objet utilisateur renvoyé au front.
function withAdmin(user) { return user ? { ...user, isAdmin: isAdmin(user) } : user; }

// Réimport du catalogue : on relance le script d'enrichissement dans un PROCESSUS ENFANT
// (il fait des écritures SQLite synchrones ; l'isoler évite de bloquer le serveur ; le
// busy_timeout côté DB rend l'accès concurrent sûr). Un seul import à la fois.
// État du ré-import admin (porté par ctx → routes/admin.mjs). Le job tourne en TÂCHE DE FOND et la
// route rend la main tout de suite (202) : l'enrich dure ~20-60 s (batching wiki 2026-07-18 ; ex
// ~12-14 min) et tenir la requête HTTP ouverte la rendait tributaire du navigateur/proxy — même
// esprit que le refresh warframe.market (`_wm`), que le front repolle. `running` sert aussi de
// verrou « un seul à la fois ».
const reimport = { running: false, startedAt: 0, finishedAt: 0, summary: null, error: null };
// Démarre un ré-import si aucun n'est en cours. `false` = déjà en cours (→ 409 côté route).
function startReimport() {
  if (reimport.running) return false;
  Object.assign(reimport, { running: true, startedAt: Date.now(), finishedAt: 0, summary: null, error: null });
  runEnrich().then(
    (summary) => { reimport.summary = summary; },
    (e) => { reimport.error = e.message; console.error('reimport:', e); },
  ).finally(() => {
    reimport.running = false;
    reimport.finishedAt = Date.now();
    invalidateVersionCache(); // l'enrichissement a pu ajouter des versions
    invalidateLinkCache();    // …ou de nouvelles exaltées / sentinelles à relier
    _relicsByTier = null; _fissures.data = null; // …ou changé le statut vaulted des reliques
    // Circuit/Baro mettent en cache le résultat DÉJÀ RÉSOLU (nom→id/image via `item`/`mod`), pas
    // juste la réponse externe brute : un ré-import qui peuple/corrige le catalogue doit donc les
    // invalider aussi, sinon un lookup raté avant l'enrich (catalogue vide/partiel) reste servi
    // jusqu'à expiration du TTL (30 min Circuit, bug vécu — Circuit sans images après un premier
    // enrich raté suivi d'un ré-import réussi).
    _circuit.data = null; _baro.data = null;
  });
  return true;
}
// Plafond du ré-import admin. Surchargeable (`ENRICH_TIMEOUT_MS`) : le wiki peut être lent, et un
// enrich tué à mi-parcours n'est pas rejouable partiellement — mieux vaut le laisser finir.
const ENRICH_TIMEOUT_MS = Math.max(60000, +process.env.ENRICH_TIMEOUT_MS || 1800000);
function runEnrich() {
  return new Promise((resolve, reject) => {
    const script = join(__dirname, 'scripts', 'enrich-official.mjs');
    const child = spawn(process.execPath, ['--experimental-sqlite', script], { cwd: __dirname });
    let out = '';
    const cap = (d) => { out += d.toString(); if (out.length > 20000) out = out.slice(-20000); };
    child.stdout.on('data', cap);
    child.stderr.on('data', cap);
    // 30 min : très large depuis le batching wiki 2026-07-18 (**mesuré ~15-17 s** sur run complet,
    // ex ~12-14 min quand chaque note d'acquisition/coût standing = 1 requête throttlée), mais un
    // enrich tué à mi-parcours n'est pas rejouable partiellement — mieux vaut ne jamais tuer un
    // run ralenti par le wiki (429/backoff jusqu'à 9 s × ~30 lots possibles). La transaction
    // restant atomique, un SIGKILL ne corromprait pas le catalogue — il perdrait juste les passes
    // tardives (notes d'acquisition, standing_cost), silencieusement pour l'utilisateur.
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`timeout exceeded (${Math.round(ENRICH_TIMEOUT_MS / 60000)} min)`)); // jamais en dur : ENRICH_TIMEOUT_MS est surchargeable
    }, ENRICH_TIMEOUT_MS);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out.split('\n').filter(Boolean).slice(-12).join('\n'));
      else reject(new Error('script exited with code ' + code));
    });
  });
}
function validCreds(b) {
  const u = (b.username || '').trim();
  const p = b.password || '';
  if (u.length < 3 || u.length > 32) return 'Username must be between 3 and 32 characters.';
  if (!/^[\w .\-]+$/u.test(u)) return 'Username: letters, digits, space, period, dash, underscore.';
  if (p.length < 6) return 'Password must be at least 6 characters.';
  return null;
}

// (authApi déplacé dans routes/auth.mjs — cf. dispatcher `api()` plus bas.)

// ---------- Import depuis le profil public Warframe ----------
// Le profil public (getProfileViewingData) ne demande AUCUN identifiant : on l'interroge par
// account ID (que le joueur lit dans son EE.log, à côté de « Logged in »). Sa clé
// LoadOutInventory.XPInfo liste tout ce qui a compté pour la maîtrise du compte (= possédé au
// moins une fois) → on en tire les unique_name pour cocher la possession. Helminth / Railjack /
// Archon Shards n'y figurent PAS (données d'inventaire authentifié, hors profil public) :
// cet import ne couvre donc QUE la possession.
const WF_PROFILE_HOSTS = {
  pc: 'https://api.warframe.com', ps4: 'https://api-ps4.warframe.com',
  xb1: 'https://api-xb1.warframe.com', swi: 'https://api-swi.warframe.com',
  ios: 'https://api-ios.warframe.com',
};
async function fetchWarframeProfile(accountId, platform) {
  const host = WF_PROFILE_HOSTS[platform] || WF_PROFILE_HOSTS.pc;
  const r = await fetchTimeout(`${host}/cdn/getProfileViewingData.php?playerId=${accountId}`, 12000);
  if (!r.ok) throw new Error(`profile fetch ${r.status}`);
  return r.json();
}
// Ensemble des unique_name maîtrisés. Robuste à la forme renvoyée (objet brut OU enveloppe
// { Results:[…] }). XPInfo est la source ; on ajoute l'équipement équipé (Suits/armes) par
// sécurité (forcément possédé). Renvoie aussi l'enregistrement pour son DisplayName.
function profileOwnedUniqueNames(profile) {
  const rec = profile?.Results?.[0] || profile || {};
  const lo = rec.LoadOutInventory || {};
  const names = new Set();
  for (const e of lo.XPInfo || lo.XpInfo || []) if (e && e.ItemType) names.add(e.ItemType);
  for (const cat of ['Suits', 'Pistols', 'LongGuns', 'Melee']) {
    for (const it of lo[cat] || []) if (it && it.ItemType) names.add(it.ItemType);
  }
  // AUCUN MOD ici : le profil public n'expose NI l'inventaire de mods (RawUpgrades, privé) NI les
  // mods équipés — vérifié sur une charge utile réelle (2026-07-16, 461 Ko) : `Configs[]` ne porte
  // que `Skins`/`Name`, aucun tableau `Upgrades`, et la seule famille `/Lotus/Upgrades/` présente
  // est `Skins`. Un walk de tout le sous-arbre remontait 493 chaînes → **0** correspondance avec
  // `mod.unique_name` (477 avec `item.unique_name`). L'ancien code prétendait le contraire et
  // alimentait un groupe « Equipped mods » toujours vide dans la revue d'import → retiré.
  // La possession de mods reste donc une saisie manuelle (onglet Mods), cf. docs/features.md.
  return { rec, names };
}

// ---------- Glyphs (icônes de profil) ----------
// Liste officielle des glyphs (WFCD/warframe-items), restreinte aux catégories « du jeu » (cf.
// GLYPH_ORDER/parseGlyphsWfcd, src/glyphs.mjs — SOURCE UNIQUE du parsing, 2026-08-31 puis fix
// 2026-09-01 : les glyphs sans sous-dossier rejoignent `Other` au lieu d'être écartés à tort).
// Réutilise `parseGlyphsWfcd` telle quelle (jamais une 2ᵉ implémentation divergente) — le picker
// d'avatar et le catalogue de collection (onglet Glyphs & Honoria) partagent le même parsing pour
// ne jamais diverger sur « quelles catégories comptent ». Images servies par le proxy /img/ (le
// CDN redirige vers GitHub raw, suivi par fetch). Cache mémoire (les glyphs évoluent rarement).
const GLYPHS_URL = 'https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Glyphs.json';
let _glyphs = null;
async function getGlyphs() {
  if (_glyphs) return _glyphs;
  const all = await (await fetchTimeout(GLYPHS_URL, 15000)).json();
  const list = parseGlyphsWfcd(all).map((g) => ({
    name: (g.name || '').replace(/ ?glyph$/i, '').trim() || g.name, image: g.image_name, cat: g.category,
  }));
  list.sort((a, b) => (GLYPH_ORDER.indexOf(a.cat) - GLYPH_ORDER.indexOf(b.cat)) || a.name.localeCompare(b.name));
  _glyphs = list;
  return list;
}

// Excalibur Prime : founders exclusive (event 2013), plus jamais obtenable → certains joueurs ne
// veulent plus le voir compter dans leur complétion. `unique_name` = clé stable (le nom bouge pas
// entre langues/versions WFCD, contrairement à l'id qui dépend de l'ordre d'enrich).
const EXCALIBUR_PRIME_UNAME = '/Lotus/Powersuits/Excalibur/ExcaliburPrime';
function excaliburPrimeHidden(userId) {
  const row = db.prepare('SELECT hide_excalibur_prime FROM app_user WHERE id=?').get(userId);
  return !!(row && row.hide_excalibur_prime);
}

// ---------- Catalogue (réutilisable) ----------
// Construit la liste catalogue (items + configs résumées) pour un utilisateur donné.
// Utilisé par /api/catalog (utilisateur courant) ET par les profils publics en lecture
// seule (cible + ownedOnly:true → ne montre que la collection possédée). `params` =
// URLSearchParams des filtres (slot/category/prime/owned/q/weaponType/companionType/…).
function buildCatalog(targetUserId, params, { ownedOnly = false } = {}) {
  const { mainlineMajor } = getVersions();
  const p = params;
  const where = [];
  const args = [targetUserId];
  // Les exaltées ne sont PAS des objets d'arsenal autonomes : elles sont accordées par une
  // Warframe (possession implicite) et accessibles via la fiche de leur frame (champ `links`).
  // On les retire donc de la grille pour éviter le doublon. L'arme de sentinelle, elle, N'EST PAS
  // liée à une sentinelle précise (2026-09-07, le joueur en équipe librement une sur n'importe
  // laquelle — cf. src/links.mjs) : elle reste un item d'arsenal normal, PAS retirée de la grille.
  where.push("i.category != 'Exalted'");
  // Beast Claws (arme innée synthétique) : retirée de la grille générale, accessible via la fiche
  // de son compagnon (`links.weapon`) — contrairement à l'arme de sentinelle ci-dessus.
  where.push("NOT (i.category='Pet' AND i.slot='Weapon')");
  // Excalibur Prime (founders exclusive, plus obtenable) : masqué de la grille ET des compteurs
  // si le PROPRIÉTAIRE de la collection cible (`targetUserId`, pas le visiteur) l'a désactivé —
  // c'est sa collection qui ne le compte plus, cohérent entre sa propre vue et son profil public.
  if (excaliburPrimeHidden(targetUserId)) { where.push('i.unique_name != ?'); args.push(EXCALIBUR_PRIME_UNAME); }
  // Onglet Companion : les armes de sentinelle (slot='Weapon', category='Sentinel') sont des items
  // d'arsenal NORMAUX (2026-09-07, plus de pairage figé à une sentinelle) — elles se mêlent donc
  // directement aux compagnons dans la requête, plutôt que d'être dérivées après coup. Segment
  // « All types|Pet|Sentinel|Weapon » : All types = compagnons + armes ensemble ; Pet/Sentinel =
  // compagnons purs de cette catégorie SEULS ; Weapon (pseudo-type, aucune category='Weapon' ne
  // vaut côté Companion) = armes seules.
  if (p.get('slot') === 'Companion') {
    const ct = p.get('companionType');
    if (ct === 'Weapon') { where.push("i.slot='Weapon' AND i.category='Sentinel'"); }
    else if (ct === 'Pet' || ct === 'Sentinel') { where.push('i.slot=? AND i.category=?'); args.push('Companion'); args.push(ct); }
    else { where.push("(i.slot='Companion' OR (i.slot='Weapon' AND i.category='Sentinel'))"); }
  } else if (p.get('slot')) { where.push('i.slot=?'); args.push(p.get('slot')); }
  if (p.get('category')) { where.push('i.category=?'); args.push(p.get('category')); }
  if (p.get('prime') === '1') where.push('i.is_prime=1');
  if (p.get('prime') === '0') where.push('i.is_prime=0');
  if (ownedOnly) where.push('COALESCE(u.owned,0)=1');
  else if (p.get('owned') === '1') where.push('COALESCE(u.owned,0)=1');
  else if (p.get('owned') === '0') where.push('COALESCE(u.owned,0)=0');
  if (p.get('q')) {
    const q = '%' + p.get('q') + '%';
    // Les exaltées/Venari sont retirées de la grille. Si la recherche matche le nom d'un tel objet
    // lié, on fait remonter sa FRAME porteuse (résolveur de liens) pour qu'elle reste trouvable
    // depuis le nom de l'exaltée. Les armes de sentinelle n'ont plus de porteur à remonter (elles
    // sont déjà dans la grille, matchées directement par leur propre nom ci-dessous).
    const L = getLinks();
    const childParent = (childId) => L.exaltedParent.get(childId) ?? L.clawsPet.get(childId) ?? null;
    const exIds = [...L.exaltedParent.keys(), ...L.clawsPet.keys()];
    let frameIds = [];
    if (exIds.length) {
      const ph = exIds.map(() => '?').join(',');
      frameIds = db.prepare(`SELECT id FROM item WHERE id IN (${ph}) AND name LIKE ?`).all(...exIds, q)
        .map((r) => childParent(r.id)).filter((x) => x != null);
    }
    let clause = '(i.name LIKE ? OR COALESCE(u.notes,\'\') LIKE ? OR EXISTS (SELECT 1 FROM config c WHERE c.item_id=i.id AND c.user_id=? AND c.notes LIKE ?)';
    args.push(q, q, targetUserId, q);
    if (frameIds.length) { clause += ` OR i.id IN (${frameIds.map(() => '?').join(',')})`; args.push(...frameIds); }
    clause += ')';
    where.push(clause);
  }
  if (p.get('weaponType')) { where.push('i.slot=? AND i.category=?'); args.push('Weapon'); args.push(p.get('weaponType')); }
  const sql = `
    SELECT i.*, COALESCE(u.owned,0) AS owned, COALESCE(u.notes,'') AS user_notes, COALESCE(u.incarnon,0) AS incarnon,
      u.kuva_bonus_element AS kuva_bonus_element, u.kuva_bonus_pct AS kuva_bonus_pct, COALESCE(u.is_new,0) AS is_new
    FROM item i LEFT JOIN user_item u ON u.item_id=i.id AND u.user_id=?
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY i.base_name COLLATE NOCASE, i.is_prime`;
  const rows = db.prepare(sql).all(...args);
  // Précharge toutes les configs de l'utilisateur en une requête
  const allCfg = db.prepare('SELECT id,item_id,name,build_version,notes,has_helminth,helminth_id,helminth_ability,helminth_slot,alt_has_helminth,alt_helminth_id,alt_helminth_ability,alt_helminth_slot,status,archon_shards,tags,incarnon_perks,template_url,mod_loadout,arcane_loadout,reactor,alt_mod_loadout,alt_arcane_loadout,alt_reactor,alt_form,is_auto_import,import_missing,is_new FROM config WHERE user_id=? ORDER BY position, id').all(targetUserId);
  // Résout l'icône du pouvoir subsumé (imageName de l'aptitude dans la frame source helminth_id)
  const helmIds = [...new Set(allCfg.filter((c) => c.has_helminth && c.helminth_id).map((c) => c.helminth_id))];
  const helmAbil = new Map();
  if (helmIds.length) {
    const ph = helmIds.map(() => '?').join(',');
    for (const fr of db.prepare(`SELECT id,abilities FROM item WHERE id IN (${ph})`).all(...helmIds)) {
      helmAbil.set(fr.id, safeJson(fr.abilities) || []);
    }
  }
  // Retrouve l'aptitude subsumée (imageName + description) dans la frame source helminth_id.
  // Sans helminth_id mais avec une aptitude nommée → capacité Helminth innée (catalogue statique).
  const helmAbilOf = (c) => {
    if (!c.has_helminth || !c.helminth_ability) return null;
    if (!c.helminth_id) {
      const inn = INNATE_BY_NAME.get(c.helminth_ability.toLowerCase());
      return inn ? { imageName: inn.image, description: inn.description } : null;
    }
    return (helmAbil.get(c.helminth_id) || []).find((x) => x.name && x.name.toLowerCase() === c.helminth_ability.toLowerCase()) || null;
  };
  const itemMeta = new Map(rows.map((r) => [r.id, r]));
  const byItem = new Map();
  for (const c of allCfg) {
    const ab = helmAbilOf(c);
    // Helminth de la forme jumelle : cas rare (Sirius & Orion seul), pas de preload dédié —
    // résolution directe (esprit shapeConfigs/getSharedBuild).
    const abAlt = resolveHelmAbility(c.alt_has_helminth, c.alt_helminth_id, c.alt_helminth_ability);
    const meta = itemMeta.get(c.item_id);
    const entry = { id: c.id, name: c.name, build_version: c.build_version, notes: c.notes || '', has_helminth: !!c.has_helminth, helminth_ability: c.helminth_ability, helminth_slot: c.helminth_slot, helminth_image: ab ? ab.imageName : null, helminth_desc: ab ? (ab.description || null) : null, alt_has_helminth: !!c.alt_has_helminth, alt_helminth_ability: c.alt_helminth_ability, alt_helminth_slot: c.alt_helminth_slot, alt_helminth_image: abAlt ? abAlt.imageName : null, alt_helminth_desc: abAlt ? (abAlt.description || null) : null, status: c.status || 'in_progress', archon_shards: safeJson(c.archon_shards) || [], tags: safeJson(c.tags) || [], incarnon_perks: safeJsonObj(c.incarnon_perks), template_url: c.template_url || null, up_to_date: isUpToDate(c.build_version, mainlineMajor), reactor: c.reactor === 0 ? 0 : 1, alt_form: !!c.alt_form, is_auto_import: !!c.is_auto_import, import_missing: !!c.import_missing, is_new: !!c.is_new, mod_loadout: resolveModLoadout(c.mod_loadout, meta ? meta.category : null, meta ? meta.name : null, meta ? meta.type : null, targetUserId, c.item_id), arcane_loadout: resolveArcaneLoadout(c.arcane_loadout, meta ? arcaneSlotsFor(meta.category, meta.type, meta.name) : ARCANE_SLOTS), alt_reactor: c.alt_reactor === 0 ? 0 : 1, alt_mod_loadout: resolveModLoadout(c.alt_mod_loadout, meta ? meta.category : null, meta ? meta.name : null, meta ? meta.type : null, targetUserId, c.item_id), alt_arcane_loadout: resolveArcaneLoadout(c.alt_arcane_loadout, meta ? arcaneSlotsFor(meta.category, meta.type, meta.name) : ARCANE_SLOTS) };
    if (!byItem.has(c.item_id)) byItem.set(c.item_id, []);
    byItem.get(c.item_id).push(entry);
  }
  let items = rows.map((r) => {
    const list = byItem.get(r.id) || [];
    return { ...r, owned: !!r.owned, is_prime: !!r.is_prime, is_subsumable: !!r.is_subsumable,
      is_incarnon: !!r.is_incarnon, incarnon_innate: !!r.incarnon_innate, incarnon: !!r.incarnon, incarnon_perks: safeJsonArr(r.incarnon_perks),
      is_new: !!r.is_new || list.some((c) => c.is_new),
      configs: { ...summarize(list), list } };
  });
  if (p.get('configured') === '1') items = items.filter((i) => i.configs.total > 0);
  if (p.get('helminth') === '1') items = items.filter((i) => i.configs.withHelminth > 0);
  if (p.get('shards') === '1') items = items.filter((i) => i.configs.withShards > 0);
  if (p.get('incarnon') === '1') items = items.filter((i) => i.is_incarnon);
  if (p.get('unique') === '1') {
    // Items sont triés par base_name, is_prime (0 puis 1) — on garde le dernier par base_name (Prime si dispo)
    const seen = new Map();
    for (const it of items) seen.set(it.base_name, it);
    items = [...seen.values()];
  }
  let weaponTypes = [];
  if (p.get('slot') === 'Weapon') {
    // Exalted + armes de sentinelle + Beast Claws exclus : pas dans la grille (possession implicite
    // via porteur, cf. links). Buckets 'Sentinel'/'Pet' disparaissent donc (sinon filtre fantôme,
    // toujours vide vu l'exclusion en tête de buildCatalog).
    const WEAPON_TYPE_ORDER = ['Primary', 'Secondary', 'Melee', 'Archwing', 'Focus'];
    const rawTypes = db.prepare("SELECT DISTINCT category FROM item WHERE slot='Weapon' AND category IS NOT NULL AND category != 'Exalted' AND category != 'Sentinel' AND category != 'Pet'").all().map((r) => r.category);
    weaponTypes = WEAPON_TYPE_ORDER.filter((t) => rawTypes.includes(t)).concat(rawTypes.filter((t) => !WEAPON_TYPE_ORDER.includes(t)));
  }
  let companionTypes = [];
  if (p.get('slot') === 'Companion') {
    companionTypes = db.prepare("SELECT DISTINCT category FROM item WHERE slot='Companion' AND category IS NOT NULL ORDER BY category").all().map((r) => r.category);
    // Pseudo-type : les armes de sentinelle injectées (Sweeper, Deconstructor…) n'ont pas
    // category='Companion' donc jamais dans la requête ci-dessus — bouton dédié ajouté à la main.
    companionTypes.push('Weapon');
  }
  return { mainlineMajor, items, weaponTypes, companionTypes };
}

// ---------- Contexte partagé des routes ----------
// Toutes les dépendances dont les modules routes/*.mjs ont besoin (db + helpers). Passé en
// premier argument de chaque handler ; évite tout import circulaire (les routes ne référencent
// jamais server.mjs). `reimport` est un verrou mutable partagé (un seul réimport à la fois).
const ctx = {
  db, getMeta,
  json, readBody,
  isSecure, rateLimit, clientIp, verifyTurnstile, TURNSTILE_SITEKEY,
  getUser, isAdmin, withAdmin,
  getVersions, isUpToDate, invalidateVersionCache,
  resolveItemLinks, resolvePublicLinks, isImplicitOwned, implicitOwner, invalidateLinkCache, getSharedBuild, resolveHelmAbility,
  buildCatalog, summarize, resolveModular, listModular, cleanModularParts,
  safeJson, safeJsonObj, safeJsonArr,
  normalizeGoal, placeGoalByPriority, goalToJson,
  TASKS, customTaskToCatalog, normalizeCustomTask, isOwnedCustomTask, validTaskIds,
  cleanShards, cleanTags, cleanIncarnonPerks,
  cleanModLoadout, cleanArcaneLoadout, resolveModLoadout, resolveArcaneLoadout,
  isKuvaTenetCoda, KUVA_BONUS_ELEMENTS, KUVA_BONUS_MAX_PCT, KUVA_BONUS_MIN_PCT, cleanKuvaBonus,
  MOD_SLOTS, ARCANE_SLOTS, modCompatTags, modularModCompatTags, arcaneCompatTags, modularArcaneCompatTags, modularArcaneCompatTagsForSlot, modularSlotCategory,
  exaltedCompatType, sentinelWeaponCompatType, beastClawsCompatTags, petCompatTags, arcaneSlotsFor, modularArcaneSlotsFor, itemArcaneSlots, itemArcaneSlotCompat, arcaneCompatTagsForSlot,
  cleanRailjack, emptyRailjack, RJ_CATALOG,
  isModularKind, slotsOf, MODULAR_KINDS,
  LOADOUT_SLOTS, cleanLoadoutSlots, resolveLoadout, listLoadouts, loadoutOptions, loadoutBuild, loadoutModularBuild,
  HELMINTH_INNATE, INNATE_BY_KEY, INNATE_BY_NAME,
  getGlyphs, fetchWarframeProfile, profileOwnedUniqueNames, WF_PROFILE_HOSTS,
  getArbitration, getCycles, computeSingleCycle, getCircuit, getVoidTrader, getBounties, getFissures, getResurgence, getMarketPrices, startMarketRefresh,
  validCreds, verifyUser, createUser, userExists, createSession, destroySession,
  createGuestUser, claimGuest, GUEST_SESSION_DAYS,
  parseCookies, COOKIE_NAME, sessionCookie, clearCookie,
  getUserById, deleteUser, setPassword, wipeUserData, runEnrich, reimport, startReimport,
  EXCALIBUR_PRIME_UNAME, excaliburPrimeHidden,
};

// Table de dispatch des routes AUTHENTIFIÉES, par premier segment de chemin (seg[0]).
// Plusieurs segments peuvent partager un module (ex. items/configs/acquisition → catalog).
const AUTHED_ROUTES = {
  home: homeRoutes,
  catalog: catalogRoutes, items: catalogRoutes, acquisition: catalogRoutes,
  mods: catalogRoutes, arcanes: catalogRoutes, syndicates: catalogRoutes,
  configs: configRoutes,
  modular: modularRoutes, 'modular-configs': modularRoutes,
  loadouts: loadoutsRoutes,
  helminth: helminthRoutes, 'helminth-innate': helminthRoutes, 'helminth-owned': helminthRoutes,
  tasks: tasksRoutes,
  goals: goalsRoutes,
  railjack: railjackRoutes,
  fissures: fissuresRoutes, // liste publique (public.mjs) ; ici seulement /prefs & /pref/:node
  resurgence: fissuresRoutes, // liste publique (public.mjs) ; ici seulement /item/:key (coche Owned « other »)
  'bounty-alerts': bountyAlertsRoutes, // liste publique des bounties elle-même (public.mjs) ; ici seulement les règles d'alerte
  duviri: duviriRoutes,     // carte publique (public.mjs) ; ici seulement le suivi de collection
  liches: lichesRoutes,
  cosmetics: cosmeticsRoutes, // catalogue public déplacé ici : possession désormais mutante (cf. routes/cosmetics.mjs)
  glyphs: glyphsRoutes, honorifics: glyphsRoutes, // 1 module gère les 2 chemins (cf. routes/glyphs.mjs)
  rivens: rivensRoutes,
  // `players` n'est PAS ici : profils publics lisibles sans session (cf. dispatch ci-dessous).
  import: accountRoutes, avatars: accountRoutes, profile: accountRoutes,
  admin: adminRoutes,
};

// ---------- API : aiguillage ----------
// Même ordre que l'ancien monolithe : CSRF → /api/config & /api/auth → routes publiques
// (sans session) → barrière d'authentification → routes authentifiées. Un handler « marque »
// qu'il a traité la requête en écrivant la réponse (res.writableEnded) ; sinon on poursuit.
async function api(req, res, url) {
  const seg = url.pathname.split('/').filter(Boolean).slice(1);
  const method = req.method;

  // Anti-CSRF : toute requête mutante doit provenir de notre propre origine.
  if (!sameOrigin(req)) return json(res, { error: 'origin not authorized' }, 403);

  if (seg[0] === 'auth') return authRoutes.handle(ctx, req, res, seg, method);

  // /api/config — clé de SITE Turnstile (publique). Chaîne vide si l'anti-bot n'est pas configuré.
  if (seg[0] === 'config' && method === 'GET') return json(res, { turnstileSiteKey: TURNSTILE_SITEKEY });

  const { mainlineMajor, latest } = getVersions();

  // Routes publiques (meta / versions / alerts / bounties) : n'écrivent que si seg[0] matche.
  await publicRoutes.handle(ctx, req, res, seg, method, url, mainlineMajor, latest);
  if (res.writableEnded) return;

  // Partage de build : lecture seule par jeton, SANS session (la possession du lien suffit).
  await shareRoutes.handle(ctx, req, res, seg, method);
  if (res.writableEnded) return;

  const user = getUser(req);

  // Profils publics : LECTURE SEULE (GET only). Un profil nommé est lisible sans session — même
  // logique que le partage de build. Le module reçoit `user` (potentiellement null) et refuse
  // lui-même l'annuaire `/api/players` à un anonyme (401). Toute méthode mutante n'y est pas
  // traitée → elle retombe sur la barrière ci-dessous.
  await playersRoutes.handle(ctx, req, res, seg, method, url, user, mainlineMajor);
  if (res.writableEnded) return;

  // ----- À partir d'ici : authentification requise -----
  if (!user) return json(res, { error: 'not authenticated' }, 401);

  const mod = AUTHED_ROUTES[seg[0]];
  if (mod) {
    await mod.handle(ctx, req, res, seg, method, url, user, mainlineMajor);
    if (res.writableEnded) return;
  }
  return json(res, { error: 'unknown route' }, 404);
}

function safeJson(s) { try { return s ? JSON.parse(s) : []; } catch { return []; } }
// Comme safeJson mais défaut {} (objets, ex. perks Incarnon par config = map tier→option).
function safeJsonObj(s) { try { const v = s ? JSON.parse(s) : null; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } }
// Comme safeJson mais garantit un tableau (catalogue de perks Incarnon = [{tier,options}]).
function safeJsonArr(s) { try { const v = s ? JSON.parse(s) : null; return Array.isArray(v) ? v : []; } catch { return []; } }

// ---------- Alertes : arbitration (données communautaires browse.wf) ----------
// L'arbitration n'est plus dans le WorldState public de DE : elle suit une rotation
// horaire déterministe. browse.wf publie le planning (arbys.txt : lignes
// « timestamp_unix,SolNode », une par heure) et la table des nœuds (ExportRegions).
// On résout le nœud courant et on met le tout en cache mémoire.
const ARBY_URL = 'https://browse.wf/arbys.txt';
const ARBY_REGIONS_URL = 'https://browse.wf/warframe-public-export-plus/ExportRegions.json';
// Table des noms lisibles de nœuds (WFCD) : `value` = « Nom (Planète) ». ExportRegions
// ne fournit pour certains nœuds (Void notamment) qu'une clé de traduction générique
// (ex. name = `…/VoidNode9`) dont le dernier segment N'EST PAS le nom affiché en jeu.
const ARBY_NODES_URL = 'https://raw.githubusercontent.com/WFCD/warframe-worldstate-data/master/data/solNodes.json';
const ARBY_MISSION = {
  MT_TERRITORY: 'Interception', MT_DEFENSE: 'Defense', MT_SURVIVAL: 'Survival',
  MT_EXCAVATE: 'Excavation', MT_ARTIFACT: 'Disruption', MT_EVACUATION: 'Defection',
  MT_ALCHEMY: 'Alchemy', MT_VOID_CASCADE: 'Void Cascade', MT_CORRUPTION: 'Void Flood',
  MT_ARMAGEDDON: 'Void Armageddon', MT_ASSAULT: 'Mirror Defense', MT_SALVAGE: 'Infested Salvage',
};
const ARBY_FACTION = {
  FC_GRINEER: 'Grineer', FC_CORPUS: 'Corpus', FC_INFESTATION: 'Infested',
  FC_OROKIN: 'Corrupted', FC_CORRUPTED: 'Corrupted', FC_SENTIENT: 'Sentient',
  FC_MITW: 'Murmur', FC_NARMER: 'Narmer', // Whispers in the Walls (Deimos Alchemy/Cambire) ; Narmer
};
const lastSeg = (s) => (s || '').split('/').pop();
const _arby = { fetchedAt: 0, lines: null, regions: null, nodes: null };

// fetch avec timeout dur : sans ça une source amont lente (browse.wf / warframestat)
// fait pendre indéfiniment la réponse /api/alerts (et le client reste sur « Loading… »).
async function fetchTimeout(url, ms = 8000) {
  return fetch(url, { signal: AbortSignal.timeout(ms) });
}

async function getArbitration() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!_arby.lines || nowSec - _arby.fetchedAt > 3600) {
    const txt = await (await fetchTimeout(ARBY_URL)).text();
    _arby.lines = txt.trim().split('\n').map((l) => l.split(','));
    _arby.fetchedAt = nowSec;
  }
  if (!_arby.regions) _arby.regions = await (await fetchTimeout(ARBY_REGIONS_URL)).json();
  if (!_arby.nodes) {
    // Non bloquant : si la table des noms échoue, on retombera sur lastSeg.
    try { _arby.nodes = await (await fetchTimeout(ARBY_NODES_URL)).json(); }
    catch (e) { console.error('solNodes fetch failed', e); _arby.nodes = {}; }
  }

  let cur = null, next = null;
  for (const row of _arby.lines) {
    if (+row[0] <= nowSec) cur = row; else { next = row; break; }
  }
  if (!cur) return null;
  const n = _arby.regions[cur[1]] || {};
  // Nom lisible : priorité à solNodes (`value` = « Nom (Planète) »), sinon lastSeg.
  const sv = (_arby.nodes && _arby.nodes[cur[1]] && _arby.nodes[cur[1]].value) || '';
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(sv);
  const name = m ? m[1] : (sv || lastSeg(n.name));
  const planet = m ? m[2] : lastSeg(n.systemName);
  return {
    node: cur[1],
    name,
    planet,
    type: ARBY_MISSION[n.missionType] || lastSeg(n.missionName) || n.missionType || 'Unknown',
    enemy: ARBY_FACTION[n.faction] || n.faction || 'Unknown',
    minLevel: 60, maxLevel: 80,
    credits: 50000, // récompense crédits fixe de l'arbitration (non fournie par browse.wf)
    activation: +cur[0] * 1000,
    expiry: next ? +next[0] * 1000 : null,
  };
}

// ---------- Cycles open world (Plains/Vallis/Cambion) ----------
// Cycles jour/nuit, chaud/froid, Fass/Vome. Déterministes mais dépendant d'un ancrage :
// on s'appuie sur l'API warframestat (même famille que le CDN images) qui renvoie
// l'état courant + l'expiration exacte. Cache mémoire par cycle jusqu'à sa propre
// expiration (un cycle ne change pas avant) pour limiter les appels réseau.
const CYCLE_API = 'https://api.warframestat.us/pc';
const CYCLE_DEFS = [
  { key: 'cetus', ep: 'cetusCycle' },
  { key: 'vallis', ep: 'vallisCycle' },
  { key: 'cambion', ep: 'cambionCycle' },
  { key: 'duviri', ep: 'duviriCycle' },
];
const _cycles = {}; // key -> { key, state, activation, expiry }

// Fallback mathématique basé sur des époques de référence connues, utilisé quand
// warframestat est inaccessible. Les résultats sont mis en cache dans _cycles avec
// l'expiration calculée pour éviter de re-tenter warframestat à chaque requête.
// Constantes RE-VÉRIFIÉES (2026-07-13) contre wiki.warframe.com, WFCD/warframe-worldstate-parser
// (la lib derrière warframestat) et spaceninjaserver/SpaceNinjaServer (réimplémentation du
// serveur DE) — les anciennes valeurs (Vallis 16/8 min, Cambion 100/100 min, Duviri 60 min/humeur,
// Cetus période 9 000 000 ms pile) étaient toutes fausses.
// Cetus : la VRAIE période DE est 24/timeOfDayRate = 8 998 874.97 ms (≈150 min − 1 125 ms,
// timeOfDayRate=0.0026670000515878, cf. SpaceNinjaServer worldStateService.ts) — à période
// 9 000 000 fixe l'ancien fallback dérivait de ~19 min/an (il affichait « night » en plein jour à
// la date de la vérif). L'ancrage de phase peut encore glisser lors de rares resets serveur DE :
// époque calibrée sur un début de jour OBSERVÉ live (warframestat, 2026-07-13T08:00:00Z), jour =
// 2/3 de période (100 min), nuit = 1/3 (50 min).
const CETUS_PERIOD = 24 / 0.0026670000515878 * 1000; // 8 998 874.97 ms
const CYCLE_MATH = [
  { key: 'cetus',   epoch: 1783929600000, total: CETUS_PERIOD, phases: [
    { state: 'day',  dur: CETUS_PERIOD * 2 / 3 },
    { state: 'night', dur: CETUS_PERIOD / 3 },
  ]},
  // Vallis : chaud 6 min 40 s puis froid 20 min (wiki Orb_Vallis), période 26 min 40 s. Époque =
  // début d'un cycle chaud (WFCD VallisCycle lStart 2026-02-04T19:46:48Z — vérifié : colle à la
  // seconde près au live warframestat).
  { key: 'vallis',  epoch: 1770234408000, total: 1600000, phases: [
    { state: 'warm', dur: 400000 },
    { state: 'cold', dur: 1200000 },
  ]},
  // Cambion : synchronisé sur Cetus (wiki Cambion_Drift : « exactly the same cycle lengths as the
  // Plains ») — Fass pendant le jour (100 min), Vome pendant la nuit (50 min). Mêmes époque/période.
  { key: 'cambion', epoch: 1783929600000, total: CETUS_PERIOD, phases: [
    { state: 'fass', dur: CETUS_PERIOD * 2 / 3 },
    { state: 'vome', dur: CETUS_PERIOD / 3 },
  ]},
  // Duviri : 5 humeurs × 120 min (wiki Spiral : « each mood lasts 2 hours »), période 10 h, ordre
  // sorrow→fear→joy→anger→envy ancré à 52 s de l'époque unix (formule WFCD DuviriCycle :
  // (floor(now/1000)−52) % 36000 — vérifié : colle au live warframestat à la minute près).
  { key: 'duviri',  epoch: 52000, total: 36000000, phases: [
    { state: 'sorrow', dur: 7200000 },
    { state: 'fear',   dur: 7200000 },
    { state: 'joy',    dur: 7200000 },
    { state: 'anger',  dur: 7200000 },
    { state: 'envy',   dur: 7200000 },
  ]},
];

function computeSingleCycle(key) {
  const def = CYCLE_MATH.find((d) => d.key === key);
  if (!def) return null;
  const now = Date.now();
  const { epoch, total, phases } = def;
  const elapsed = ((now - epoch) % total + total) % total;
  let acc = 0;
  for (const p of phases) {
    if (elapsed < acc + p.dur) {
      // Durées possiblement fractionnaires (période Cetus réelle non entière) → ms arrondies.
      return { key, state: p.state, activation: Math.round(now - (elapsed - acc)), expiry: Math.round(now - (elapsed - acc) + p.dur) };
    }
    acc += p.dur;
  }
  return null;
}

// Circuit-breaker : si warframestat vient de rater, on lui laisse 5 min avant de re-tenter.
let _wfstatRetryAfter = 0;

async function getCycles() {
  const now = Date.now();
  const skipWfstat = now < _wfstatRetryAfter;
  let wfstatFailures = 0;

  await Promise.all(CYCLE_DEFS.map(async (d) => {
    const cached = _cycles[d.key];
    if (cached && cached.expiry && now < cached.expiry) return; // encore valide

    if (!skipWfstat) {
      // Budget COURT (2026-09-01, signalé « souvent down » : /api/alerts attendait jusqu'à 20 s —
      // 2 tentatives SÉQUENTIELLES de 10 s chacune, malgré le commentaire « en parallèle » qui ne
      // décrivait en fait que les 4 clés de cycle entre elles, pas les tentatives d'UNE clé — avant
      // de retomber sur le calcul local). Vérifié : le worldstate BRUT de DE n'expose AUCUN champ de
      // cycle jour/nuit (`Time` seul, aucune trace de cetus/vallis/cambion/duviri) — DE ne publie
      // pas cette donnée, warframestat la calcule forcément avec le MÊME genre de formule
      // période+époque que `computeSingleCycle` ci-dessous (vérifiée contre wiki/WFCD/
      // SpaceNinjaServer). Le live n'apporte donc qu'un rattrapage de dérive d'ancrage (rare reset
      // DE), jamais une "vérité" que le calcul local n'aurait pas — 1 seule tentative, 4 s (pas 2×10s)
      // : bascule quasi instantanée sur le calcul local si warframestat traîne, sans perte de fiabilité.
      try {
        const j = await (await fetchTimeout(`${CYCLE_API}/${d.ep}?language=en`, 4000)).json();
        const expiry = Date.parse(j?.expiry) || null;
        // On ne met en cache que des données complètes : warframestat renvoie parfois un
        // 200 avec un corps incomplet (sans state/expiry). Sinon → traité comme un échec.
        if (!j?.state || !expiry) throw new Error(`cycle ${d.key} payload incomplete`);
        _cycles[d.key] = {
          key: d.key,
          state: j.state,
          activation: Date.parse(j.activation) || null,
          expiry,
        };
        return;
      } catch (e) {
        console.error(`cycle ${d.key} fetch failed`, e);
        wfstatFailures++;
      }
    }

    // warframestat inaccessible (ou court-circuité) → calcul mathématique mis en cache.
    const fb = computeSingleCycle(d.key);
    if (fb) _cycles[d.key] = fb;
  }));

  // Tous les cycles ont raté warframestat → circuit-breaker 5 min pour ne pas bloquer.
  if (wfstatFailures === CYCLE_DEFS.length) _wfstatRetryAfter = now + 5 * 60 * 1000;

  return CYCLE_DEFS.map((d) => _cycles[d.key]).filter(Boolean);
}

// ---------- Circuit Duviri (récompenses hebdomadaires) ----------
// Le Circuit tourne chaque semaine (reset lundi) : mode normal = 3 Warframes, Steel Path
// = 5 armes Incarnon. Ces récompenses NE sont PAS dans le worldstate parsé par warframestat
// (`duviriCycle.choices` est vide) → on lit le worldstate brut de DE via browse.wf, champ
// `EndlessXpSchedule` (catégories `EXC_NORMAL` / `EXC_HARD`). Les noms y sont déjà lisibles ;
// on les rapproche du catalogue `item` pour récupérer l'image (servie par le proxy /img/).
const _circuit = { fetchedAt: 0, data: null };

// Worldstate BRUT de DE, cache 30 min, PARTAGÉ : le Circuit y lit `EndlessXpSchedule`, les
// Fissures `ActiveMissions`/`VoidStorms`, et le repli Baro `VoidTraders` — une seule requête
// pour tous les consommateurs.
//
// SOURCES, dans l'ordre (2026-07-30) : l'ex-source unique `oracle.browse.wf/worldState.json`
// répond 403 Cloudflare et a été RETIRÉE de l'index d'oracle.browse.wf → on tape désormais
// l'ORIGINE DE que browse.wf ne faisait que miroiter. Pièges vérifiés :
//   - `api.warframe.com/cdn/worldState.php` sert du JSON sous `Content-Type: text/html`
//     → parse manuel du texte, jamais `res.json()` ;
//   - `worldState.min.json` (browse.wf) N'A PAS `EndlessXpSchedule` (champs élagués) →
//     dernier repli seulement : Fissures/Baro y survivent, le Circuit non.
const WORLDSTATE_URLS = [
  'https://api.warframe.com/cdn/worldState.php',
  'https://oracle.browse.wf/worldState.json',
  'https://oracle.browse.wf/worldState.min.json',
];
const _ws = { fetchedAt: 0, data: null };
async function fetchWorldState() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!_ws.data || nowSec - _ws.fetchedAt > 1800) {
    let last = null;
    for (const url of WORLDSTATE_URLS) {
      try {
        const res = await fetchTimeout(url, 10000);
        if (!res.ok) throw new Error(`${res.status} ${url}`);
        const ws = JSON.parse(await res.text());
        if (!ws || typeof ws !== 'object') throw new Error(`payload inattendu ${url}`);
        _ws.data = ws;
        _ws.fetchedAt = nowSec;
        return _ws.data;
      } catch (e) { last = e; }
    }
    throw last || new Error('worldState indisponible');
  }
  return _ws.data;
}

// Les noms du worldstate brut arrivent parfois COLLÉS (« DualToxocyst », « DualIchor ») là où
// le catalogue les espace (« Dual Toxocyst ») → repli insensible aux espaces, sinon la
// récompense s'affiche sans image ET sous son nom collé (bug signalé).
// L'esperluette est ÉPELÉE au passage (« Ack & Brunt » → « AckAndBrunt », vérifié worldstate) :
// stripper les seuls espaces donnerait « Ack&Brunt » et raterait la ligne (bug signalé).
function circuitReward(name) {
  const flat = String(name).replace(/\s+/g, '');
  const r = db.prepare('SELECT id,name,slot,category,image_name FROM item WHERE name=? COLLATE NOCASE').get(name)
    || db.prepare(
      "SELECT id,name,slot,category,image_name FROM item"
      + " WHERE REPLACE(name,' ','')=?1 COLLATE NOCASE"
      + " OR REPLACE(REPLACE(name,' ',''),'&','And')=?1 COLLATE NOCASE",
    ).get(flat);
  return r
    ? { id: r.id, name: r.name, slot: r.slot, category: r.category, image: r.image_name }
    : { id: null, name, slot: null, category: null, image: null };
}

async function getCircuit() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!_circuit.data || nowSec - _circuit.fetchedAt > 1800) {
    const ws = await fetchWorldState();
    const sched = Array.isArray(ws?.EndlessXpSchedule) ? ws.EndlessXpSchedule : [];
    const ms = (v) => Number(v?.$date?.$numberLong) || 0;
    const nowMs = Date.now();
    // Fenêtre courante (Activation ≤ now < Expiry), à défaut la première du planning.
    const cur = sched.find((e) => ms(e.Activation) <= nowMs && nowMs < ms(e.Expiry)) || sched[0];
    if (!cur) { _circuit.data = null; _circuit.fetchedAt = nowSec; return null; }
    const byCat = {};
    for (const c of (cur.CategoryChoices || [])) byCat[c.Category] = c.Choices || [];
    _circuit.data = {
      activation: ms(cur.Activation) || null,
      expiry: ms(cur.Expiry) || null,
      normal: (byCat.EXC_NORMAL || []).map(circuitReward),
      hard: (byCat.EXC_HARD || []).map(circuitReward),
    };
    _circuit.fetchedAt = nowSec;
  }
  return _circuit.data;
}

// ---------- Fissures Void ----------
// Le worldState brut (déjà fetché/caché par fetchWorldState) porte `ActiveMissions[]`
// (Fissures normales + Acier via `Hard`) et `VoidStorms[]` (Void Storms Railjack). Le
// parsing pur vit dans src/fissures.mjs ; ici on ne fait qu'ajouter les reliques compatibles
// (non vaultées du/des tier(s) de l'ère) depuis la table `relic`. Cache 60 s : les fissures
// ne changent qu'à la rotation (~1 h+), inutile de re-parser à chaque requête.
const _fissures = { fetchedAt: 0, data: null };
// Reliques non vaultées par tier, mémoïsées (catalogue statique entre enrichs).
let _relicsByTier = null;
function relicsByTier() {
  if (!_relicsByTier) {
    _relicsByTier = {};
    const rows = db.prepare('SELECT name, tier, image_name FROM relic WHERE vaulted=0 ORDER BY name').all();
    for (const r of rows) (_relicsByTier[r.tier] ||= []).push({ name: r.name, image: r.image_name });
  }
  return _relicsByTier;
}
async function getFissures() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!_fissures.data || nowSec - _fissures.fetchedAt > 60) {
    const ws = await fetchWorldState();
    if (!_arby.nodes) {
      try { _arby.nodes = await (await fetchTimeout(ARBY_NODES_URL)).json(); }
      catch { _arby.nodes = {}; }
    }
    // ExportRegions = niveau d'ennemi par nœud (minEnemyLevel/maxEnemyLevel). Steel Path
    // décale de +100 (les fissures SP tournent à ~niveau du nœud +100 en jeu).
    if (!_arby.regions) {
      try { _arby.regions = await (await fetchTimeout(ARBY_REGIONS_URL, 15000)).json(); }
      catch (e) { console.error('ExportRegions fetch failed (fissure levels)', e.message); _arby.regions = {}; }
    }
    const list = parseFissures(ws, _arby.nodes || {});
    const byTier = relicsByTier();
    for (const f of list) {
      const relics = [];
      for (const t of eraRelicTiers(f.era)) relics.push(...(byTier[t] || []));
      f.relics = relics;
      const reg = (_arby.regions || {})[f.node];
      if (reg && reg.minEnemyLevel != null) {
        const off = f.steelPath ? 100 : 0;
        f.minLevel = reg.minEnemyLevel + off;
        f.maxLevel = reg.maxEnemyLevel + off;
      } else { f.minLevel = null; f.maxLevel = null; }
    }
    _fissures.data = { eras: ERA_ORDER, fissures: list };
    _fissures.fetchedAt = nowSec;
  }
  return _fissures.data;
}

// ---------- Prime Resurgence (Varzia, rotation de Primes vaultés) ----------
// Source live : `PrimeVaultTraders[0]` du worldState brut (déjà fetché/caché par
// fetchWorldState, PARTAGÉ Fissures/Circuit/Baro). `Manifest` = l'offre EN COURS (frames/armes/
// cosmétiques/reliques, prix Aya/Regal Aya réels) ; `ScheduleInfo` = le calendrier COMPLET publié
// à l'avance par DE (cf. src/prime-resurgence.mjs pour le détail du format et le pourquoi).
// Les 6 reliques de la rotation ne sont nommées NULLE PART en live (ni worldState ni
// warframestat) → résolues par NOM DE COMBO dans le wikitext de Prime_Resurgence (cache séparé,
// 3h : la page ne bouge qu'au flip mensuel, contrairement au Manifest lui-même).
const PR_WIKI_URL = 'https://wiki.warframe.com/w/Prime_Resurgence?action=raw';
const _prWiki = { fetchedAt: 0, text: '' };
async function fetchResurgenceWiki() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!_prWiki.text || nowSec - _prWiki.fetchedAt > 10800) {
    try {
      const r = await fetchTimeout(PR_WIKI_URL, 15000);
      if (r.ok) { _prWiki.text = await r.text(); _prWiki.fetchedAt = nowSec; }
    } catch (e) { console.error('resurgence wiki fetch failed', e); }
  }
  return _prWiki.text;
}

// Noms de base des Warframes Prime (sans « Prime »), pour segmenter un SKU composé
// (« RevenantBaruuk » → ['Revenant','Baruuk']). Mémoïsé : catalogue statique entre deux enrichs.
let _prFrameNames = null;
function primeFrameNames() {
  if (!_prFrameNames) {
    _prFrameNames = db.prepare("SELECT name FROM item WHERE category='Warframe' AND name LIKE '% Prime'")
      .all().map((r) => r.name.replace(/ Prime$/, ''));
  }
  return _prFrameNames;
}

// Résout une entrée de Manifest « catalogable » (frame/arme/cosmétique) contre `item`/`cosmetic`
// par unique_name (cf. classifyManifestEntry → storeLookupPath, même chemin sans le segment
// StoreItems). null si rien ne matche (ship decos/bobbleheads : jamais catalogués nulle part) →
// l'appelant retombe sur humanizeName (nom lisible, sans art).
// « warframe_skin » → « Warframe skin » (repli d'affichage, aucune table de libellés dupliquée
// côté serveur — la vraie taxonomie/COSMETIC_KINDS vit côté front, cf. public/js/cosmetics-data.mjs).
function humanizeCosmeticKind(kind) {
  const s = String(kind || '').replace(/_/g, ' ');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

function resolvePrimeCatalogEntry(path) {
  const it = db.prepare('SELECT id, name, image_name, category, type FROM item WHERE unique_name=?').get(path);
  if (it) {
    // Même formule que `.card-sub` de l'Arsenal (app.js cardFor) : catégorie + type brut, pour
    // que ces cartes se lisent comme n'importe quelle autre carte d'objet du site.
    const sub = it.type ? `${it.category} · ${it.type}` : it.category;
    return { refKind: it.category === 'Warframe' ? 'frame' : 'weapon', id: it.id, name: it.name, image: it.image_name, sub };
  }
  const cs = db.prepare('SELECT id, name, image_name, kind FROM cosmetic WHERE unique_name=?').get(path);
  if (cs) return { refKind: 'cosmetic', id: cs.id, name: cs.name, image: cs.image_name, sub: humanizeCosmeticKind(cs.kind) };
  return null;
}

// Un bundle « Armor Set » du Manifest (cf. armorSetPrefix) n'est PAS un objet à part : ce sont
// des pièces (`cosmetic`, kind='armor') déjà catalogables une par une — leur nom au catalogue
// COMMENCE TOUJOURS par le même préfixe que le SKU du bundle (« Vetala Prime Chest Plate » pour
// le bundle « Vetala Prime Armor Set »). Bug réel corrigé (2026-09-01, signalé « le set est coché
// possédé dans Cosmetics mais pas dans Resurgence ») : traiter ce bundle comme un « other » à
// cocher À PART créait 2 vérités sur la même possession — résolu vers les VRAIES pièces, `owned`
// annoté depuis `user_cosmetic` (routes/public.mjs), plus jamais de coche synthétique dupliquée.
// null si le préfixe ne matche aucune pièce catalogue (rotation future non encore vérifiée) →
// l'appelant retombe honnêtement sur le « other » générique (coche dédiée user_resurgence_item).
function resolveArmorSetPieces(itemType) {
  const prefix = armorSetPrefix(itemType);
  if (!prefix) return null;
  const pieces = db.prepare("SELECT id FROM cosmetic WHERE kind='armor' AND name LIKE ?").all(`${prefix} %`);
  return pieces.length ? { prefix, pieceIds: pieces.map((p) => p.id) } : null;
}

// Même mécanique, pour le bundle « Sentinel Accessories » (cf. sentAccessoriesPrefix) — pièces
// `cosmetic` kind='sentinel_armor' (ex. « Ictus Prime Mask/Tail/Wings »).
function resolveSentAccessoriesPieces(itemType) {
  const prefix = sentAccessoriesPrefix(itemType);
  if (!prefix) return null;
  const pieces = db.prepare("SELECT id FROM cosmetic WHERE kind='sentinel_armor' AND name LIKE ?").all(`${prefix} %`);
  return pieces.length ? { prefix, pieceIds: pieces.map((p) => p.id) } : null;
}

// Une entrée de Manifest → forme d'affichage. `PrimePrice` = Regal Aya (packs/frames/armes/
// cosmétiques, premium) ; `RegularPrice` = Aya normale (reliques seules, cf. classifyManifestEntry).
// `sub` (catégorie/type d'arme, ou kind de cosmétique) alimente le sous-titre de carte, format
// Arsenal Items — absent pour un pack ou un « other » (ship deco/bobblehead non catalogué).
function primeManifestEntry(m) {
  const price = m.PrimePrice != null ? { kind: 'regal', amount: m.PrimePrice } : { kind: 'aya', amount: m.RegularPrice ?? null };
  const cls = classifyManifestEntry(m.ItemType);
  if (cls.kind === 'relic') return { kind: 'relic', tier: cls.tier, vault: cls.vault, price };
  if (cls.kind === 'pack') {
    const pack = parseFeaturedItem(m.ItemType, primeFrameNames());
    return { kind: 'pack', packKey: pack ? pack.packKey : null, frames: pack ? pack.frames : [], name: humanizeName(m.ItemType), price };
  }
  const found = resolvePrimeCatalogEntry(cls.storeLookupPath);
  if (found) return { kind: found.refKind, id: found.id, name: found.name, image: found.image, sub: found.sub, price };
  const name = humanizeName(m.ItemType);
  // Bundle (armure OU accessoires de sentinelle) : résolu vers ses VRAIES pièces catalogue
  // (user_cosmetic reste la seule source de vérité, cf. resolve*Pieces) plutôt qu'une coche
  // synthétique séparée. `image` = l'illustration de la 1ʳᵉ pièce (déjà réelle/servie ailleurs sur
  // le site, cf. Cosmetics) : le bundle lui-même n'a AUCUNE image propre côté wiki, contrairement
  // à ce que `guessOtherImage` supposait (2026-09-06, signalé « card sans image » — la carte
  // « Ictus Prime Sent Accessories » pointait vers un nom de fichier inventé, jamais réel).
  const firstPieceImage = (ids) => {
    if (!ids || !ids.length) return null;
    const row = db.prepare('SELECT image_name FROM cosmetic WHERE id=?').get(ids[0]);
    return row ? row.image_name : null;
  };
  const armorSet = resolveArmorSetPieces(m.ItemType);
  if (armorSet) return { kind: 'cosmetic_set', name, prefix: armorSet.prefix, image: firstPieceImage(armorSet.pieceIds), pieceIds: armorSet.pieceIds, sub: `Armor set · ${armorSet.pieceIds.length} pieces`, price };
  const sentAccessories = resolveSentAccessoriesPieces(m.ItemType);
  if (sentAccessories) return { kind: 'cosmetic_set', name, prefix: sentAccessories.prefix, image: firstPieceImage(sentAccessories.pieceIds), pieceIds: sentAccessories.pieceIds, sub: `Sentinel accessory set · ${sentAccessories.pieceIds.length} pieces`, price };
  // « other » : jamais catalogué (ship deco/bundle non résolu) — image devinée par motif
  // mécanique connu (Noggle/bundle, cf. guessOtherImage) ou null (repli initiales, honnête) ;
  // `key` = coche Owned dédiée (routes/fissures.mjs, table user_resurgence_item — pas d'id
  // catalogue à référencer).
  return { kind: 'other', name, image: guessOtherImage(m.ItemType), key: otherItemKey(m.ItemType), price };
}

const _resurgence = { fetchedAt: 0, data: null };
async function getResurgence() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (_resurgence.data && nowSec - _resurgence.fetchedAt < 900) return _resurgence.data; // 15 min
  const ws = await fetchWorldState();
  const traders = Array.isArray(ws.PrimeVaultTraders) ? ws.PrimeVaultTraders : [];
  const now = Date.now();
  const ms = (v) => Number(v?.$date?.$numberLong) || 0;
  const vt = traders.find((t) => ms(t.Activation) <= now && now < ms(t.Expiry)) || traders[0];
  if (!vt) { _resurgence.data = null; _resurgence.fetchedAt = nowSec; return null; }

  const frameNames = primeFrameNames();
  const schedule = resolveSchedule(vt, now, frameNames);
  const entries = (vt.Manifest || []).map(primeManifestEntry);
  const currentFrames = entries.filter((e) => e.kind === 'frame').map((e) => ({ id: e.id, name: e.name, image: e.image }));
  const currentFrameBaseNames = currentFrames.map((f) => f.name.replace(/ Prime$/, ''));

  // Reliques de la rotation : résolues par nom de combo dans le wiki, valorisées comme le reste
  // du catalogue (même relicValue/getMarketPrices que l'onglet Relics — zéro requête en plus).
  let relics = [];
  if (currentFrameBaseNames.length) {
    const wiki = await fetchResurgenceWiki();
    const codes = wiki ? extractVaultRelicCodes(wiki, currentFrameBaseNames) : null;
    if (codes) {
      const mkt = getMarketPrices();
      const platOf = (name) => { const p = mkt.prices[name]; return p && typeof p.plat === 'number' ? p.plat : null; };
      const stmt = db.prepare('SELECT name, tier, vaulted, image_name, rewards FROM relic WHERE name=?');
      relics = codes.map((code) => stmt.get(`${code} Relic`)).filter(Boolean)
        .map((r) => ({ name: r.name, tier: r.tier, vaulted: !!r.vaulted, image: r.image_name, value: relicValue(safeJsonArr(r.rewards), platOf) }));
    }
  }

  // La rotation SUIVANTE n'a pas encore de Manifest (offre pas ouverte) : ses frames ne sont
  // connues QUE par nom (décodées du SKU, cf. resolveSchedule/parseFeaturedItem) — on les
  // rejoint quand même contre `item` pour leur portrait (même look que la rotation en cours).
  let next = schedule.next;
  if (next && next.pack) {
    const frameStmt = db.prepare('SELECT id, name, image_name FROM item WHERE name=?');
    const frames = next.pack.frames
      .map((n) => frameStmt.get(`${n} Prime`))
      .filter(Boolean)
      .map((r) => ({ id: r.id, name: r.name, image: r.image_name }));
    next = { ...next, pack: { ...next.pack, frameItems: frames } };
  }

  _resurgence.data = {
    current: {
      start: schedule.current.start, end: schedule.current.end,
      frames: currentFrames,
      packs: entries.filter((e) => e.kind === 'pack'),
      items: entries.filter((e) => !['pack', 'relic', 'frame'].includes(e.kind)),
      relics,
    },
    next,
  };
  _resurgence.fetchedAt = nowSec;
  return _resurgence.data;
}

// ---------- Void Trader (Baro Ki'Teer) ----------
// Baro arrive toutes les 2 semaines pour 48 h dans un relais aléatoire. On lit l'API
// warframestat (`/pc/voidTrader`) : activation/expiry + character/location, et lorsqu'il
// est présent son inventaire (`inventory[]`). On ne renvoie au front que les MODS PRIMES
// (« Primed … » : seuls les mods, pas les skins/armes/reliques), ce que l'utilisateur suit.
const VOIDTRADER_URL = 'https://api.warframestat.us/pc/voidTrader?language=en';
const _baro = { fetchedAt: 0, data: null };

// Images du mod : on rapproche l'uniqueName warframestat (préfixé `/Lotus/StoreItems/…`)
// de la table `mod` (`/Lotus/…`) ; repli par nom (NOCASE). Renvoie `art` (illustration
// carrée pour la tuile du registre) et `card` (carte de mod COMPLÈTE `<base>Mod.png`,
// servie par le repli wiki du proxy — comme l'onglet Acquisition) pour l'affichage en grand.
function voidTraderModImage(uniqueName, name) {
  const un = String(uniqueName || '').replace('/StoreItems/', '/');
  let row = un && db.prepare('SELECT id,name,image_name,wiki_url FROM mod WHERE unique_name=?').get(un);
  if (!row) row = name && db.prepare('SELECT id,name,image_name,wiki_url FROM mod WHERE name=? COLLATE NOCASE').get(name);
  if (!row) return { id: null, art: null, card: null };
  const seg = row.wiki_url && row.wiki_url.split('/w/')[1];
  const cardBase = MOD_CARD_NAME_OVERRIDES[row.name] || (seg
    ? decodeURIComponent(seg).replace(/[^A-Za-z0-9'&-]/g, '')
    : (row.name || '').replace(/\b(Of|The|And)\b/g, (w) => w.toLowerCase()).replace(/[^A-Za-z0-9'&-]/g, ''));
  return { id: row.id, art: row.image_name || null, card: cardBase ? cardBase + 'Mod.png' : null };
}

// Repli quand warframestat est indisponible/incomplet : le worldstate BRUT de DE (déjà
// fetché/caché pour le Circuit, cf. fetchWorldState) porte `VoidTraders[]` =
// { Activation, Expiry, Character, Node, Manifest? }. Node (« MercuryHUB ») → nom lisible via la
// table solNodes déjà chargée pour l'arbitration (`_arby.nodes`, « Larunda Relay (Mercury) » —
// chargée à la volée si l'arbitration n'est pas encore passée). Manifest présent SEULEMENT quand
// Baro est là : `ItemType` = unique_name préfixé `/StoreItems/` → résolution du NOM par la table
// `mod` (même filtre Primed que le chemin warframestat), `PrimePrice` = ducats, `RegularPrice` =
// crédits. Plusieurs entrées peuvent coexister (TennoCon & co, même Character) : on prend
// l'ACTIVE d'abord, sinon la prochaine à venir.
async function voidTraderFromWorldState(now) {
  const ws = await fetchWorldState();
  if (!_arby.nodes) {
    try { _arby.nodes = await (await fetchTimeout(ARBY_NODES_URL)).json(); }
    catch { _arby.nodes = {}; }
  }
  const ms = (v) => Number(v?.$date?.$numberLong) || 0;
  const vts = (Array.isArray(ws?.VoidTraders) ? ws.VoidTraders : [])
    .map((t) => ({ activation: ms(t.Activation), expiry: ms(t.Expiry), node: t.Node, manifest: t.Manifest }))
    .filter((t) => t.activation && t.expiry)
    .sort((a, b) => a.activation - b.activation);
  const vt = vts.find((t) => t.activation <= now && now < t.expiry)
    || vts.find((t) => now < t.activation) || vts[0];
  if (!vt) return null;
  const active = vt.activation <= now && now < vt.expiry;
  const nameStmt = db.prepare('SELECT name FROM mod WHERE unique_name=?');
  const primeMods = active
    ? (vt.manifest || [])
        .flatMap((m) => {
          const un = String(m.ItemType || '').replace('/StoreItems/', '/');
          if (!/\/Upgrades\/Mods\//.test(un)) return [];
          const row = nameStmt.get(un);
          if (!row || !/^Primed\b/.test(row.name)) return [];
          const img = voidTraderModImage(m.ItemType, row.name);
          return [{
            modId: img.id,
            name: row.name,
            ducats: m.PrimePrice || null,
            credits: m.RegularPrice || null,
            image: img.art,
            card: img.card,
          }];
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  const loc = (_arby.nodes && _arby.nodes[vt.node] && _arby.nodes[vt.node].value) || vt.node || null;
  return {
    character: "Baro Ki'Teer",
    location: loc,
    active, activation: vt.activation, expiry: vt.expiry, primeMods,
  };
}

async function getVoidTrader() {
  const now = Date.now();
  const c = _baro.data;
  // Cache 10 min, MAIS busté dès qu'on franchit la frontière d'arrivée/départ (l'inventaire
  // apparaît/disparaît à ce moment-là → il faut re-fetcher pour le refléter sans attendre).
  const fresh = c && (now - _baro.fetchedAt < 600000)
    && !(c.active && c.expiry && now >= c.expiry)
    && !(!c.active && c.activation && now >= c.activation);
  if (!fresh) {
    let data = null;
    try {
      const j = await (await fetchTimeout(VOIDTRADER_URL, 10000)).json();
      const activation = Date.parse(j?.activation) || null;
      const expiry = Date.parse(j?.expiry) || null;
      // Payload incomplet (warframestat renvoie parfois un 200 sans dates, cf. cycles) → traité
      // comme un échec pour laisser sa chance au repli worldstate.
      if (!activation || !expiry) throw new Error('voidTrader payload incomplete');
      const active = now >= activation && now < expiry;
      const primeMods = active
        ? (j.inventory || [])
            .filter((it) => /\/Upgrades\/Mods\//.test(it.uniqueName || '') && /^Primed\b/.test(it.item || ''))
            .map((it) => {
              const img = voidTraderModImage(it.uniqueName, it.item);
              return {
                modId: img.id,
                name: it.item,
                ducats: it.ducats || null,
                credits: it.credits || null,
                image: img.art, // illustration carrée → tuile du registre
                card: img.card, // carte complète → affichage en grand
              };
            })
            .sort((a, b) => a.name.localeCompare(b.name))
        : [];
      data = {
        character: j?.character || "Baro Ki'Teer",
        location: j?.location || null,
        active, activation, expiry, primeMods,
      };
    } catch (e) {
      // warframestat KO → worldstate DE brut (avant : la carte Baro disparaissait, seul point
      // des Alerts SANS repli). Échec du repli aussi → on ressert le dernier _baro.data connu.
      console.error('voidTrader warframestat failed', e);
      try { data = await voidTraderFromWorldState(now); }
      catch (e2) { console.error('voidTrader worldstate fallback failed', e2); }
    }
    if (data) { _baro.data = data; _baro.fetchedAt = now; }
  }
  return _baro.data;
}

// ---------- Bounties (Zariman / Sanctum Anatomica / Höllvania) ----------
// Ces 3 zones (Chrysalith, Sanctum Anatomica, Höllvania Central Mall) ont des bounties
// qui tournent toutes les 2 h 30, MAIS leur contenu n'est PAS publié dans le worldstate
// (au contraire de Cetus/Deimos/Fortuna : ces zones n'ont pas de champ `Jobs`). DE le
// génère côté client à partir d'une graine ; l'oracle de Semlar (browse.wf) reproduit
// cette génération et l'expose : `oracle.browse.wf/bounty-cycle` renvoie, par syndicat,
// la liste ORDONNÉE PAR PALIER de { node, challenge[, ally] }. On résout ensuite :
//   node (SolNodeXXX) → ExportRegions : nom du nœud + type de mission (clés de langue)
//   challenge         → ExportChallenges : description de l'objectif (clé de langue)
//   clés de langue    → dict.en.json (dictionnaire officiel DE)
// Le NIVEAU par palier n'est PAS dans les données (browse.wf le code en dur dans son
// HTML) : il est fixe par zone/position → BOUNTY_ZONES.levels.
const BOUNTY_CYCLE_URL = 'https://oracle.browse.wf/bounty-cycle';
const PE_BASE = 'https://browse.wf/warframe-public-export-plus/';
const BOUNTY_DICT_URL = PE_BASE + 'dict.en.json';
const BOUNTY_CHALLENGES_URL = PE_BASE + 'ExportChallenges.json';
const BOUNTY_FACTIONS_URL = PE_BASE + 'ExportFactions.json';
// Catalogue des bounties PoE/Vallis/Cambion (jobType→titre+description), utilisé pour Cetus
// SEULEMENT (cf. `cetusBountyZone` plus bas) — même fichier que Vallis/Cambion, filtré au
// namespace Eidolon à l'usage.
const BOUNTY_JOBS_URL = PE_BASE + 'ExportBounties.json';
// Paliers (niveau d'ennemis) fixes par zone — non fournis par l'oracle (cf. ci-dessus).
const BOUNTY_ZONES = [
  { key: 'ZarimanSyndicate', syndicate: 'The Holdfasts', place: 'Chrysalith · Zariman Ten Zero',
    levels: [[50, 55], [60, 65], [70, 75], [90, 95], [110, 115]] },
  { key: 'EntratiLabSyndicate', syndicate: 'Cavia', place: "Sanctum Anatomica · Albrecht's Laboratories",
    levels: [[55, 60], [65, 70], [75, 80], [95, 100], [115, 120]] },
  { key: 'HexSyndicate', syndicate: 'The Hex', place: 'Central Mall · Höllvania',
    levels: [[65, 70], [75, 80], [85, 90], [95, 100], [105, 110], [115, 120], [125, 130]] },
];
// Nœuds Höllvania dont le NOM contient déjà le type de mission (« Exterminate: Scaldra »…)
// → on n'ajoute pas le suffixe « (Type) », comme le fait browse.wf.
const BOUNTY_NO_MT = new Set(['SolNode850', 'SolNode853', 'SolNode854', 'SolNode856']);

// Catalogue STATIQUE de types de mission/objectifs possibles PAR HUB (2026-09-14, demandé
// « configurer une alerte en avance, il me faudrait donc les objectifs possiblement attribuables
// au type mission ») : les datalists de suggestion du formulaire Bounty Alerts (front,
// bounty-alerts.mjs / worldstate.mjs) étaient scopées à la SEULE rotation LIVE (~5-7 paliers par
// hub, `zones` ci-dessous) — trop étroit pour préparer une règle visant un type/objectif qui n'est
// pas en rotation MAINTENANT. Dérivé des MÊMES exports déjà fetchés pour résoudre le cycle live
// (`_pe.regions`/`_pe.challenges`, cache 24h) mais INDÉPENDANT de l'oracle de rotation : le
// tileset/systemName d'un nœud ne change JAMAIS pour un hub donné, donc « tous les nœuds du
// tileset propre au hub » = TOUS les types de mission qu'il peut jamais tirer (vérifié sur l'export
// réel : 5 nœuds Zariman / 7 EntratiLab / 9 Höllvania — un pool STRICTEMENT PLUS GRAND que le
// nombre de paliers simultanés d'un cycle, confirmant qu'une rotation ne pioche qu'un
// SOUS-ENSEMBLE du pool total, exactement ce qu'on veut capturer). Idem pour les objectifs : tous
// les challenges du NAMESPACE propre au hub (`/Zariman/`, `/EntratiLab/`, `/Vania/` — Kuva Lich
// `/Vania/Lich/…` exclu, feature différente non modélisée par ces hubs). **Aucune corrélation
// type↔objectif n'est vérifiable dans les données** (les clés de challenge n'encodent pas de façon
// fiable le type de mission qui les accueille — ex. « ZarimanAssassinateKillAngels… » vit en
// réalité dans le mode « Void Armageddon », pas un type « Assassination », confirmé en croisant
// avec les vrais missionType des nœuds) → jamais inventée, les 2 listes restent scopées au HUB
// SEUL des 2 côtés (front ET ici).
const BOUNTY_HUB_NODE_FILTER = {
  ZarimanSyndicate: (n) => n.tileset === 'ZarimanTileset' && n.nodeType === 0,
  EntratiLabSyndicate: (n) => n.tileset === 'EntratiTileset' && n.nodeType === 0,
  // Höllvania n'a pas de `tileset` propre dans l'export (tilesets partagés) → scopée par son
  // `systemName` (le nom de la carte, tout aussi stable) + `nodeType` (exclut `1999Hub`, le relai
  // social, nodeType=3, pas une mission).
  HexSyndicate: (n) => n.systemName === '/Lotus/Language/1999/1999MapName' && n.nodeType === 0,
};
const BOUNTY_HUB_CHALLENGE_PREFIX = {
  ZarimanSyndicate: '/Lotus/Types/Challenges/Zariman/',
  EntratiLabSyndicate: '/Lotus/Types/Challenges/EntratiLab/',
  HexSyndicate: '/Lotus/Types/Challenges/Vania/',
};

// Table type↔objectif CURÉE COMMUNAUTAIRE du wiki (2026-09-14, cf. src/bounty-wiki.mjs pour le
// contexte complet) — SOURCE PRIMAIRE de `objectivesByType` (comprehensive, disponible dès le
// boot, contrairement au journal observé ci-dessous qui met des heures/jours à se remplir). Titres
// de section confirmés en inspectant le wikitext réel de `Bounty?action=raw`.
const BOUNTY_HUB_WIKI_HEADING = {
  ZarimanSyndicate: /^==Chrysalith Bounties/m,
  EntratiLabSyndicate: /^==Sanctum Anatomica Bounties/m,
  HexSyndicate: /^==Höllvania Central Mall Bounties/m,
};
const BOUNTY_WIKI_URL = 'https://wiki.warframe.com/w/Bounty?action=raw';
const _bountyWiki = { fetchedAt: 0, text: null }; // wikitext brut (24h TTL, comme _pe)
async function ensureBountyWiki() {
  const now = Date.now();
  if (_bountyWiki.text && now - _bountyWiki.fetchedAt < 86400000) return;
  try {
    const r = await fetchTimeout(BOUNTY_WIKI_URL, 10000);
    _bountyWiki.text = await r.text();
    _bountyWiki.fetchedAt = now;
  } catch {
    // Le wiki n'est qu'un COMPLÉMENT (le journal observé reste le repli) — une panne/latence ne
    // doit jamais casser /api/bounties : on garde le texte précédent (même périmé) s'il existe,
    // sinon `bountyCatalog` retombe simplement sur le seul journal observé (comme avant ce chantier).
  }
}

// Journal OBSERVÉ type↔objectif, PERSISTÉ (2026-09-14, re-précisé « zariman extermination je ne
// veux pas avoir accès aux secondaires exclusifs au void cascade ou flood ») : le catalogue
// `objectives` ci-dessus (namespace de challenge entier) est scopé au HUB mais PAS au type — aucune
// source ne documente de façon fiable quel objectif appartient à quel type (les clés de challenge
// ne l'encodent pas systématiquement, cf. commentaire au-dessus). Pour honorer un scoping PAR TYPE
// sans jamais inventer une paire, on journalise ce que le jeu a RÉELLEMENT montré ensemble : à
// chaque cycle live résolu (`getBounties`), chaque (hub, type, objectif) observé est ajouté à
// `meta.bounty_seen_combos` (JSON, jamais écrasé — union croissante) — clairsemé au démarrage (un
// seul cycle vu), mais grandit honnêtement à chaque rotation que le serveur traverse, sans jamais
// mélanger le journal d'un type avec celui d'un autre. Dédupliqué par forme SANS chiffres
// (`BOUNTY_OBJ_NORM`, même normalisation que le matching client `bounty-alerts.mjs`) pour ne pas
// accumuler une entrée par palier de difficulté du même objectif.
const BOUNTY_SEEN_META_KEY = 'bounty_seen_combos';
const BOUNTY_OBJ_NORM = (s) => String(s || '').toLowerCase().replace(/\d+/g, ' ').replace(/\s+/g, ' ').trim();
let _bountySeen = null; // {[hub]: {[missionType]: {[objNorm]: objText}}}, chargé paresseusement
function loadBountySeen() {
  if (_bountySeen) return _bountySeen;
  try { _bountySeen = JSON.parse(getMeta(BOUNTY_SEEN_META_KEY) || '{}') || {}; }
  catch { _bountySeen = {}; }
  return _bountySeen;
}
function recordBountySightings(zones) {
  const seen = loadBountySeen();
  let changed = false;
  for (const z of zones || []) {
    for (const t of z.tiers || []) {
      const mt = t.missionType || t.node; // même repli que le front `tierMissionTypeText`
      if (!mt || !t.objective) continue;
      const hubMap = seen[z.key] || (seen[z.key] = {});
      const typeMap = hubMap[mt] || (hubMap[mt] = {});
      const key = BOUNTY_OBJ_NORM(t.objective);
      if (key && !typeMap[key]) { typeMap[key] = t.objective; changed = true; }
    }
  }
  if (changed) setMeta(BOUNTY_SEEN_META_KEY, JSON.stringify(seen));
}

function bountyCatalog(L) {
  const catalog = {};
  const seen = loadBountySeen();
  for (const z of BOUNTY_ZONES) {
    const nodeOk = BOUNTY_HUB_NODE_FILTER[z.key];
    const mtSet = new Set();
    for (const n of Object.values(_pe.regions || {})) {
      if (!nodeOk(n)) continue;
      const mt = titleCase(L(n.missionName));
      if (mt) mtSet.add(mt);
    }
    const prefix = BOUNTY_HUB_CHALLENGE_PREFIX[z.key];
    const seenDesc = new Set();
    const objSet = new Set();
    for (const [key, ch] of Object.entries(_pe.challenges || {})) {
      if (!key.startsWith(prefix) || key.includes('/Lich/')) continue;
      const descKey = ch.description;
      if (!descKey || seenDesc.has(descKey)) continue;
      seenDesc.add(descKey);
      // Même repli que le texte du cycle live (`getBounties`, garde la dernière ligne — le
      // préfixe générique « |OPEN_COLOR|…Bounty|CLOSE_COLOR| » sur la 1ʳᵉ ligne pour Höllvania)
      // mais le nombre requis (|COUNT|) VARIE selon la difficulté réellement tirée en rotation
      // (Easy=3, Hard=8…), sans valeur fixe hors contexte de rotation → retiré plutôt que deviné.
      const text = String(L(descKey) || '').split('\r\n').pop()
        .replace(/\|COUNT\|\s*/g, '').replace(/\s+/g, ' ').trim();
      if (text) objSet.add(text);
    }
    // objectivesByType = UNION du wiki (table curée communautaire, comprehensive, cf.
    // src/bounty-wiki.mjs) et du journal OBSERVÉ (seen[z.key], sert de filet pour tout ce que le
    // wiki n'a pas encore documenté — auto-flagué incomplet sur Höllvania — sans jamais inventer
    // une paire ni remplacer l'un par l'autre). objectivesAll = le catalogue hub-scopé ci-dessus
    // (namespace entier, sert de repli « aucun type choisi » côté front).
    // Dédup PAR FORME NORMALISÉE (`BOUNTY_OBJ_NORM`, la même utilisée pour le matching côté
    // client) plutôt qu'une égalité de chaîne stricte : le wiki et le journal observé décrivent
    // parfois le même objectif avec une casse différente (« Awaken a Dormant… » wiki vs « Awaken a
    // dormant… » live DE) — un Set sur le texte brut les aurait gardés comme 2 entrées quasi
    // identiques dans la suggestion. Le wiki est ajouté EN PREMIER (texte canonique, gagne en cas
    // de doublon) ; le journal ne comble que les formes GENUINEMENT absentes du wiki.
    const heading = BOUNTY_HUB_WIKI_HEADING[z.key];
    const wikiByType = heading ? parseHubMissionObjectives(_bountyWiki.text, heading, [...mtSet]) : {};
    const objectivesByType = {};
    for (const [mt, objs] of Object.entries(wikiByType)) {
      const norms = new Map();
      for (const o of objs) norms.set(BOUNTY_OBJ_NORM(o), o);
      objectivesByType[mt] = norms;
    }
    for (const [mt, typeMap] of Object.entries(seen[z.key] || {})) {
      const norms = objectivesByType[mt] || (objectivesByType[mt] = new Map());
      for (const [normKey, obj] of Object.entries(typeMap)) {
        if (!norms.has(normKey)) norms.set(normKey, obj);
      }
    }
    for (const mt of Object.keys(objectivesByType)) objectivesByType[mt] = [...objectivesByType[mt].values()].sort();
    catalog[z.key] = { missionTypes: [...mtSet].sort(), objectivesAll: [...objSet].sort(), objectivesByType };
  }
  // Deimos (2026-09-14, remplace Cetus le 2026-09-15) : catalogue STATIQUE = TOUS les titres de
  // bounty Cambion Drift connus (namespace `DEIMOS_JOB_PREFIX` d'ExportBounties.json), pas
  // seulement les paliers en rotation maintenant — même principe « advance setup » que les 3 hubs
  // ci-dessus. Jamais d'objectif pour ce hub (cf. `deimosBountyZone`), les 2 champs restent vides
  // plutôt qu'absents (forme cohérente pour le front, qui lit `cat.objectivesAll||[]`/
  // `cat.objectivesByType||{}` sans condition spéciale).
  {
    const mtSet = new Set();
    for (const [key, def] of Object.entries(_pe.jobs || {})) {
      if (!key.startsWith(DEIMOS_JOB_PREFIX)) continue;
      const raw = L(def.name);
      if (raw) mtSet.add(titleCase(raw));
    }
    catalog.EntratiSyndicate = { missionTypes: [...mtSet].sort(), objectivesAll: [], objectivesByType: {} };
  }
  return catalog;
}
// Récompenses Zariman par rotation (clés de langue) — codées en dur côté browse.wf aussi.
const BOUNTY_ROT_REWARDS = {
  A: ['/Lotus/Language/Suits/SentientSystemsComponentName', '/Lotus/Language/Weapons/ArchonWhipName'],
  B: ['/Lotus/Language/Suits/SentientChassisComponentName', '/Lotus/Language/Weapons/ArchonDualDaggersName'],
  C: ['/Lotus/Language/Suits/SentientHelmetComponentName', '/Lotus/Language/Weapons/ArchonTridentName'],
};
const BOUNTY_VAULT_REWARDS = {
  A: ['/Lotus/Language/Weapons/InfSniperRifleBarrel'],
  B: ['/Lotus/Language/Weapons/InfSniperRifleReceiver'],
  C: ['/Lotus/Language/Weapons/InfSniperRifleStock'],
};
// Membre du Hex (Protoframe) assigné à un bounty Höllvania (rejoint la mission).
const BOUNTY_ALLIES = {
  '/Lotus/Types/Gameplay/1999Wf/ProtoframeAllies/AmirAllyAgent': 'Amir',
  '/Lotus/Types/Gameplay/1999Wf/ProtoframeAllies/AoiAllyAgent': 'Aoi',
  '/Lotus/Types/Gameplay/1999Wf/ProtoframeAllies/ArthurAllyAgent': 'Arthur',
  '/Lotus/Types/Gameplay/1999Wf/ProtoframeAllies/EleanorAllyAgent': 'Eleanor',
  '/Lotus/Types/Gameplay/1999Wf/ProtoframeAllies/LettieAllyAgent': 'Lettie',
  '/Lotus/Types/Gameplay/1999Wf/ProtoframeAllies/QuincyAllyAgent': 'Quincy',
};
const _bounty = { expiry: 0, data: null };          // payload résolu, valide jusqu'à expiry
const _pe = { fetchedAt: 0, regions: null, challenges: null, factions: null, jobs: null }; // exports (TTL 24 h)

const titleCase = (s) => String(s || '').replace(/\w\S*/g, (t) => t[0].toUpperCase() + t.slice(1).toLowerCase());

// Exports « publics étendus » (browse.wf) : noms de nœuds/missions + objectifs + factions + bounty
// jobs (Cetus). Quasi statiques → cache mémoire 24 h. (ExportRegions est aussi utilisé par
// l'arbitration, mais via son propre cache `_arby` ; la légère duplication est négligeable.)
async function ensureBountyExports() {
  const now = Date.now();
  if (_pe.regions && now - _pe.fetchedAt < 86400000) return;
  const [reg, chal, fac, jobs] = await Promise.all([
    fetchTimeout(ARBY_REGIONS_URL, 10000).then((r) => r.json()),
    fetchTimeout(BOUNTY_CHALLENGES_URL, 10000).then((r) => r.json()),
    fetchTimeout(BOUNTY_FACTIONS_URL, 10000).then((r) => r.json()),
    fetchTimeout(BOUNTY_JOBS_URL, 10000).then((r) => r.json()),
  ]);
  _pe.regions = reg; _pe.challenges = chal; _pe.factions = fac; _pe.jobs = jobs; _pe.fetchedAt = now;
}

// ---------- Deimos (Necralisk · Cambion Drift) : source DIFFÉRENTE, worldstate officiel direct
// (2026-09-14, demandé « ajouter aussi les différents types de bounties de cetus » ; 2026-09-15,
// demandé « remplace Cetus par Deimos » — Cetus RETIRÉ, ce 4ᵉ hub devient Deimos) ----------
// Contrairement à Zariman/Cavia/Höllvania (bounty-cycle jamais publié dans le worldstate DE,
// nécessite l'oracle browse.wf, cf. commentaire sur BOUNTY_CYCLE_URL plus haut), Deimos (Daughter,
// Necralisk) EST publié directement : `SyndicateMissions[Tag='EntratiSyndicate'].Jobs[]` (vérifié
// sur le worldstate réel — DISTINCT de `EntratiLabSyndicate`/Cavia, qui reste sur l'oracle : ce
// sont 2 syndicats de bounty séparés, l'un en surface du Cambion Drift, l'autre dans Sanctum
// Anatomica), une entrée PAR PALIER avec son VRAI niveau min/max (`minEnemyLevel`/`maxEnemyLevel`,
// jamais une fourchette statique devinée comme `BOUNTY_ZONES.levels`) et son `jobType` (unique_name
// résolu via `ExportBounties.json`+dict — même mécanisme que les challenges des 3 autres hubs, sur
// le MÊME fichier, namespace `InfestedMicroplanet` plutôt qu'`Eidolon`). **Deimos n'a PAS
// d'objectif secondaire** (même mécanique que Cetus avant lui — pas de système de « challenge »
// optionnel superposé, la section « Necralisk Bounties » de la page wiki `Bounty` est d'ailleurs
// une simple transclusion de la page `Cambion Drift`, sans table « Objectives and Mission Types »
// propre, vérifié) → `objective` reste TOUJOURS `null` pour ce hub (le formulaire n'y proposera
// jamais de suggestion, honnête plutôt qu'un champ mort qui ferait croire à une fonctionnalité
// absente). `missionType` porte le TITRE RÉEL de la bounty — le nom effectivement affiché au
// joueur sur le tableau de Daughter. Échec silencieux (`null`) si le worldstate est injoignable ou
// si `EntratiSyndicate`/ses `Jobs` sont absents — Deimos s'efface simplement de la liste des hubs
// plutôt que de casser les 3 autres.
async function deimosBountyZone(L) {
  let ws;
  try { ws = await fetchWorldState(); } catch { return null; }
  const sm = (ws.SyndicateMissions || []).find((s) => s.Tag === 'EntratiSyndicate');
  if (!sm || !Array.isArray(sm.Jobs) || !sm.Jobs.length) return null;
  const tiers = sm.Jobs.map((j, i) => {
    const def = (_pe.jobs || {})[j.jobType] || {};
    const raw = L(def.name) || humanizeName(j.jobType);
    return {
      tier: i + 1,
      minLevel: j.minEnemyLevel ?? null,
      maxLevel: j.maxEnemyLevel ?? null,
      node: null,
      missionType: titleCase(raw),
      objective: null,
      ally: null,
    };
  });
  return { key: 'EntratiSyndicate', syndicate: 'Entrati', place: 'Necralisk · Cambion Drift', tiers };
}
// Namespace ExportBounties.json propre à Deimos/Cambion Drift (le même fichier couvre aussi
// Cetus/Fortuna, jamais mélangés ici) — sert de catalogue STATIQUE (tous les titres possibles,
// indépendant de la rotation live) pour `bountyCatalog` ci-dessous, même principe que
// `BOUNTY_HUB_CHALLENGE_PREFIX` pour les 3 autres hubs.
const DEIMOS_JOB_PREFIX = '/Lotus/Types/Gameplay/InfestedMicroplanet/Jobs/';

async function getBounties() {
  const now = Date.now();
  if (_bounty.data && now < _bounty.expiry) return _bounty.data; // encore valide
  const bc = await (await fetchTimeout(BOUNTY_CYCLE_URL, 10000)).json();
  await Promise.all([ensureBountyExports(), ensureBountyWiki()]);
  // Le dictionnaire (~3,8 Mo) ne sert qu'à résoudre les clés de langue de CE cycle : on le
  // récupère à la volée et on NE le conserve PAS (seul le payload résolu, minuscule, est
  // mis en cache jusqu'à l'expiration) → empreinte mémoire bornée.
  const dict = await (await fetchTimeout(BOUNTY_DICT_URL, 15000)).json();
  const L = (k) => (typeof k === 'string' && k.startsWith('/Lotus') ? (dict[k] ?? k) : k);
  const reward = (keys) => (keys || []).map(L);

  const zones = BOUNTY_ZONES.map((z) => {
    const list = (bc.bounties && bc.bounties[z.key]) || [];
    const tiers = list.map((b, i) => {
      const node = _pe.regions[b.node] || {};
      // `missionType` est l'info clé (« quel type de mission »). On l'expose à part pour
      // que le front la mette en avant. Pour quelques nœuds Höllvania, le NOM contient
      // déjà le type (« Exterminate: Scaldra ») → on laisse missionType null.
      const missionType = (!BOUNTY_NO_MT.has(b.node) && node.missionName)
        ? titleCase(L(node.missionName)) : null;
      const ch = _pe.challenges[b.challenge] || {};
      // La description peut comporter plusieurs lignes (préfixe générique) : on garde la
      // dernière, et on substitue le compteur d'objectif (|COUNT|).
      const objective = String(L(ch.description) || '').split('\r\n').pop()
        .split('|COUNT|').join(ch.requiredCount != null ? String(ch.requiredCount) : '');
      const lv = z.levels[i] || [];
      return {
        tier: i + 1,
        minLevel: lv[0] ?? null,
        maxLevel: lv[1] ?? null,
        node: L(node.name) || b.node,
        missionType,
        objective,
        ally: b.ally ? (BOUNTY_ALLIES[b.ally] || null) : null,
      };
    });
    return { key: z.key, syndicate: z.syndicate, place: z.place, tiers };
  });
  // Deimos (2026-09-14, remplace Cetus le 2026-09-15) : source séparée (worldstate officiel, cf.
  // `deimosBountyZone`) — ajoutée à la MÊME liste `zones` que les 3 hubs oracle, le reste du
  // pipeline (matching front, catalogue, journal d'objectifs) ne fait aucune distinction entre les
  // 2 origines. `.catch` : un Deimos injoignable retire seulement ce hub, jamais toute la réponse
  // `/api/bounties`.
  const deimos = await deimosBountyZone(L).catch(() => null);
  if (deimos) zones.push(deimos);
  // Journalise ce cycle AVANT de construire le catalogue (bountyCatalog lit `_bountySeen`) — cf.
  // commentaire dédié plus haut, jamais une paire type↔objectif inventée, seulement observée.
  recordBountySightings(zones);

  const faction = bc.zarimanFaction
    ? (L((_pe.factions[bc.zarimanFaction] || {}).name) || null) : null;

  const data = {
    expiry: bc.expiry || null,
    rot: bc.rot || null,
    vaultRot: bc.vaultRot || null,
    rotRewards: reward(BOUNTY_ROT_REWARDS[bc.rot]),
    vaultRewards: reward(BOUNTY_VAULT_REWARDS[bc.vaultRot]),
    zarimanFaction: faction,
    zones,
    // Catalogue statique type/objectif par hub (cf. bountyCatalog ci-dessus) — recalculé à chaque
    // refresh du cycle (~2h30), zéro fetch supplémentaire (réutilise `_pe`/`dict` déjà en main).
    catalog: bountyCatalog(L),
  };
  _bounty.data = data;
  // Si l'oracle renvoie une fenêtre déjà expirée (pas encore tournée côté DE), on ne
  // remet pas une expiry passée (sinon on re-fetch à chaque requête) : on retente dans 1 min.
  _bounty.expiry = (bc.expiry && bc.expiry > now) ? bc.expiry : (now + 60000);
  return data;
}

// ---------- Prix warframe.market (revente plat des offres de syndicat) ----------
// L'onglet Syndicates classe les mods/arcanes REVENDABLES par leur prix de vente plat le plus
// bas actuellement en ligne (= le vrai prix marchand), + un prix MOYEN et une DEMANDE récente à
// titre indicatif (fenêtre glissante 48h : « c'est cher/pas cher en ce moment » + « ça s'achète
// beaucoup »). **Subtilité rang** : un mod ou une arcane se négocie à un prix TRÈS différent non
// rangé(e) vs au rang max (ex. Arcane Energize R0 ≈ 15p, R5 ≈ 60p+) → pour tout item fusible
// (quasi tous les mods, `fusion_limit` replie sur 5 par défaut ; arcanes avec `max_rank>0`), on
// calcule DEUX jeux de chiffres (rang 0 et rang max) au lieu d'un seul. warframe.market est une SOURCE EXTERNE
// (comme warframestat/browse.wf) → proxy serveur, jamais le front (CSP `connect-src 'self'`).
//
// Trois endpoints : `/v2/items` (annuaire nom→slug, quasi statique → cache 24 h) puis, par item,
// `/v2/orders/item/<slug>` (ordres SELL en ligne — `data[].rank` par ordre, permet le split rang 0
// / rang max SANS requête supplémentaire) et `/v1/items/<slug>/statistics` (legacy mais seule
// source d'un historique agrégé — prix moyen + volume ; ses buckets portent aussi `mod_rank`).
// ~380 offres, DEUX requêtes chacune (inchangé, le split est gratuit) → on NE PEUT PAS tout fetch
// dans le temps d'une requête (limite de débit warframe.market ≈ 3 req/s). Donc : rafraîchissement
// en TÂCHE DE FOND étranglée (throttle 400 ms entre CHAQUE requête (2,5 req/s)), publication INCRÉMENTALE dans
// `_wm.prices` (le classement se remplit au fil de l'eau), cache 1 h (évite de spammer
// warframe.market — un refresh coûte déjà ~170 s), un seul refresh à la fois. La route renvoie le
// cache courant + `refreshing` → le front reboucle tant que true.
const WM_ITEMS_URL = 'https://api.warframe.market/v2/items';
const WM_ORDERS = (slug) => `https://api.warframe.market/v2/orders/item/${slug}`;
// v1 (legacy mais toujours servi) : seule source d'un prix MOYEN + volume (les ordres v2 ne sont
// que des annonces courantes, pas un historique). `statistics_closed` = buckets horaires 48h /
// journaliers 90j, CHACUN taggé `mod_rank` (rang 0 et rang max coexistent dans le même tableau).
const WM_STATS = (slug) => `https://api.warframe.market/v1/items/${slug}/statistics`;
// Règles warframe.market (docs.warframe.market/docs/rules/overview) — à respecter ABSOLUMENT :
//   1. Limite 3 req/s → throttle 400 ms = 2,5 req/s (marge nette, cf. refreshMarketPrices).
//   2. User-Agent DÉDIÉ + DESCRIPTIF (projet/version/URL), JAMAIS déguisé en navigateur (WM_UA).
//   3. Cacher + réutiliser, PAS de polling serré ni de re-fetch de grosses collections : refresh
//      piloté par minuteur (jamais par le trafic), cache disque persistant, pièces vaultées à
//      cadence lente (WM_VAULTED_EVERY), items en cache 24 h, prix 1 h.
//   4. Pas de clone/miroir du site : les prix ne sont qu'UN signal d'un tracker de progression.
// User-Agent DESCRIPTIF exigé par les règles warframe.market (identifie l'app, jamais un
// navigateur — cf. docs.warframe.market/docs/rules/overview). Nom + version + but, + domaine
// déployé si SITE_ADDRESS. Le throttle 400 ms (2,5 req/s) respecte la limite « 3 req/s » avec marge.
const WM_UA = `Warframe-Buddy/1.0.0 (personal Warframe progress tracker${process.env.SITE_ADDRESS ? `; +https://${process.env.SITE_ADDRESS}` : ''})`;
const WM_HEADERS = { accept: 'application/json', Language: 'en', 'User-Agent': WM_UA };
const wmFetch = (url, ms = 8000) => fetch(url, { headers: WM_HEADERS, signal: AbortSignal.timeout(ms) });
const WM_PRICE_TTL = 3600000; // 1 h
const WM_SLUGS_TTL = 86400000; // 24 h
// Pièces de reliques VAULTÉES seules (scope « All » de l'onglet Relics) : rafraîchies 1 tour sur 6
// (~toutes les 6 h) au lieu de chaque heure — les moins sensibles au temps, allège le burst horaire
// (règle warframe.market : ne pas re-fetcher de grosses collections). Cf. startMarketRefresh.
const WM_VAULTED_EVERY = 6;
// Dev/test : `WM_SAMPLE=5` limite le refresh à N items au lieu des ~380 offres réelles → tester
// le rendu (mods ET arcanes, base/max, endo/p1k) sans spammer warframe.market à chaque redémarrage
// du serveur local. N'affecte QUE le refresh de fond (getMarketPrices ci-dessous) ; le catalogue
// affiché reste complet, les items hors échantillon restent simplement sans badge de prix. 0/absent
// = illimité (comportement de prod, inchangé).
const WM_SAMPLE = Number(process.env.WM_SAMPLE) || 0;
const _wm = { slugs: null, slugsAt: 0, prices: {}, fetchedAt: 0, running: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Annuaire nom EN (minuscules) → slug d'URL warframe.market (API v2 : `data[].i18n.en.name` +
// `.slug`). On mappe par le NOM plutôt que de deviner le slug (la normalisation DE↔market diverge
// sur ponctuation/apostrophes). En-tête Language:en pour figer l'anglais.
async function marketSlugs() {
  if (_wm.slugs && Date.now() - _wm.slugsAt < WM_SLUGS_TTL) return _wm.slugs;
  const j = await (await wmFetch(WM_ITEMS_URL, 12000)).json();
  const m = new Map();
  for (const it of j.data || []) {
    const nm = it.i18n && it.i18n.en && it.i18n.en.name;
    if (nm && it.slug) m.set(nm.toLowerCase(), it.slug);
  }
  if (m.size) { _wm.slugs = m; _wm.slugsAt = Date.now(); }
  return _wm.slugs || m;
}

// Ordres SELL VISIBLES de joueurs pas hors-ligne (ingame/online), avec leur RANG (0 = non rangé).
// API v2 : `data[]` avec `type:'sell'`, `platinum`, `rank`, `visible`, `user.status`.
async function marketOrders(slug) {
  const j = await (await wmFetch(WM_ORDERS(slug), 8000)).json();
  const out = [];
  for (const o of j.data || []) {
    if (o.type !== 'sell' || o.visible === false) continue;
    if (o.user && o.user.status === 'offline') continue;
    if (typeof o.platinum === 'number') out.push({ platinum: o.platinum, rank: o.rank || 0 });
  }
  return out;
}

// Buckets `statistics_closed`, fenêtre 48h ET 90j — renvoyés SÉPARÉMENT (pas un seul repli global)
// car le repli doit s'appliquer PAR RANG dans `priceForRank` : un item peut avoir du volume 48h au
// rang max (le rang qui se revend) et ZÉRO au rang 0 (personne ne revend un exemplaire non rangé
// dans une fenêtre de 48h) — un repli global aurait alors gardé le tableau 48h (non vide dans
// l'absolu) et laissé le rang 0 sans aucune stat, alors que 90j en a (piège vérifié : Exodia Brave
// a 1 bucket 48h — rang 3 seulement — mais 17 buckets rang 0 sur 90j).
async function marketStatsBuckets(slug) {
  const j = await (await wmFetch(WM_STATS(slug), 8000)).json();
  const sc = j.payload && j.payload.statistics_closed;
  return { h48: (sc && sc['48hours']) || [], d90: (sc && sc['90days']) || [] };
}

// Réduit ordres + buckets stats à UN rang donné : { plat (min en ligne), avg (wa_price pondéré du
// dernier bucket, repli avg_price), vol (ventes conclues cumulées sur la fenêtre) }. `null` si
// aucune des trois sources n'a de données à ce rang (silencieux, façon CLAUDE.md). Stats : buckets
// 48h À CE RANG s'ils existent, sinon repli sur le DERNIER bucket 90j à ce rang (≈ 1 jour de
// volume plutôt que 48h — approximation déjà acceptée avant le repli PAR RANG, cf. commentaire
// `marketStatsBuckets`).
function priceForRank(orders, buckets, rank) {
  const os = orders.filter((o) => o.rank === rank);
  const plat = os.length ? Math.min(...os.map((o) => o.platinum)) : null;
  let bs = buckets.h48.filter((b) => (b.mod_rank || 0) === rank);
  let stale = false;
  if (!bs.length) {
    const d = buckets.d90.filter((b) => (b.mod_rank || 0) === rank);
    bs = d.length ? [d[d.length - 1]] : [];
    stale = bs.length > 0; // avg/vol viennent du repli 90j, pas de la fenêtre 48h affichée
  }
  let avg = null, vol = null;
  if (bs.length) {
    vol = bs.reduce((n, b) => n + (b.volume || 0), 0);
    const v = bs[bs.length - 1].wa_price ?? bs[bs.length - 1].avg_price;
    if (typeof v === 'number') avg = Math.round(v * 10) / 10;
  }
  if (plat == null && avg == null && vol == null) return null;
  return { plat, avg, vol, stale: avg != null || vol != null ? stale : false };
}

// Assemble l'entrée finale pour un item. `maxRank` > 0 (mod fusible — quasi tous, `fusion_limit`
// replie sur 5 par défaut — ou arcane fusible) → renvoie `{base,max,maxRank}` (deux jeux, rang 0 et
// rang max) ; `maxRank` = 0 (arcane non fusible, cas rare) → jeu unique `{plat,avg,vol}`.
function buildPriceEntry(orders, buckets, maxRank) {
  const base = priceForRank(orders, buckets, 0);
  if (!maxRank) return base;
  const max = priceForRank(orders, buckets, maxRank);
  return (base || max) ? { base, max, maxRank } : null;
}

// Rafraîchit en fond les prix de la liste `items` (`{name,kind,maxRank}` — `maxRank` = rang de
// fusion max, `fusion_limit` pour un mod ou `max_rank` pour une arcane, fourni par la route).
// Étranglé + publication incrémentale : chaque prix trouvé apparaît aussitôt dans `_wm.prices`
// (échecs isolés silencieux). Deux requêtes par item (ordres + stats) → throttle appliqué aux
// DEUX ; le split rang 0/max (mods ET arcanes) ne coûte AUCUNE requête de plus (dérivé des mêmes
// deux réponses, qui couvrent déjà TOUS les rangs — cf. `priceForRank`).
async function refreshMarketPrices(items) {
  const slugs = await marketSlugs();
  const out = { ..._wm.prices };
  let n = 0;
  for (const it of items) {
    // Pièces Prime (onglet Relics) portent leur slug WFCD directement ; mods/arcanes le résolvent
    // par nom via la liste warframe.market. `it.slug` prioritaire = zéro appariement nom→slug.
    const slug = it.slug || (slugs && slugs.get(it.name.toLowerCase()));
    if (!slug) continue;
    // Optimisation du budget warframe.market (partagé avec les mods/arcanes de syndicat) : les
    // PIÈCES PRIME (`kind:'part'`, onglet Relics) n'ont besoin que du PLAT (prix courant) — le
    // ledger n'affiche PAS d'avg/volume 48h par pièce — donc on SAUTE l'endpoint statistiques :
    // 1 requête/pièce au lieu de 2. Sur ~591 pièces c'est ~591 requêtes économisées par tour.
    // Les mods/arcanes gardent les deux (avg/sold 48h affichés dans l'onglet Syndicates).
    // Requêtes lancées à 400 ms d'écart (la limite se mesure entre DÉBUTS) mais attendues ENSEMBLE
    // → la latence réseau se recouvre avec le throttle au lieu de s'y additionner. 400 ms = 2,5 req/s,
    // marge nette sous la limite 3 req/s de warframe.market (cf. bloc de règles près de WM_UA).
    const wantStats = it.kind !== 'part';
    const pOrders = marketOrders(slug).catch(() => []);
    await sleep(400);
    let buckets = { h48: [], d90: [] };
    if (wantStats) {
      const pBuckets = marketStatsBuckets(slug).catch(() => ({ h48: [], d90: [] }));
      await sleep(400);
      buckets = await pBuckets;
    }
    const orders = await pOrders;
    const entry = buildPriceEntry(orders, buckets, it.maxRank || 0);
    if (entry) {
      out[it.name] = { ...entry, slug };
      _wm.prices = out;
      // Un refresh dure ~170 s : on jalonne le cache disque (tous les 25 items) pour qu'un arrêt
      // en cours de route ne reperde pas tout. `fetchedAt` reste 0/ancien tant que le tour n'est
      // pas fini → le cache partiel n'est pas pris pour un cache frais.
      if (++n % 25 === 0) saveMarketCache();
    }
  }
  _wm.prices = out;
}

// WM_SAMPLE : garde un MIX des TROIS genres (arcane / mod de syndicat / pièce Prime de relique) en
// round-robin — pas juste les N premiers, qui seraient presque tous des mods (ordre canonique des
// syndicats) et JAMAIS de pièce (les parts sont en fin de pool). Ainsi WM_SAMPLE=30 charge ~10 de
// chaque → l'échantillon exerce les trois chemins de rendu (endo mod / p1k arcane / prix de pièce
// pour le Relic Ledger) et pré-charge quelques prix de pièces sans tirer les ~1355 items du pool.
function sampleItems(items, n) {
  if (!n || items.length <= n) return items;
  const buckets = { arcane: [], part: [], mod: [] };
  for (const it of items) buckets[it.kind === 'arcane' ? 'arcane' : it.kind === 'part' ? 'part' : 'mod'].push(it);
  const queues = Object.values(buckets).filter((q) => q.length);
  const out = [];
  for (let i = 0; out.length < n && queues.some((q) => q.length); i++) {
    const q = queues[i % queues.length];
    if (q.length) out.push(q.shift());
  }
  return out;
}

// Cache PERSISTANT (`meta.wm_prices`). Le refresh interroge les mods/arcanes de syndicat (2 req
// chacun : ordres + stats) PLUS les ~591 pièces Prime des reliques (1 req chacune : ordres seuls,
// cf. refreshMarketPrices) ; il coûte quelques minutes et beaucoup de requêtes warframe.market :
// il ne doit JAMAIS être déclenché par une visite de page ni par un redémarrage. Il est piloté par
// un seul minuteur horaire (`startMarketRefreshLoop`) + le bouton admin. Le disque survit au
// restart → un serveur qui redémarre ressert son dernier cache et attend son tour de minuteur.
const WM_META_KEY = 'wm_prices';
function loadMarketCache() {
  try {
    const j = JSON.parse(getMeta(WM_META_KEY) || 'null');
    if (j && j.prices && typeof j.prices === 'object') {
      _wm.prices = j.prices;
      _wm.fetchedAt = Number(j.fetchedAt) || 0;
    }
  } catch (e) { console.error('warframe.market cache load failed', e); }
}
function saveMarketCache() {
  try { setMeta(WM_META_KEY, JSON.stringify({ prices: _wm.prices, fetchedAt: _wm.fetchedAt })); }
  catch (e) { console.error('warframe.market cache save failed', e); }
}

// Lance un refresh de fond (bouton admin, ou minuteur horaire). `false` = déjà en cours.
// La liste des offres est recalculée ici (mêmes filtres que /api/syndicates) : le refresh ne
// dépend plus d'une requête entrante pour connaître les items à interroger.
// `scope` : `undefined` = tour du MINUTEUR (cadence à deux vitesses ci-dessous) ; `'fast'` = force
// syndicats + reliques DISPONIBLES seulement ; `'full'` = force TOUT (pièces de reliques vaultées
// comprises). Les scopes MANUELS (boutons admin) ne touchent PAS `_wm.cycle` → ils ne décalent pas
// le rythme des 6 h du minuteur.
function startMarketRefresh(scope) {
  if (_wm.running) return false;
  // Cadence à DEUX vitesses (tour du minuteur) pour tenir la règle warframe.market « éviter de
  // re-fetcher de grosses collections » sans perdre la fraîcheur là où elle compte : les pièces
  // Prime des reliques VAULTÉES seules (scope « All », non ouvrables live, ~463) ne sont interrogées
  // qu'un tour sur WM_VAULTED_EVERY. Les mods/arcanes de syndicat + les pièces des reliques
  // DISPONIBLES (~128) le sont à CHAQUE tour. Le 1er tour (cycle 1) inclut TOUT (amorçage du cache).
  let includeVaulted;
  if (scope === 'fast') includeVaulted = false;
  else if (scope === 'full') includeVaulted = true;
  else { const cycle = (_wm.cycle = (_wm.cycle || 0) + 1); includeVaulted = cycle % WM_VAULTED_EVERY === 1; }
  let items;
  try {
    // Syndicats (mods/arcanes) + pièces Prime des reliques (onglet Relics), dédupliqués par nom.
    const parts = catalogRoutes.relicPriceItems(ctx).filter((p) => includeVaulted || !p.vaultedOnly);
    const merged = new Map();
    for (const it of [...catalogRoutes.syndicatePriceItems(ctx), ...parts])
      if (!merged.has(it.name)) merged.set(it.name, it);
    items = [...merged.values()];
  }
  catch (e) { console.error('warframe.market items failed', e); return false; }
  _wm.running = true;
  refreshMarketPrices(sampleItems(items, WM_SAMPLE))
    .catch((e) => console.error('warframe.market refresh failed', e))
    .finally(() => { _wm.running = false; _wm.fetchedAt = Date.now(); saveMarketCache(); });
  return true;
}

// Minuteur unique : un refresh par heure, le premier à démarrage + 1 h. SEULE exception au « pas de
// refresh au démarrage » : le cache disque est VIDE (première install / base neuve) — sinon la page
// resterait sans aucun prix jusqu'à la première heure pleine.
function startMarketRefreshLoop() {
  if (!_wm.fetchedAt && !Object.keys(_wm.prices).length) setTimeout(startMarketRefresh, 5000).unref();
  setInterval(startMarketRefresh, WM_PRICE_TTL).unref();
}

// Cache courant, tel quel. Lecture PURE : une visite de page ne déclenche aucun fetch.
function getMarketPrices() {
  return { prices: _wm.prices, fetchedAt: _wm.fetchedAt, refreshing: _wm.running };
}

// ---------- Proxy images ----------
// Le navigateur charge /img/<nom> depuis localhost ; le serveur va chercher
// l'image sur le CDN WFCD et la met en cache. Évite tout blocage côté navigateur
// (adblock, extensions) et les soucis de CORS.
const IMG_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

// Ordre des sources pour un nom de fichier donné. CDN d'abord par défaut (rapide, sert la
// quasi-totalité du catalogue), SAUF pour les images d'ARCANE → wiki d'abord.
//
// Pourquoi (mesuré sur les 166 arcanes de la console, pas supposé) : le CDN n'héberge QUE
// 5 images d'arcane… et ce sont exactement les 5 CASSÉES (Residual Shock/Viremia, Theorem
// Contagion/Demulcent/Infection) — 512×512, ~6 Ko, le GLYPHE cyan seul, sans le médaillon.
// Le wiki, lui, a le médaillon complet (464×338, ~100 Ko) pour les 5. Les 161 autres sont
// absentes du CDN (404) → elles venaient DÉJÀ du wiki. Cette règle ne change donc rien pour
// elles et répare les 5 : le CDN répondant 200, le repli wiki ne se déclenchait jamais
// (signalé : « certains mods n'ont pas l'image de l'arcane chargé »).
let _arcaneImgStmt = null;
function isArcaneImage(name) {
  try {
    // Requête préparée une fois, seulement sur cache MANQUANT (une image déjà en cache ne
    // passe pas ici) → coût négligeable.
    _arcaneImgStmt ||= getDb().prepare('SELECT 1 FROM arcane WHERE image_name=? LIMIT 1');
    return !!_arcaneImgStmt.get(name);
  } catch { return false; } // table absente/base occupée → ordre par défaut, jamais d'erreur
}
const imgSources = (name) => {
  // « 2048px-Fichier.png » → vignette wiki du fichier, seule source possible (cf. WIKI_THUMB).
  // Le chemin de vignette porte le nom du fichier D'ORIGINE, en underscores comme sur le wiki.
  const t = THUMB_RE.exec(name);
  if (t) return [WIKI_THUMB + encodeURIComponent(t[2].replace(/\s+/g, '_')) + '/'];
  return isArcaneImage(name) ? [WIKI_IMG, CDN] : [CDN, WIKI_IMG];
};

// Cache navigateur des images : `max-age` long MAIS PAS `immutable`, + un ETag.
//
// `immutable` promet que l'URL ne changera JAMAIS de contenu. C'est faux ici : l'URL est un NOM
// (« TheoremContagion.png »), pas une empreinte — son contenu change dès qu'on corrige la source
// (bug vécu : le CDN servait un glyphe à la place du médaillon ; une fois le serveur réparé, les
// navigateurs ont continué à afficher le mauvais fichier). Pire, avec `immutable` **Ctrl+F5 ne
// suffit pas** quand un Service Worker est actif (cas de cette PWA) : l'image est une
// sous-ressource → elle passe par le `fetch` du SW, dont la requête relit le cache HTTP ; seul
// « Clear site data » s'en sortait.
//
// Sans `immutable` : la navigation normale ne change pas (aucune requête tant que max-age court),
// mais un rechargement REVALIDE → l'ETag rend la réponse à ~200 octets (304) au lieu de re-servir
// ~100 Ko. ETag dérivé de taille+mtime du fichier de cache, relu à CHAQUE requête → il ne peut pas
// être en retard sur le contenu (un ETag périmé recréerait le bug, en pire). Effet de bord bénin :
// un fichier re-téléchargé à l'identique change de mtime → un rechargement complet, une fois.
const IMG_CACHE_CONTROL = 'public, max-age=604800';
const etagOf = (st) => `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;

async function serveImage(res, rawName, reqHeaders = {}) {
  let name;
  // Un %-encodage malformé (ex. /img/%E0%A4%A) fait lever decodeURIComponent : c'est une
  // requête invalide (400), pas une erreur serveur (l'ancien chemin remontait en 500).
  try { name = decodeURIComponent(rawName); }
  catch { res.writeHead(400); return res.end('bad name'); }
  // Sécurité : on n'autorise pas de séparateur de chemin ni de remontée, ni de
  // caractère de contrôle, et l'extension doit être une image. On accepte en
  // revanche les espaces (& parenthèses…) car l'export officiel d'un item tout
  // neuf donne parfois un nom de fichier « Avec Espaces.png ».
  if (name.includes('/') || name.includes('\\') || name.includes('..') ||
      /[\u0000-\u001F]/.test(name) || !/\.(png|jpe?g|webp|gif)$/i.test(name)) {
    res.writeHead(400); return res.end('bad name');
  }
  const ext = extname(name).toLowerCase();
  const cacheFile = join(IMG_CACHE, name);
  // 1) cache disque. `stat` AVANT `readFile` : sur revalidation (If-None-Match), le 304 part sans
  // lire les octets du fichier.
  try {
    const st = await stat(cacheFile);
    const etag = etagOf(st);
    if (reqHeaders['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': IMG_CACHE_CONTROL });
      return res.end();
    }
    const data = await readFile(cacheFile);
    res.writeHead(200, { 'Content-Type': IMG_MIME[ext] || 'image/png', 'Cache-Control': IMG_CACHE_CONTROL, ETag: etag });
    return res.end(data);
  } catch {}
  // 2) CDN communautaire, puis repli wiki si absent (item trop récent). Pour un item
  // tout neuf, l'export ne donne souvent qu'un nom de repli « Avec Espaces.png » alors
  // que la convention de fichier CDN/wiki est SANS espaces (ex. « Afentis Prime.png »
  // → « AfentisPrime.png ») : on tente donc aussi la variante sans espaces.
  const variants = [...new Set([name, name.replace(/\s+/g, '')])];
  const sources = imgSources(name);
  for (const variant of variants) {
    for (const base of sources) {
      try {
        const r = await fetch(base + encodeURIComponent(variant));
        if (!r.ok) { r.body?.cancel().catch(() => {}); continue; } // source/variante suivante (ex. 404 CDN → wiki) — body annulé (socket)
        const ct = r.headers.get('content-type') || '';
        // Le wiki peut répondre 200 avec une page HTML si le fichier n'existe pas :
        // on n'accepte que de vraies images.
        if (ct && !ct.startsWith('image/')) { r.body?.cancel().catch(() => {}); continue; }
        const buf = Buffer.from(await r.arrayBuffer());
        // Écriture ATTENDUE (l'ancien fire-and-forget gagnait quelques ms sur un chemin froid
        // déjà dominé par l'aller-retour réseau) : l'ETag doit venir du `stat` du fichier écrit,
        // sinon il ne matcherait pas celui du prochain hit de cache → revalidation toujours en
        // échec, 100 Ko re-servis à chaque rechargement. Écriture ratée (disque plein…) → pas
        // d'ETag plutôt qu'un faux : l'image part quand même.
        let etag = null;
        try {
          await mkdir(IMG_CACHE, { recursive: true });
          await writeFile(cacheFile, buf);
          etag = etagOf(await stat(cacheFile));
        } catch { /* cache disque indisponible : on sert sans ETag */ }
        res.writeHead(200, {
          'Content-Type': ct || IMG_MIME[ext] || 'image/png',
          'Cache-Control': IMG_CACHE_CONTROL,
          ...(etag ? { ETag: etag } : {}),
        });
        return res.end(buf);
      } catch { /* tente la source/variante suivante */ }
    }
  }
  res.writeHead(404); return res.end();
}

// Télécharge une image vers le cache disque si absente (mêmes sources et MÊME ORDRE que
// serveImage, cf. imgSources — sinon le pré-chauffage remplirait le cache avec la version que
// le proxy refuse). Renvoie true si présente/récupérée. Utilisé par le pré-chauffage (pas de
// réponse HTTP, juste le cache).
async function cacheImage(name) {
  const cacheFile = join(IMG_CACHE, name);
  // `stat`, pas `readFile` : on ne veut que l'existence — l'ancien readFile relisait le fichier
  // ENTIER (la chauffe re-parcourant ~1300 cartes re-lisait ~130 Mo de disque à chaque boot).
  try { await stat(cacheFile); return true; } catch {}
  const variants = [...new Set([name, name.replace(/\s+/g, '')])];
  const sources = imgSources(name);
  for (const variant of variants) {
    for (const base of sources) {
      try {
        const r = await fetch(base + encodeURIComponent(variant));
        if (!r.ok) { r.body?.cancel().catch(() => {}); continue; }
        const ct = r.headers.get('content-type') || '';
        if (ct && !ct.startsWith('image/')) { r.body?.cancel().catch(() => {}); continue; }
        const buf = Buffer.from(await r.arrayBuffer());
        await mkdir(IMG_CACHE, { recursive: true }).catch(() => {});
        await writeFile(cacheFile, buf).catch(() => {});
        return true;
      } catch { /* source/variante suivante */ }
    }
  }
  return false;
}

// Pré-chauffage du cache disque des cartes de mod vendues par les syndicats. Les cartes
// « <Nom>Mod.png » ne vivent QUE sur le wiki (le CDN ne les a pas → chaque tuile force un
// aller-retour wiki avec redirections). Au premier affichage d'un syndicat, le navigateur
// demandait ~10-30 cartes FROIDES d'un coup → rafale qui rate-limite le wiki/GitHub (429),
// certaines répondent 404 → repli client sur l'illustration (incohérence signalée) ET lenteur.
// On chauffe donc une fois, en tâche de fond à concurrence limitée, après le boot : ensuite les
// tuiles sortent du disque (instantané, plus de repli).
let _warmedImages = false;
async function warmSyndicateCards(db) {
  if (_warmedImages) return;
  _warmedImages = true;
  try {
    const mods = db.prepare('SELECT name,wiki_url,drops FROM mod WHERE drops IS NOT NULL').all();
    const arcs = db.prepare('SELECT name,image_name,wiki_url,drops FROM arcane WHERE drops IS NOT NULL').all();
    const syns = groupSyndicateWares([
      ...mods.map((m) => ({ ...m, kind: 'mod' })),
      ...arcs.map((a) => ({ ...a, kind: 'arcane' })),
    ]);
    // Noms de fichiers à chauffer : carte « <base>Mod.png » (mod) — même dérivation que le front
    // modCardBase (segment wiki_url, sinon nom) — et illustration d'arcane (image_name).
    const names = new Set();
    for (const s of syns) {
      for (const w of s.wares) {
        if (w.kind === 'arcane') { if (w.image_name) names.add(w.image_name); continue; }
        names.add(modCardFileName(w) + 'Mod.png');
      }
    }
    // File d'attente à concurrence 4 (courtoisie wiki, évite la rafale 429).
    const queue = [...names];
    const worker = async () => { while (queue.length) await cacheImage(queue.shift()).catch(() => {}); };
    await Promise.all(Array.from({ length: 4 }, worker));
  } catch { /* best effort : le proxy chauffera à la demande sinon */ }
}

// Base de nom de fichier carte de mod (miroir EXACT de modCardBase, public/js/core.mjs — même
// dérivation wiki_url/nom, TIRET conservé comme l'apostrophe : le wiki garde parfois le tiret
// interne au mot en retirant seulement l'espace, ex. « Anti-Grav Array » → Anti-GravArrayMod.png
// — vérifié, cf. docs/technical-notes.md). Dupliqué ici (pas de module partagé front/back) :
// **à garder synchrone avec core.mjs si l'un des deux change** (piège déjà touché une fois : ce
// bloc avait dérivé sans le tiret pendant que core.mjs l'avait déjà, cassant les cartes Anti-Grav
// dans le pré-chauffage syndicat sans que /api/mods/collection soit affecté).
const MOD_CARD_NAME_OVERRIDES = { 'Primed Charged Chamber': 'PrimedChamber' };

function modCardFileName(w) {
  if (MOD_CARD_NAME_OVERRIDES[w.name]) return MOD_CARD_NAME_OVERRIDES[w.name];
  const seg = w.wiki_url && w.wiki_url.split('/w/')[1];
  if (seg) return decodeURIComponent(seg).replace(/[^A-Za-z0-9'&-]/g, '');
  return (w.name || '').replace(/\b(Of|The|And)\b/g, (x) => x.toLowerCase()).replace(/[^A-Za-z0-9'&-]/g, '');
}

// Chauffe le cache disque de TOUTES les cartes de mod (onglet Mods, ~1293 mods) — même piège que
// warmSyndicateCards mais à plus grande échelle : ouvrir l'onglet pour la première fois envoie
// ~1293 requêtes `<img>` quasi simultanées vers des fichiers jamais mis en cache, rafale qui
// rate-limite le wiki/GitHub (429→404 côté proxy, cf. serveImage — AUCUN retry interne) → certains
// mods retombent sur l'illustration (image_name) alors que leur carte existe bel et bien (juste
// pas encore en cache). Concurrence 4, tâche de fond différée après le boot ET après le
// pré-chauffage syndicat (déclenché à +3s) pour ne pas doubler la pression sur le wiki.
let _warmedModCards = false;
async function warmModCards(db) {
  if (_warmedModCards) return;
  _warmedModCards = true;
  try {
    const mods = db.prepare('SELECT name,wiki_url FROM mod').all();
    const names = [...new Set(mods.map((m) => modCardFileName(m) + 'Mod.png').filter((n) => n !== 'Mod.png'))];
    const queue = [...names];
    const worker = async () => { while (queue.length) await cacheImage(queue.shift()).catch(() => {}); };
    await Promise.all(Array.from({ length: 4 }, worker));
  } catch { /* best effort : le proxy chauffera à la demande sinon */ }
}

// Pré-chauffage des images de l'onglet Duviri : le fond de carte (vignette 2048px, ~3,3 Mo — un
// aller-retour wiki froid au premier affichage) et les ~30 pictogrammes de catégorie, qui ne
// vivent QUE sur le wiki (le CDN ne les a pas). Même esprit que warmModCards : une fois, en
// tâche de fond, best effort — sans lui, la première ouverture de l'onglet déclenche une rafale
// de fetches wiki froids. `cacheImage` sort immédiatement si le fichier est déjà en cache disque.
let _warmedDuviri = false;
async function warmDuviriMap() {
  if (_warmedDuviri) return;
  _warmedDuviri = true;
  try {
    const map = JSON.parse(getMeta('duviri_map') || 'null');
    if (!map) return;
    const names = [];
    if (map.image) names.push(mapThumbName(map.image));
    for (const c of map.categories || []) if (c.icon) names.push(c.icon);
    const queue = [...new Set(names)];
    const worker = async () => { while (queue.length) await cacheImage(queue.shift()).catch(() => {}); };
    await Promise.all(Array.from({ length: 3 }, worker));
  } catch { /* best effort */ }
}

// ---------- Statique ----------
// Cache mémoire des fichiers statiques : évite un readFile disque à chaque requête pour
// des assets rarement modifiés (app.js ~244 Ko, style.css ~236 Ko). Clé = chemin absolu,
// invalidé quand le mtime change (redéploiement). L'ETag (taille-mtime) permet au navigateur
// de revalider en 304 (Cache-Control: no-cache) : il garde l'asset mais confirme sa fraîcheur
// — pas de re-téléchargement de centaines de Ko à chaque visite, tout en restant à jour après
// un déploiement (pas de nom de fichier haché ⇒ pas de max-age long qui figerait une version).
// Les assets texte sont aussi PRÉ-COMPRESSÉS (brotli + gzip) à l'entrée en cache : app.js
// ~244 Ko tombe à ~50 Ko (gzip) / ~40 Ko (brotli), payé UNE fois par (re)déploiement au lieu
// d'un transfert intégral par visiteur. Les images/binaires ne sont pas recompressés (déjà
// compressés par leur format). ETag suffixé par encodage (représentations distinctes, cf. RFC).
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg']);
const BROTLI_OPTS = { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 } };
const staticCache = new Map(); // file -> { data, br?, gz?, etag, mtimeMs }
async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const safe = normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const file = join(PUBLIC, safe);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }
  const ext = extname(file);
  try {
    const st = await stat(file);
    let hit = staticCache.get(file);
    if (!hit || hit.mtimeMs !== st.mtimeMs) {
      const data = await readFile(file);
      hit = { data, etag: `"${st.size}-${Math.round(st.mtimeMs)}"`, mtimeMs: st.mtimeMs };
      if (COMPRESSIBLE.has(ext) && data.length >= COMPRESS_MIN) {
        hit.br = brotliCompressSync(data, BROTLI_OPTS);
        hit.gz = gzipSync(data);
      }
      staticCache.set(file, hit);
    }
    const ae = req.headers['accept-encoding'] || '';
    const enc = hit.br && /\bbr\b/.test(ae) ? 'br' : (hit.gz && /\bgzip\b/.test(ae) ? 'gzip' : null);
    const etag = enc ? hit.etag.replace(/"$/, `-${enc}"`) : hit.etag;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'ETag': etag,
      'Cache-Control': 'no-cache',
    };
    if (COMPRESSIBLE.has(ext)) headers['Vary'] = 'Accept-Encoding';
    if (enc) headers['Content-Encoding'] = enc;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, headers);
    res.end(enc === 'br' ? hit.br : enc === 'gzip' ? hit.gz : hit.data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  applySecurityHeaders(req, res);
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/img/')) return await serveImage(res, url.pathname.slice(5), req.headers);
    return await serveStatic(req, res, url.pathname);
  } catch (e) {
    // On journalise le détail côté serveur mais on ne renvoie JAMAIS e.message au
    // client (fuite d'infos : chemins, requêtes SQL, structure interne).
    console.error(e);
    const status = e.statusCode || 500;
    json(res, { error: status === 413 ? 'Request too large.' : 'Internal server error.' }, status);
  }
}).listen(PORT, () => {
  console.log(`\n  Warframe Buddy → http://localhost:${PORT}`);
  console.log(`  Reverse proxy: ${TRUST_PROXY ? 'yes (trusted X-Forwarded-*)' : 'no'} · Secure cookies: ${FORCE_SECURE ? 'forced' : 'auto'}\n`);
  // Chauffe le cache des cartes de mod de syndicat en tâche de fond (après un court délai pour ne
  // pas concurrencer le trafic initial). Non bloquant, best effort.
  setTimeout(() => { warmSyndicateCards(db).catch(() => {}); }, 3000).unref();
  // Idem pour TOUTES les cartes de mod (onglet Mods) — décalé après le pré-chauffage syndicat
  // (ne pas cumuler la pression sur le wiki en même temps).
  setTimeout(() => { warmModCards(db).catch(() => {}); }, 15000).unref();
  // Fond de carte + pictogrammes de Duviri (wiki only) — après les deux chauffes de cartes de mod.
  setTimeout(() => { warmDuviriMap().catch(() => {}); }, 25000).unref();
  // Effet des mods PAR RANG (`mod.level_stats`) : remplissage auto au 1er boot suivant la
  // migration de colonne, pour que la PROD n'ait pas besoin d'une commande à lancer à la main
  // après déploiement (le CLI scripts/backfill-level-stats.mjs reste là pour forcer/rejouer).
  // Ne fait rien si la colonne est déjà renseignée ; échec réseau → repli `max_stats`, jamais fatal.
  startLevelStatsBackfill(db);
  // Auto-réparation du catalogue Honoria (2026-09-22, signalé « il n'y a toujours que 5 honoria
  // disponibles sur le site ») : le correctif livré juste avant (retry+garde-fou de plausibilité
  // sur le fetch wiki, cf. CLAUDE.md) empêche une FUTURE purge du catalogue par un fetch dégradé,
  // mais ne répare RIEN rétroactivement — une prod déjà tombée à ce nombre dégradé (via le vieux
  // bug, sans ce garde-fou) y reste figée tant qu'un enrich réussi ne la regonfle pas ; le code seul
  // ne relance jamais l'enrich de lui-même. Demander à l'utilisateur de cliquer « Reimport
  // catalogue » dans Admin est évitable : même esprit que `startLevelStatsBackfill` juste au-dessus
  // (un état de prod dégradé qui ne peut se réparer QUE via un geste manuel post-déploiement devient
  // un déclenchement automatique au boot). Seuil = celui du garde-fou de plausibilité lui-même (50,
  // très sous le vrai total ~199) : signal net de dégradation, aucun risque de faux positif sur un
  // catalogue normal. Sans flag meta (contrairement aux migrations one-time ci-dessus) : un simple
  // COUNT est trivial à revérifier à chaque boot, et redevient naturellement un no-op dès que le
  // catalogue est restauré — un boot qui tombe pendant une panne wiki transitoire (le fetch retente
  // déjà 3× en interne) sera simplement retenté au boot suivant plutôt que de rester bloqué faute
  // d'avoir marqué la tentative comme « faite » une fois pour toutes.
  setTimeout(() => {
    try {
      const n = db.prepare('SELECT COUNT(*) n FROM honorific').get().n;
      if (n < 50 && !reimport.running) {
        console.log(`honorific dégradé (${n} lignes, attendu ~199) → ré-import auto en tâche de fond`);
        startReimport();
      }
    } catch (e) { console.error('honoria auto-heal check:', e); }
  }, 30000).unref();
});

// Prix warframe.market : on ressert le cache disque du run précédent, puis un seul minuteur horaire.
loadMarketCache();
startMarketRefreshLoop();

// Hygiène des sessions : purge au démarrage puis toutes les heures. Nettoie aussi
// les compteurs de rate limiting périmés pour borner la mémoire. .unref() pour ne
// pas empêcher l'arrêt du process.
purgeExpiredSessions();
// Purge des invités vides inactifs >90j (garde ceux qui ont créé du contenu). Best-effort.
try { const n = purgeStaleGuests(90); if (n) console.log(`purged ${n} stale empty guest account(s)`); } catch (e) { console.error('purgeStaleGuests', e); }
setInterval(() => {
  purgeExpiredSessions();
  try { purgeStaleGuests(90); } catch (e) { console.error('purgeStaleGuests', e); }
  const now = Date.now();
  for (const [k, v] of rlBuckets) if (v.resetAt <= now) rlBuckets.delete(k);
}, 60 * 60 * 1000).unref();
