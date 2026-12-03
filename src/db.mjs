// src/db.mjs — Couche d'accès SQLite (node:sqlite, Node >= 22.5).
// Schéma v2 : comptes utilisateurs + données (possession, configs, Helminth) par utilisateur.
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Chemin de la base : surchargeable via WF_DB_PATH (tests/outils sur une copie jetable) ;
// par défaut data/warframe-tracker.db.
export const DB_PATH = process.env.WF_DB_PATH || join(__dirname, '..', 'data', 'warframe-tracker.db');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Comptes
CREATE TABLE IF NOT EXISTS app_user (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT UNIQUE NOT NULL COLLATE NOCASE,
  pw_hash    TEXT NOT NULL,
  pw_salt    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  is_admin   INTEGER NOT NULL DEFAULT 0,
  avatar     TEXT,
  is_public  INTEGER NOT NULL DEFAULT 0,
  -- Compte invité (patron Figma/Notion) : créé sans identifiants, promu en vrai compte au
  -- « claim » (username+mot de passe posés, is_guest→0). pw_hash/pw_salt vides tant qu'invité.
  is_guest   INTEGER NOT NULL DEFAULT 0,
  -- Masque Excalibur Prime (item + compteurs partout) : founders exclusive, plus obtenable —
  -- certains joueurs préfèrent ne plus le voir compter dans leur complétion. Cf. onglet Profil.
  hide_excalibur_prime INTEGER NOT NULL DEFAULT 0
);

-- Sessions (cookie httpOnly)
CREATE TABLE IF NOT EXISTS session (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  -- Dernière activité (rafraîchie de façon throttlée) : sert à purger les comptes invités
  -- SANS données restés inactifs longtemps. NULL sur les sessions d'avant migration.
  last_seen  TEXT
);
CREATE INDEX IF NOT EXISTS idx_session_user ON session(user_id);

-- Catalogue (Public Export). Commun à tous les comptes.
CREATE TABLE IF NOT EXISTS item (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  unique_name   TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  base_name     TEXT NOT NULL,
  category      TEXT NOT NULL,
  slot          TEXT NOT NULL,
  type          TEXT,
  is_prime      INTEGER NOT NULL DEFAULT 0,
  mastery_req   INTEGER DEFAULT 0,
  image_name    TEXT,
  wiki_url      TEXT,
  introduced    TEXT,
  is_subsumable INTEGER NOT NULL DEFAULT 0,
  subsumed_ability TEXT,
  abilities     TEXT,
  acquisition   TEXT,
  acquisition_note TEXT,
  is_vaulted    INTEGER NOT NULL DEFAULT 0,
  is_incarnon   INTEGER NOT NULL DEFAULT 0,
  incarnon_perks TEXT,
  incarnon_innate INTEGER NOT NULL DEFAULT 0,
  polarities    TEXT, -- JSON [polarity,...] : polarités natives (non-forma) des slots s1..s8, ordre WFCD
  exilus_polarity TEXT,
  base_stats    TEXT, -- JSON {kind:'frame'|'gun'|'melee', ...} : stats de base rang 30 (WFCD), calcul de build en direct
  weapon_class  TEXT, -- sous-type WFCD (Rifle/Shotgun/Sniper/Bow/Pistol/Dual Pistols/Throwing), Primary/Secondary seulement — compat mod plus precis
  aura_polarity TEXT, -- polarité Aura native (WFCD aura), pour toute Warframe qui la fournit
  alt_aura_polarity TEXT, -- frame à double forme (Sirius & Orion) : polarité Aura de la forme jumelle
  alt_abilities TEXT, -- frame à double forme : les 4 aptitudes propres de la forme jumelle (JSON, même forme que abilities)
  alt_base_stats TEXT, -- frame à double forme : stats de base PROPRES de la forme jumelle (JSON, même forme que base_stats — Sirius/Orion ont une répartition vie/bouclier/armure différente)
  -- Traits/passifs INNÉS d'une arme (2026-09-05, demandé « les traits passifs exclusifs aux armes
  -- sont-ils pris en compte ? ») : JSON [{tag,text}] — tag = balise wiki (« Always Active »,
  -- « Headshot », « On Kill »… ; PAS une clé fixe, un futur ajout wiki apparaît tel quel), text =
  -- description NETTOYÉE du wikitexte (gras/templates/liens retirés). Source UNIQUE :
  -- wiki.warframe.com/w/Weapons/Passives (une page agrège TOUTES les armes, jamais une page par
  -- arme). Fusionné dans base_stats.weaponPassive À LA LECTURE (server.mjs/routes/catalog.mjs),
  -- jamais stocké dans base_stats lui-même (colonne à part, pas recalculée par mod/rang).
  -- PIÈGE VÉRIFIÉ (déjà commis 2× sur ce fichier avant, cf. CLAUDE.md) : JAMAIS de backtick dans un
  -- commentaire SQL ici — ce SCHEMA entier est un template literal JS délimité par des backticks,
  -- un backtick littéral dans le commentaire fermerait la chaîne prématurément.
  weapon_passive TEXT,
  -- Passif INNÉ d'une Warframe (2026-09-05, 2e moitié de la demande ci-dessus) : même forme JSON
  -- [{tag,text,unconditional}] que weapon_passive, colonne SEPAREE (Warframe seule y a droit,
  -- jamais une arme). unconditional=true = bloc sans variante (toujours actif en jeu, plie dans
  -- le panneau de base si une clause chiffree matche un champ modelise) ; false = onglet de tabber
  -- (variante/etat que l'app ne peut pas connaitre, ex. element de Chroma, forme Jour/Nuit
  -- d'Equinox -- toujours affiche en texte, jamais compte dans le panneau de base). Source :
  -- 2 fetches par frame (wiki.warframe.com, PAS de page agregatrice unique contrairement aux
  -- armes) -- voir src/warframe-passives.mjs pour le detail complet. Fusionne dans
  -- base_stats.warframePassive A LA LECTURE, jamais stocke dans base_stats lui-meme.
  warframe_passive TEXT
);
CREATE INDEX IF NOT EXISTS idx_item_category ON item(category);
CREATE INDEX IF NOT EXISTS idx_item_slot ON item(slot);

-- Catalogue des MODS (pour l'onglet Acquisition). Comme la table item, c'est un
-- catalogue partagé peuplé par l'enrichissement (source WFCD), mais les mods ne sont
-- PAS des objets d'arsenal suivis (aucune possession/config) : table a part, sans cle
-- user. drops = JSON [{location,rarity,chance}] (ou farmer le mod).
CREATE TABLE IF NOT EXISTS mod (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  unique_name TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  rarity      TEXT,
  polarity    TEXT,
  compat      TEXT,
  type        TEXT,
  is_augment  INTEGER NOT NULL DEFAULT 0,
  is_exilus   INTEGER NOT NULL DEFAULT 0, -- WFCD isExilus : mod eligible au slot Exilus (Warframe seulement dans le catalogue actuel)
  image_name  TEXT,
  wiki_url    TEXT,
  description TEXT,
  drops       TEXT,
  acquisition_note TEXT,
  fusion_limit INTEGER,
  base_drain INTEGER,
  max_stats TEXT,
  level_stats TEXT, -- JSON [texte,...] : effet du mod PAR RANG (index = rang, 0..fusion_limit ; WFCD levelStats complet). NULL => repli max_stats (rang max) pour tous les rangs.
  set_uid   TEXT, -- unique_name WFCD du "Mod Set Mod" (modSet) : groupe les pieces d'un meme set (Vigilante, Hawk...)
  set_name  TEXT, -- nom du set derive (ex. "Vigilante"), pour le bandeau "SET: X"
  set_count INTEGER, -- nombre de pieces du set (numUpgradesInSet WFCD, ex. 6 pour Vigilante)
  set_bonus TEXT, -- JSON [texte,...] : bonus de set par palier (index 0 = 1 piece equipee, etc., WFCD stats[])
  tradable INTEGER, -- WFCD tradable : echangeable entre joueurs (filtre le recap offres par syndicat)
  standing_cost INTEGER -- cout en standing chez le syndicat vendeur (scrape wiki SynOfferBox) — plat/rep
);
CREATE INDEX IF NOT EXISTS idx_mod_name ON mod(name);

-- Reliques Void (onglet Acquisition) : permet de cliquer une relique dans le dossier
-- d'un Prime pour voir OU la farmer. vaulted=1 → ne droppe plus (drops vide ; echange
-- entre joueurs). drops = JSON [{location,rarity,chance}] des missions ou elle tombe.
-- rewards = JSON [{name,rarity,chance}] du CONTENU de la relique (forme Intact) : ce
-- qu'elle donne une fois ouverte. Indépendant de vaulted (le contenu reste connu).
-- Catalogue partage, sans cle user ; reconstruit a chaque enrichissement (source WFCD).
CREATE TABLE IF NOT EXISTS relic (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT UNIQUE NOT NULL,
  tier       TEXT,
  vaulted    INTEGER NOT NULL DEFAULT 0,
  image_name TEXT,
  drops      TEXT,
  rewards    TEXT
);
CREATE INDEX IF NOT EXISTS idx_relic_name ON relic(name);

-- Arcanes (onglet Acquisition). Comme mod/relic : catalogue partage reconstruit a
-- chaque enrich (source WFCD Arcanes.json), sans cle user. drops = JSON
-- [{location,rarity,chance}] (ou farmer l'arcane). rarity = rarete de l'arcane lui-meme.
CREATE TABLE IF NOT EXISTS arcane (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  unique_name TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  rarity      TEXT,
  type        TEXT,
  image_name  TEXT,
  wiki_url    TEXT,
  description TEXT,
  drops       TEXT,
  max_rank    INTEGER,
  tradable    INTEGER, -- WFCD tradable : echangeable entre joueurs (recap offres par syndicat)
  standing_cost INTEGER, -- cout en standing chez le syndicat vendeur (scrape wiki SynOfferBox) — plat/rep
  -- Libelle du filtre IN-GAME de la console d'arcanes (wiki Module:Arcane/data, champ Type) :
  -- 'Warframe','Operator','Amp','Tektolyst Artifacts','Primary','Secondary','Melee','Kitgun',
  -- 'Zaw','Bow','Shotgun'. NULL = l'arcane n'existe PAS dans la console du jeu (7 arcanes de
  -- Trial heritees + 4 doublons d'homonyme WFCD) => masquee par l'onglet Arcanes. Seule source
  -- fiable pour ca : ni DE ni WFCD ne portent ce decoupage (ni les 5 Tektolyst Zid-An). Voir
  -- src/arcane-cats.mjs et docs/features.md.
  game_type   TEXT
);
CREATE INDEX IF NOT EXISTS idx_arcane_name ON arcane(name);

-- Ressources de craft (onglet Acquisition). Comme arcane : catalogue partage reconstruit
-- a chaque enrich (source WFCD Resources.json), sans cle user. drops = JSON
-- [{location,rarity,chance}] (ou farmer la ressource). description = prose WFCD (flavor +
-- ligne « Location: … » pour les ressources sans drop structure : vendeur, mission, event).
CREATE TABLE IF NOT EXISTS resource (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  unique_name TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  type        TEXT,
  image_name  TEXT,
  wiki_url    TEXT,
  description TEXT,
  drops       TEXT,
  farm_locations TEXT
);
CREATE INDEX IF NOT EXISTS idx_resource_name ON resource(name);

-- Cosmétiques (onglet Acquisition → Cosmetics) : skins/attachements de Warframe + tenues/visages/
-- accessoires d'Operator/Drifter. Catalogue reconstruit à chaque enrich (source unique :
-- Module:Cosmetics/data/* du wiki, cf. src/cosmetics.mjs). kind = une des 13 clés
-- COSMETIC_KINDS ; slot = sous-catégorie (Part d'armure Chest/Leg/…, ou type de vêtement
-- Operator) quand pertinent ; target = nom de Warframe (skins/casques/auxiliaires liés à une
-- frame), 'operator'/'drifter'/'both' (Operator/Drifter) ou 'universal' (attachement équipable
-- sur n'importe quelle Warframe) ; acquisition_method = clé ACQUISITION_METHODS,
-- acquisition_note = prose wiki si disponible.
-- Possession par utilisateur ajoutée (2026-08-30, table user_cosmetic ci-dessous, cf. bullet
-- Cosmetics) : id est désormais RÉFÉRENCÉ par une donnée utilisateur → l'enrich DOIT upserter
-- par unique_name (comme mod/arcane), JAMAIS DELETE FROM cosmetic + réinsertion (qui
-- réattribue les rowids et viderait silencieusement la collection de tous les utilisateurs,
-- cf. CLAUDE.md « Enrich »). N'est plus une table purement catalogue comme resource/modular_part.
CREATE TABLE IF NOT EXISTS cosmetic (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  unique_name        TEXT UNIQUE NOT NULL,
  name               TEXT NOT NULL,
  kind               TEXT NOT NULL,
  slot               TEXT,
  target             TEXT,
  acquisition_method TEXT,
  acquisition_note   TEXT,
  description        TEXT,
  image_name         TEXT,
  wiki_url           TEXT,
  introduced         TEXT
);
CREATE INDEX IF NOT EXISTS idx_cosmetic_kind ON cosmetic(kind);
CREATE INDEX IF NOT EXISTS idx_cosmetic_name ON cosmetic(name);

-- Versions du jeu
CREATE TABLE IF NOT EXISTS game_version (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT,
  major   INTEGER DEFAULT 0,
  minor   INTEGER DEFAULT 0,
  patch   INTEGER DEFAULT 0,
  name    TEXT NOT NULL,
  date    TEXT,
  url     TEXT
);
CREATE INDEX IF NOT EXISTS idx_version_date ON game_version(date);

-- Possession par utilisateur
CREATE TABLE IF NOT EXISTS user_item (
  user_id INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES item(id) ON DELETE CASCADE,
  owned   INTEGER NOT NULL DEFAULT 0,
  notes   TEXT DEFAULT '',
  incarnon INTEGER NOT NULL DEFAULT 0,
  incarnon_owned INTEGER NOT NULL DEFAULT 0,
  kuva_bonus_element TEXT,
  kuva_bonus_pct     INTEGER,
  is_new  INTEGER NOT NULL DEFAULT 0, -- badge "new" (2026-09-11, demandé) : posé quand un import
                                      -- fait passer owned false->true, efface au CLIC sur la carte
                                      -- seulement (plus au scroll depuis 2026-09-15), cf. PUT /api/items/seen.
  PRIMARY KEY (user_id, item_id)
);

-- Possession de MODS par utilisateur (onglet « Mods » : collection triable par catégorie).
-- Trois états : ligne absente = manquant ; owned=1,maxed=0 = possédé non maxé ; maxed=1 = maxé.
-- Catalogue de mods (table mod) reconstruit à l'enrich → clé étrangère ON DELETE CASCADE.
CREATE TABLE IF NOT EXISTS user_mod (
  user_id INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  mod_id  INTEGER NOT NULL REFERENCES mod(id) ON DELETE CASCADE,
  owned   INTEGER NOT NULL DEFAULT 1,
  maxed   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, mod_id)
);

-- Possession d'ARCANES par utilisateur (onglet « Arcanes »). Contrairement aux mods (3 états),
-- l'onglet suit le VRAI RANG comme la console d'arcanes du jeu : ligne absente = pas collectee ;
-- ligne presente = collectee, rank = rang courant (0..arcane.max_rank, 3 ou 5 selon l'arcane).
-- « Upgraded » (compteur du jeu) = rank >= arcane.max_rank ; pas de colonne derivee, ca se calcule.
-- La table arcane est un catalogue partage UPSERTE a l'enrich (jamais DELETE + reinsertion, ses
-- id sont references par config.arcane_loadout) => le CASCADE ne se declenche que sur une arcane
-- reellement disparue de WFCD.
CREATE TABLE IF NOT EXISTS user_arcane (
  user_id   INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  arcane_id INTEGER NOT NULL REFERENCES arcane(id) ON DELETE CASCADE,
  rank      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, arcane_id)
);

-- Possession de COSMÉTIQUES par utilisateur (onglet Acquisition → Cosmetics). Un seul état à
-- suivre (contrairement à user_mod owned/maxed) → présence de ligne = possédé, comme
-- user_duviri_marker. cosmetic.id est upserté par unique_name (cf. commentaire de la table
-- cosmetic ci-dessus) donc la FK CASCADE ne se déclenche que sur un cosmétique réellement
-- disparu du catalogue wiki, jamais sur un simple ré-import.
CREATE TABLE IF NOT EXISTS user_cosmetic (
  user_id     INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  cosmetic_id INTEGER NOT NULL REFERENCES cosmetic(id) ON DELETE CASCADE,
  is_new      INTEGER NOT NULL DEFAULT 0, -- badge "new" (2026-09-11), même mécanique que user_item.is_new
  PRIMARY KEY (user_id, cosmetic_id)
);

-- Prime Resurgence (2026-08-31) : cases à cocher pour les items de la rotation SANS catalogue
-- (ship decos/bundles jamais modélisés dans item/cosmetic -- Noggles, sets d'armure de pack...).
-- Pas de FK vers une table catalogue (il n'y en a pas pour ces objets) : item_key = dernier
-- segment du chemin Manifest DE (ex. "RevenantPrimeBobbleHead", stable pour la durée d'une
-- rotation), présence de ligne = possédé, même patron que user_cosmetic/user_duviri_marker.
CREATE TABLE IF NOT EXISTS user_resurgence_item (
  user_id  INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  PRIMARY KEY (user_id, item_key)
);

-- Glyphs (icônes de profil) — onglet Acquisition → Glyphs & Honoria (2026-08-31, demandé). Source
-- WFCD Glyphs.json, filtrée aux catégories "du jeu" (cf. GLYPH_ORDER, src/glyphs.mjs — même liste
-- déjà utilisée par le picker d'avatar de profil (/api/avatars), catalogue de COLLECTION séparé,
-- rôle différent : choisir son avatar vs suivre ce qu'on a débloqué). Upserté par unique_name
-- (jamais DELETE + réinsertion une fois référencé par user_glyph, cf. règle Enrich/CLAUDE.md).
CREATE TABLE IF NOT EXISTS glyph (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  unique_name TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  category    TEXT,
  image_name  TEXT
);
CREATE INDEX IF NOT EXISTS idx_glyph_category ON glyph(category);

-- Honoria (titres cosmétiques préfixe/suffixe affichés sur le profil, cf.
-- wiki.warframe.com/w/Honoria) — onglet Acquisition → Glyphs & Honoria. Aucun identifiant DE
-- stable (un titre n'est pas un item catalogué) → unique_name SYNTHÉTIQUE dérivé du nom
-- (/Lotus/Synthetic/Honorific/<Slug>, même convention que Beast Claws/Tektolyst/Sigil).
-- position = 'Prefix'/'Suffix'/'Prefix & Suffix' ; category = 1 des 10 sections de la page wiki
-- (Purchase from La Cathédrale, Syndicates, Adversary System…) ; requirement = prose wiki
-- nettoyée (comment l'obtenir).
CREATE TABLE IF NOT EXISTS honorific (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  unique_name TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  position    TEXT,
  category    TEXT,
  requirement TEXT
);
CREATE INDEX IF NOT EXISTS idx_honorific_category ON honorific(category);

-- Possession de GLYPHS/HONORIA par utilisateur — un seul état à suivre (présence de ligne =
-- possédé), même patron que user_cosmetic/user_duviri_marker.
CREATE TABLE IF NOT EXISTS user_glyph (
  user_id  INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  glyph_id INTEGER NOT NULL REFERENCES glyph(id) ON DELETE CASCADE,
  is_new   INTEGER NOT NULL DEFAULT 0, -- badge "new" (2026-09-11), même mécanique que user_item.is_new
  PRIMARY KEY (user_id, glyph_id)
);
CREATE TABLE IF NOT EXISTS user_honorific (
  user_id      INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  honorific_id INTEGER NOT NULL REFERENCES honorific(id) ON DELETE CASCADE,
  is_new       INTEGER NOT NULL DEFAULT 0, -- badge "new" (2026-09-11), même mécanique que user_item.is_new
  PRIMARY KEY (user_id, honorific_id)
);

-- Configurations (loadouts) par utilisateur
CREATE TABLE IF NOT EXISTS config (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_id          INTEGER NOT NULL REFERENCES item(id) ON DELETE CASCADE,
  name             TEXT NOT NULL DEFAULT 'Config A',
  build_version    TEXT,
  notes            TEXT DEFAULT '',
  has_helminth     INTEGER NOT NULL DEFAULT 0,
  helminth_id      INTEGER REFERENCES item(id) ON DELETE SET NULL,
  helminth_ability TEXT,
  helminth_slot    INTEGER, -- index (0..3) de l'aptitude native REMPLACÉE dans item.abilities (choix joueur, pas fixe par frame)
  template_url     TEXT,
  position         INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'in_progress',
  archon_shards    TEXT,
  tags             TEXT,
  incarnon_perks   TEXT,
  share_token      TEXT,
  mod_loadout      TEXT,
  arcane_loadout   TEXT,
  reactor          INTEGER NOT NULL DEFAULT 1, -- Réacteur Orokin (double la capacité) : par build, ON par défaut
  alt_form         INTEGER NOT NULL DEFAULT 0, -- Forme active pour ce build (0=principale, 1=jumelle) — frames à double forme seulement
  -- Helminth de la forme JUMELLE (Sirius & Orion) : un pouvoir subsumé remplace UNE aptitude PHYSIQUE
  -- du frame, mais chaque forme a ses PROPRES aptitudes (cf. item.alt_abilities) donc son propre choix
  -- Helminth — has_helminth/helminth_* ci-dessus restent ceux de la forme PRINCIPALE (alt_form=0).
  alt_has_helminth     INTEGER NOT NULL DEFAULT 0,
  alt_helminth_id      INTEGER REFERENCES item(id) ON DELETE SET NULL,
  alt_helminth_ability TEXT,
  alt_helminth_slot    INTEGER,
  -- Build (mods/arcanes/réacteur) de la forme JUMELLE : un build À PART ENTIÈRE par forme (demandé
  -- par l'utilisateur — mod_loadout/arcane_loadout/reactor ci-dessus restent ceux de la PRINCIPALE).
  alt_mod_loadout      TEXT,
  alt_arcane_loadout   TEXT,
  alt_reactor          INTEGER NOT NULL DEFAULT 1,
  -- Import de build réel (cf. src/build-import.mjs) : is_auto_import pilote le chip informatif,
  -- import_uid (synthétique : ItemId de l'arme + index de Config) dédup un ré-import.
  is_auto_import       INTEGER NOT NULL DEFAULT 0,
  import_uid           TEXT,
  -- Signal « pas retrouvée au dernier scan » (cf. commentaire de migration plus bas) — jamais une
  -- suppression, posé/effacé par reconcileImportedConfigs, ou effacé par l'utilisateur (geste
  -- explicite) s'il veut garder la config comme référence malgré sa disparition en jeu.
  import_missing       INTEGER NOT NULL DEFAULT 0,
  -- Badge « new » (2026-09-11, demandé) : posé sur une config FRAÎCHEMENT CRÉÉE par un import
  -- (jamais sur une simple mise à jour de contenu d'une config existante), effacé quand l'item
  -- porteur est ouvert (cf. PUT /api/configs/seen) — distinct de is_auto_import (qui reste
  -- posé jusqu'à confirmation explicite du contenu, pas juste un coup d'œil).
  is_new                INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_config_user_item ON config(user_id, item_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_config_share_token ON config(share_token) WHERE share_token IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_config_import_uid ON config(user_id, import_uid) WHERE import_uid IS NOT NULL;

-- Helminth : par utilisateur et par Warframe subsumable
CREATE TABLE IF NOT EXISTS user_helminth (
  user_id        INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_id        INTEGER NOT NULL REFERENCES item(id) ON DELETE CASCADE,
  owned          INTEGER NOT NULL DEFAULT 0,
  chosen_ability TEXT,
  PRIMARY KEY (user_id, item_id)
);

-- Capacités Helminth « innées » débloquées par user (Empower, Master's Summons…).
-- Catalogue statique en code (src/helminth-innate.mjs) → pas de FK item ; clé = slug stable.
CREATE TABLE IF NOT EXISTS user_helminth_innate (
  user_id      INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  ability_key  TEXT NOT NULL,
  owned        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, ability_key)
);

-- Tâches (Daily/Weekly/Other) : état par utilisateur. task_id = clé statique du
-- catalogue (cf. src/tasks-catalog.mjs), utilisée aussi pour les sous-tâches.
-- checked_at horodate le dernier cochage : le client le compare au dernier reset
-- (00:00 UTC quotidien / lundi 00:00 UTC hebdo / cycle « period ») pour décocher
-- automatiquement une tâche périmée sans toucher à la base.
CREATE TABLE IF NOT EXISTS user_task (
  user_id    INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  task_id    TEXT NOT NULL,
  checked    INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT,
  hidden     INTEGER NOT NULL DEFAULT 0,
  notify     INTEGER NOT NULL DEFAULT 0,
  position   INTEGER,             -- ordre perso (glisser-déposer) dans la section ; NULL = ordre catalogue par défaut
  PRIMARY KEY (user_id, task_id)
);

-- Tâches personnalisées : créées par l'utilisateur, propres à son compte. Elles
-- s'intègrent au même flux que le catalogue statique (cf. user_task). La clé d'état
-- correspondante dans user_task est « <category>_custom_<id> » : ce préfixe de catégorie
-- fait fonctionner sans modification le reset par scope (LIKE 'daily_%') et le calcul
-- des bornes (startsWith('weekly')). « ref » ancre le cycle des tâches « other » à période.
CREATE TABLE IF NOT EXISTS user_custom_task (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  category   TEXT NOT NULL,
  text       TEXT NOT NULL,
  location   TEXT,
  npc        TEXT,
  info       TEXT,
  period     TEXT,
  ref        TEXT,
  reset_hour INTEGER,          -- catégorie « daily » : heure LOCALE de reset (0..23), NULL = 00:00 UTC (comme la Sortie à heure fixe)
  group_label TEXT,            -- section d'affichage personnalisée (« Vendors », « Syndicates »…), NULL = section de la catégorie
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_custom_task_user ON user_custom_task(user_id);

-- Objectifs (To-Do des prochaines étapes de jeu) : liste personnelle par utilisateur,
-- distincte des tâches récurrentes (user_task). Chaque objectif peut référencer un item
-- du catalogue (lien optionnel, mis à NULL si l'item disparaît) et porte un statut de
-- progression (todo/in_progress/done) + une priorité (0 basse, 1 moyenne, 2 haute).
CREATE TABLE IF NOT EXISTS user_goal (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  notes      TEXT DEFAULT '',
  item_id    INTEGER REFERENCES item(id) ON DELETE SET NULL,
  config_id  INTEGER REFERENCES config(id) ON DELETE SET NULL,
  horizon    TEXT NOT NULL DEFAULT 'mid',
  priority   INTEGER NOT NULL DEFAULT 1,
  status     TEXT NOT NULL DEFAULT 'todo',
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  done_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_goal_user ON user_goal(user_id);

-- Sous-étapes (checklist) d'un objectif. Supprimées en cascade avec leur objectif.
CREATE TABLE IF NOT EXISTS user_goal_step (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id  INTEGER NOT NULL REFERENCES user_goal(id) ON DELETE CASCADE,
  text     TEXT NOT NULL,
  done     INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_goal_step_goal ON user_goal_step(goal_id);

-- Configuration Railjack : une ligne par utilisateur (on ne possède qu'un Railjack).
-- armaments / components / crew / plexus sont stockés en JSON (ensembles fixes du jeu, validés
-- serveur via cleanRailjack — cf. src/railjack.mjs), à l'image de config.archon_shards.
-- plexus = le « build » du Railjack : {mods:{slot:{id,rank,polarity?}}, polarities:{slot:pol}}
-- (même forme que config.mod_loadout, donc mêmes règles de coût/polarité).
CREATE TABLE IF NOT EXISTS user_railjack (
  user_id    INTEGER PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  armaments  TEXT,
  components TEXT,
  crew       TEXT,
  plexus     TEXT,
  updated_at TEXT
);

-- Armements de Railjack : catalogue partagé reconstruit à chaque enrich (comme relic/resource
-- — aucun id n'est référencé par une donnée utilisateur, cf. CLAUDE.md « Enrich » : la config
-- désigne ses armements par {model,house,mk}, jamais par id → DELETE + réinsertion est sûr ici).
-- Une ligne = UNE variante concrète (« Zetki Apoc Mk IV »), source Module:Weapons/data/railjack.
CREATE TABLE IF NOT EXISTS rj_armament (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT UNIQUE NOT NULL,   -- « Zetki Apoc Mk IV », « Apoc Mk I », « Tunguska Cannon »
  family     TEXT NOT NULL,          -- Apoc, Cryophon, Tycho Seeker…
  house      TEXT NOT NULL,          -- Sigma | Lavan | Vidar | Zetki
  mk         TEXT,                   -- I | II | III | IV — NULL pour l'artillerie (pas de palier)
  arm_slot   TEXT NOT NULL,          -- turret | ordnance | artillery
  image_name TEXT,
  wiki_url   TEXT,
  stats      TEXT                    -- JSON {damage:{type:val}, total, crit, critMult, status, fireRate, …}
);
CREATE INDEX IF NOT EXISTS idx_rj_arm_slot ON rj_armament(arm_slot, family);

-- Composants de Railjack : une ligne par (emplacement, maison, MK). Les valeurs sont des
-- FOURCHETTES (l'épave se tire au hasard dans un intervalle) → stats = JSON {stat:{min,max}}.
-- traits = JSON [texte] : les traits uniques que seul le Mk III porte (vide ailleurs).
CREATE TABLE IF NOT EXISTS rj_component (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  comp_slot  TEXT NOT NULL,          -- reactor | engines | shield | plating
  house      TEXT NOT NULL,
  mk         TEXT NOT NULL,          -- I | II | III (pas de Mk IV côté composants)
  stats      TEXT,                   -- JSON {« Duration »:{min,max,unit}, …}
  traits     TEXT,                   -- JSON [texte, …]
  UNIQUE(comp_slot, house, mk)
);

-- Pièces modulaires : catalogue partagé, UPSERT par unique_name à l'enrich (2026-08-31, converti
-- depuis DELETE+réinsertion — cf. règle Enrich, CLAUDE.md : depuis que user_riven.modular_part_id
-- la référence, un DELETE global réattribuerait les rowids et orphelinerait silencieusement les
-- rivens de Kitgun/Zaw de tous les joueurs au prochain ré-import). Sources WFCD : Misc.json
-- (kitgun/amp), Melee.json (zaw), Pets.json (moa). Ce ne sont PAS des items d'arsenal (aucune
-- possession individuelle) : elles servent de catalogue de choix pour assembler un user_modular.
-- part_slot dépend du kind : kitgun→Chamber/Grip/Loader, zaw→Strike/Grip/Link,
-- amp→Prism/Scaffold/Brace, moa→Model/Core/Gyro/Bracket.
CREATE TABLE IF NOT EXISTS modular_part (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  unique_name TEXT UNIQUE NOT NULL,
  kind        TEXT NOT NULL,          -- kitgun | amp | zaw | moa
  part_slot   TEXT NOT NULL,          -- Chamber, Grip, Loader, Strike, Link, Prism, …
  name        TEXT NOT NULL,
  image_name  TEXT,
  mastery_req INTEGER DEFAULT 0,
  wiki_url    TEXT,
  -- Disposition de riven (2026-08-31) : SEULEMENT peuplée sur le composant "primary" du kind
  -- (Chamber pour kitgun, Strike pour zaw — MODULAR_KINDS[kind].primary, src/modular.mjs — vérifié
  -- wiki.warframe.com/w/Riven_Mods : « disposition is tied to the Main Component of the weapon »).
  -- Mêmes champs WFCD que item.base_stats.riven (disposition et omegaAttenuation), capturés par
  -- le même wfcdBaseStats() déjà appelé sur CHAQUE entrée WFCD (kitgun/zaw compris) — juste
  -- jamais câblés ici avant cette date. NULL sur les autres part_slot (Grip/Loader/Link n'ont pas
  -- de riven).
  disposition_tier INTEGER,
  disposition       REAL,
  -- Classification Primary/Secondary du Grip d'un Kitgun (2026-08-31, demandé « ajouter un
  -- emplacement d'arme principale si grip d'arme principale, secondaire si grip d'arme
  -- secondaire ») : SEULEMENT peuplée sur kind='kitgun' ∧ part_slot='Grip'. Vérifié wiki.warframe.
  -- com/w/Kitgun « The Grip … determines whether the weapon is a primary or a secondary type
  -- weapon » — dérivée STRUCTURELLEMENT de unique_name (contient "Primary"/"Secondary", ex.
  -- .../Primary/SUModularPrimarySet1/Handles/... ou .../InfPrimaryHandle/... pour les grips
  -- infestés), jamais une table de noms à la main — cf. kitgunGripClass, src/modular.mjs.
  -- NULL sur les autres kind/part_slot.
  grip_class TEXT,
  -- Stats de combat (2026-08-31, demandé « recap des stats pour les Kitguns et Zaw... avec les
  -- stats qui changent selon les mods ») : SOURCE = Module:Modular/data (wiki, meme module Lua que
  -- disposition_tier/disposition ci-dessus), parsee via luaparse a l'enrich, JAMAIS a la requete.
  -- JSON, forme selon kind/part_slot : Chamber (kitgun) = {secondary:{...},primary:{...}} (les 2
  -- versions du meme Chamber physique, verifie DIFFERENTES sur le vrai jeu - Catchmoon change meme
  -- de Trigger Semi-Auto/Auto selon le Grip choisi) ; Loader (kitgun) = deltas crit/status/palier
  -- magasin/reload (IDENTIQUES entre Primary et Secondary, verifie sur les 20 loaders reels) ;
  -- Strike/Grip (zaw) = stats fixes + bonus par Grip. NULL sur toute autre pièce (Grip de kitgun,
  -- Link de zaw sans contribution stat, amp/moa/hound non couverts par cette passe).
  combat_stats TEXT
);
CREATE INDEX IF NOT EXISTS idx_modular_part_kind ON modular_part(kind, part_slot);

-- Armes/compagnons modulaires assemblés par l'utilisateur (kitgun/amp/zaw/moa). La POSSESSION
-- est implicite (la ligne existe = l'objet est assemblé) : pas de table de possession comme
-- user_item. parts = JSON {part_slot: unique_name}, validé serveur contre modular_part
-- (cf. cleanModularParts). Les builds vivent dans user_modular_config.
CREATE TABLE IF NOT EXISTS user_modular (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  name       TEXT NOT NULL,
  parts      TEXT,                    -- JSON {part_slot: unique_name}
  notes      TEXT DEFAULT '',
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  import_uid TEXT, -- identifiant DE (ItemId de l'instance) quand assemblé depuis un import
                    -- d'inventaire (cf. routes/account.mjs /import/inventory) — même patron que
                    -- user_riven.import_uid, NULL pour tout modulaire créé à la main
  -- Même chip/geste que config.is_auto_import/user_loadout.is_auto_import (2026-09-06, demandé
  -- « exactement le même fonctionnement que pour les autres items ») : posé à 1 par l'import
  -- d'inventaire, jamais remis à 0 automatiquement — seul PUT /api/modular/:id/auto-import (clic
  -- explicite « Mark as reviewed ») l'efface.
  is_auto_import INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_user_modular_user ON user_modular(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_modular_import_uid ON user_modular(user_id, import_uid);

-- Builds d'un modulaire : même grammaire que config (statut/version/role/template/build
-- gaps) mais SANS helminth/shards/incarnon (inapplicables aux modulaires). Cascade avec le
-- modulaire parent et avec le compte.
CREATE TABLE IF NOT EXISTS user_modular_config (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  modular_id    INTEGER NOT NULL REFERENCES user_modular(id) ON DELETE CASCADE,
  name          TEXT NOT NULL DEFAULT 'Config A',
  build_version TEXT,
  notes         TEXT DEFAULT '',
  template_url  TEXT,
  position      INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'in_progress',
  tags          TEXT,
  share_token   TEXT,
  mod_loadout   TEXT,
  arcane_loadout TEXT,
  reactor       INTEGER NOT NULL DEFAULT 1,
  import_uid    TEXT, -- dédup import d'inventaire (2026-09-06, oid de l'assemblage + index de config),
                      -- même patron que config.import_uid/user_modular.import_uid — NULL pour tout
                      -- build créé à la main
  is_auto_import INTEGER NOT NULL DEFAULT 0, -- même chip/geste que config.is_auto_import, cf.
                                             -- commentaire sur user_modular.is_auto_import
  import_missing INTEGER NOT NULL DEFAULT 0, -- même signal que config.import_missing (cf. sa migration)
  is_new         INTEGER NOT NULL DEFAULT 0 -- même badge « new » que config.is_new
);
CREATE INDEX IF NOT EXISTS idx_user_modular_config ON user_modular_config(user_id, modular_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_modular_config_share ON user_modular_config(share_token) WHERE share_token IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_modular_config_import_uid ON user_modular_config(user_id, import_uid) WHERE import_uid IS NOT NULL;

-- Loadouts (presets d'arsenal façon in-game) : un preset nommé par utilisateur regroupant une
-- Warframe + ses armes + son compagnon (+ Archwing/Arch-Gun/Arch-Melee). slots = JSON
-- {key:{item_id,config_id}} validé serveur contre item (slot/category/type) + possession + propriété
-- de la config (cf. cleanLoadoutSlots). Référence des objets EXISTANTS (aucune possession propre) ;
-- la liaison build par slot reproduit la mémoire de Config A/B/C du jeu. icon NULL → portrait Warframe.
CREATE TABLE IF NOT EXISTS user_loadout (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  icon       TEXT,
  slots      TEXT,
  notes      TEXT DEFAULT '',
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  -- 'warframe' (défaut, banque Arsenal+Operator existante) | 'vehicle' (Archwing/Necramech, cf.
  -- VEHICLE_LOADOUT_SLOTS src/loadout.mjs) — 2026-09-04, import des loadouts nommés du jeu.
  kind          TEXT NOT NULL DEFAULT 'warframe',
  is_auto_import INTEGER NOT NULL DEFAULT 0,
  import_uid     TEXT,
  -- Lien PERMANENT (2026-09-06, demandé) d'un loadout 'combined' vers un loadout 'warframe'/
  -- 'vehicle' source : quand posé, les slots de CETTE moitié ne sont plus lus depuis la colonne
  -- slots ci-dessus (qui peut y rester stale) mais résolus EN DIRECT depuis l'état ACTUEL du
  -- loadout source à chaque lecture (cf. resolveLoadout, server.mjs) — remplace l'ex-copie
  -- ponctuelle. NULL sur tout loadout non-combined (jamais lu par resolveLoadout dans ce cas).
  link_warframe_id INTEGER REFERENCES user_loadout(id) ON DELETE SET NULL,
  link_vehicle_id  INTEGER REFERENCES user_loadout(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_user_loadout_user ON user_loadout(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_loadout_import_uid ON user_loadout(user_id, import_uid) WHERE import_uid IS NOT NULL;

-- Préférences de Fissures Void, PAR NŒUD (SolNode…/CrewBattleNode…) : les instances de
-- fissure rotent (~1-4 h) mais le nœud est stable, donc favori/masqué/tags s'y ancrent.
-- Ligne absente = neutre (ni favori, ni masqué, sans tag).
CREATE TABLE IF NOT EXISTS user_fissure_pref (
  user_id     INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  node        TEXT NOT NULL,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  is_hidden   INTEGER NOT NULL DEFAULT 0,
  tags        TEXT,
  PRIMARY KEY (user_id, node)
);

-- Regles d'alerte de bounties (onglet Alerts, sous-onglet dedie "Bounty Alerts", 2026-09-13,
-- demande) : le joueur decrit un filtre (zone/type de mission/objectif secondaire/palier minimum)
-- et l'app toast+badge des que le cycle de bounties EN COURS (Chrysalith/Sanctum Anatomica/
-- Hollvania, cf. getBounties server.mjs) contient un palier qui matche. Le MATCH lui-meme est
-- calcule COTE CLIENT (public/js/bounty-alerts.mjs, module PUR testable) contre le payload deja
-- public /api/bounties -- cette table ne porte que les regles, meme principe que user_fissure_pref
-- pour les favoris de noeud (le serveur ne recalcule jamais qui matche).
CREATE TABLE IF NOT EXISTS user_bounty_alert (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  label        TEXT NOT NULL DEFAULT '',
  -- Cle de zone (ZarimanSyndicate/EntratiLabSyndicate/HexSyndicate, cf. BOUNTY_ZONES server.mjs)
  -- ou NULL = toute zone.
  hub          TEXT,
  -- Sous-chaine recherchee (insensible casse) dans le type de mission du palier -- ou le nom du
  -- noeud pour les quelques paliers Hollvania dont missionType est null (cf. tierMissionTypeText,
  -- meme repli que BOUNTY_NO_MT/bountyTierRow). NULL = tout type.
  mission_type TEXT,
  -- Sous-chaine recherchee dans l'objectif secondaire (le texte de challenge affiche par palier).
  -- NULL = tout objectif.
  objective    TEXT,
  -- Palier minimum requis (numerotation croissante deja affichee par zone). NULL = aucun plancher.
  min_tier     INTEGER,
  -- Selection globale avec exclusion (2026-09-14, demande "possible de faire une selection
  -- globale avec exclusion pour les bounties") : listes JSON de valeurs a EXCLURE, consultees
  -- UNIQUEMENT quand le champ specifique correspondant est NULL ("Any") -- mutuellement
  -- exclusif avec mission_type/objective, jamais les deux poses en meme temps (serveur les vide
  -- l'un l'autre a l'ecriture, cf. routes/bounty-alerts.mjs). "Any mission style sauf Void
  -- Cascade/Flood" = mission_type=NULL + mission_type_exclude=["Void Cascade","Void Flood"].
  mission_type_exclude TEXT,
  objective_exclude    TEXT,
  -- Meme principe applique au palier minimum (2026-09-15, demande "exclude plusieurs elements de
  -- la meme categorie, seulement pour les 3 dernieres colonnes" -- Mission style/Objective/Minimum
  -- mob level, le hub reste exclu de ce mecanisme) : liste JSON de paliers (1..7) a EXCLURE,
  -- consultee UNIQUEMENT quand min_tier est NULL ("Any level"). Semantique DIFFERENTE de
  -- mission_type/objective (une sous-chaine) -- min_tier reste un SEUIL (">= N"), l'exclusion une
  -- liste de valeurs EXACTES a ecarter, jamais un simple inverse de seuil.
  min_tier_exclude TEXT,
  enabled      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_bounty_alert_user ON user_bounty_alert(user_id);

-- Collection Duviri (onglet Duviri : map interactive). Une ligne = un point d'intérêt COCHÉ
-- (fragment, somachord, tablette Zariman) ; ligne absente = pas encore ramassé. La clé est la
-- clé STABLE du marqueur (categorie:id-wiki, cf. src/duviri-map.mjs), PAS un rowid : le
-- catalogue de la carte vit dans meta.duviri_map et se reconstruit entièrement à chaque
-- enrich, donc rien de numérique ne doit être référencé ici.
CREATE TABLE IF NOT EXISTS user_duviri_marker (
  user_id    INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  marker_key TEXT NOT NULL,
  found_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, marker_key)
);

-- Rivens de l'utilisateur (onglet Rivens : inventaire + grading). Un riven n'est PAS un mod du
-- catalogue (stats aléatoires par-roll, non cataloguables) → table dédiée, aucun lien vers mod.
-- riven_type = clé du mod randomisé (LotusRifleRandomModRare…) = SOURCE DE VÉRITÉ du calcul de
-- grade (public/js/riven-grade.mjs). item_id = arme d'arsenal liée (disposition dérivée de
-- item.base_stats.riven) ; modular_part_id (2026-08-31) = pièce PRINCIPALE d'un Kitgun/Zaw liée
-- (Chamber/Strike, disposition dérivée de modular_part.disposition — même mécanique qu'item_id,
-- « s'adapte à la chamber/strike » demandé explicitement, cf. docs/build-creator.md) ; NULL les
-- deux pour un riven saisi hors catalogue, auquel cas la colonne disposition porte la valeur.
-- stats = JSON [{tag,value,curse}] où value = la valeur AFFICHÉE en jeu (pourcentage ou plat selon
-- TAG_META).
CREATE TABLE IF NOT EXISTS user_riven (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_id     INTEGER REFERENCES item(id) ON DELETE SET NULL,
  modular_part_id INTEGER REFERENCES modular_part(id) ON DELETE SET NULL,
  riven_type  TEXT NOT NULL,
  weapon_name TEXT,
  riven_name  TEXT,
  stats       TEXT NOT NULL,
  disposition REAL,
  polarity    TEXT,
  mastery_req INTEGER,
  rerolls     INTEGER NOT NULL DEFAULT 0,
  rank        INTEGER NOT NULL DEFAULT 8,
  notes       TEXT DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  import_uid  TEXT, -- identifiant DE (ItemId de l'instance) quand ce riven vient d'un import
                    -- d'inventaire (cf. routes/account.mjs /import/inventory) : évite de le
                    -- réimporter en double si le même fichier est réimporté plus tard. NULL pour
                    -- tout riven saisi à la main/OCR.
  riven_family TEXT -- clé d'une FAMILLE de riven partagée (2026-09-08, ex. 'hek' = Hek/Vaykor
                    -- Hek/Kuva Hek, cf. public/js/riven-families.mjs) : certaines variantes d'un
                    -- même design d'arme acceptent littéralement le MÊME riven mod, avec une
                    -- disposition qui varie selon la variante réellement équipée dans le rack d'un
                    -- build. Mutuellement exclusif avec item_id/modular_part_id (les 3 restent NULL
                    -- pour un riven hors-catalogue au nom libre) ; jamais un id catalogue précis.
);
CREATE INDEX IF NOT EXISTS idx_user_riven_user ON user_riven(user_id);
-- NULL n'entre jamais en collision avec lui-même dans un index UNIQUE SQLite : un riven saisi à
-- la main (import_uid NULL) ne bloque jamais un autre riven à la main.
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_riven_import_uid ON user_riven(user_id, import_uid);

-- Stats CIBLES (« godroll ») par arme : ce que l'utilisateur VEUT rouler dessus. Sert à afficher
-- le roll idéal théorique (godroll de riven-grade.mjs) et à juger si un riven possédé matche.
-- desired = JSON {buffs:[tag,…], curses:[tag,…]}. Clé (user, arme d'arsenal).
CREATE TABLE IF NOT EXISTS user_riven_target (
  user_id INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES item(id) ON DELETE CASCADE,
  desired TEXT,
  notes   TEXT DEFAULT '',
  PRIMARY KEY (user_id, item_id)
);

-- Recommandations "best attributes" par arme (mandatory/optional/best-bad-curse), catalogue PUR
-- (comme relic/modular_part : DELETE+réinsertion OK à l'enrich, aucun id référencé par
-- user_riven — la jointure se fait par NOM normalisé, jamais par id). Source = Google Sheet
-- communautaire "good rolls for selling" (44bananas#9024 & Xennethkeisere#0717), la même que credite AlecaFrame pour son
-- panneau "Best attributes". weapon_key = nom d'arme normalisé (cf. normalizeWeaponName,
-- public/js/riven-meta.mjs) — sert AUSSI aux rivens modulaires/hors-catalogue (weapon_name libre,
-- pas d'item_id), pas seulement au catalogue item.
CREATE TABLE IF NOT EXISTS riven_weapon_meta (
  weapon_key TEXT PRIMARY KEY,
  combos     TEXT NOT NULL,
  bad_curses TEXT NOT NULL,
  notes      TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
`;

// Migration douce depuis une base v1 (mono-utilisateur) : les tables de données qui changent de
// forme sont supprimées AVANT que SCHEMA ne (re)crée la version v2 (`getDb`, cf. `migrateEarly`
// ci-dessous) — sur une base v1 existante, `CREATE TABLE IF NOT EXISTS` est un no-op tant que la
// vieille table (sans `user_id`) est encore là ; il faut la DROP d'abord pour que SCHEMA la
// recrée dans la bonne forme ce même boot.
function migrateEarly(db) {
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const exists = (t) => db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(t);
  for (const t of ['user_item', 'config', 'user_helminth']) {
    if (exists(t) && !cols(t).includes('user_id')) db.exec(`DROP TABLE ${t};`);
  }
}

// Reste des migrations incrémentales (ALTER TABLE ADD COLUMN, index, recréations de table) —
// tourne APRÈS `SCHEMA` (`getDb`, 2026-09-15, bug réel corrigé : cf. commentaire sur `getDb` plus
// bas) pour que `exists(t)` voie les tables déjà créées sur une base VRAIMENT fraîche. Chaque étape
// reste néanmoins gardée par `exists`/`cols` — sur une base fraîche, `SCHEMA` a déjà posé la forme
// COURANTE de chaque table (colonnes récentes comprises quand elles y ont été intégrées), donc la
// plupart de ces gardes sont simplement fausses et ne font rien ; sur une base existante en cours
// de mise à niveau, elles continuent de s'appliquer exactement comme avant.
function migrate(db) {
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const exists = (t) => db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(t);
  if (exists('item') && !cols('item').includes('abilities')) db.exec('ALTER TABLE item ADD COLUMN abilities TEXT;');
  // Données d'acquisition (composants, drops, coût de craft) par item — onglet Acquisition.
  if (exists('item') && !cols('item').includes('acquisition')) db.exec('ALTER TABLE item ADD COLUMN acquisition TEXT;');
  // Statut « vaulted » d'un Prime (Prime Vault) — badge dans l'onglet Acquisition.
  if (exists('item') && !cols('item').includes('is_vaulted')) db.exec('ALTER TABLE item ADD COLUMN is_vaulted INTEGER NOT NULL DEFAULT 0;');
  // Statut de build par config : 'in_progress' (par défaut) ou 'done'.
  if (exists('config') && !cols('config').includes('status')) db.exec("ALTER TABLE config ADD COLUMN status TEXT NOT NULL DEFAULT 'in_progress';");
  // Archon Shards par config (Warframes uniquement) : JSON [{c:couleur,t:0|1}|null,…] (max 5 slots).
  if (exists('config') && !cols('config').includes('archon_shards')) db.exec('ALTER TABLE config ADD COLUMN archon_shards TEXT;');
  // Tags de complétude d'un build (JSON [clé,…]) : Mod Prime manquant, Arcane manquant, Mod/Arcane non maxé.
  if (exists('config') && !cols('config').includes('tags')) db.exec('ALTER TABLE config ADD COLUMN tags TEXT;');
  if (exists('app_user') && !cols('app_user').includes('is_admin')) db.exec('ALTER TABLE app_user ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;');
  // Icône de profil : image_name d'une Warframe de base choisie par l'utilisateur (nullable).
  if (exists('app_user') && !cols('app_user').includes('avatar')) db.exec('ALTER TABLE app_user ADD COLUMN avatar TEXT;');
  // Profil public : 1 = consultable en lecture seule par les autres utilisateurs (onglet Players).
  if (exists('app_user') && !cols('app_user').includes('is_public')) db.exec('ALTER TABLE app_user ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0;');
  // Compte invité : 1 tant que non « claimé » (pas encore d'identifiants). Cf. src/auth.mjs.
  if (exists('app_user') && !cols('app_user').includes('is_guest')) db.exec('ALTER TABLE app_user ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0;');
  // Dernière activité de session : purge des invités inactifs sans données (cf. purgeStaleGuests).
  if (exists('session') && !cols('session').includes('last_seen')) db.exec('ALTER TABLE session ADD COLUMN last_seen TEXT;');
  // Objectifs : horizon temporel (short/mid/long) et lien optionnel vers une config.
  // ADD COLUMN avec REFERENCES exige un défaut NULL (config_id l'est) ; OK avec FK ON.
  if (exists('user_goal') && !cols('user_goal').includes('horizon')) db.exec("ALTER TABLE user_goal ADD COLUMN horizon TEXT NOT NULL DEFAULT 'mid';");
  if (exists('user_goal') && !cols('user_goal').includes('config_id')) db.exec('ALTER TABLE user_goal ADD COLUMN config_id INTEGER REFERENCES config(id) ON DELETE SET NULL;');
  // Mods sans drop : note d'acquisition (section « Acquisition » du wiki, texte nettoyé).
  if (exists('mod') && !cols('mod').includes('acquisition_note')) db.exec('ALTER TABLE mod ADD COLUMN acquisition_note TEXT;');
  // Contenu d'une relique (forme Intact) : ce qu'elle donne une fois ouverte (onglet Acquisition).
  if (exists('relic') && !cols('relic').includes('rewards')) db.exec('ALTER TABLE relic ADD COLUMN rewards TEXT;');
  // Items : note d'acquisition curée (corrige les données WFCD lacunaires, ex. Kullervo/Duviri).
  if (exists('item') && !cols('item').includes('acquisition_note')) db.exec('ALTER TABLE item ADD COLUMN acquisition_note TEXT;');
  // Incarnon : arme à Incarnon Genesis (installable sur une arme classique). Catalogue partagé.
  // is_incarnon=1 si une page wiki « <Arme> Incarnon Genesis » existe (exclut les Incarnon innés).
  // incarnon_perks = JSON [{tier:'EVO1',options:['Incarnon Form']},…] (choix de perks par palier).
  if (exists('item') && !cols('item').includes('is_incarnon')) db.exec('ALTER TABLE item ADD COLUMN is_incarnon INTEGER NOT NULL DEFAULT 0;');
  if (exists('item') && !cols('item').includes('incarnon_perks')) db.exec('ALTER TABLE item ADD COLUMN incarnon_perks TEXT;');
  // Incarnon INNÉ (1) vs GENESIS (0) : change le vocabulaire UI (« unlocked » vs « installed »).
  if (exists('item') && !cols('item').includes('incarnon_innate')) db.exec('ALTER TABLE item ADD COLUMN incarnon_innate INTEGER NOT NULL DEFAULT 0;');
  // Traits/passifs innés d'une arme (2026-09-05) — cf. commentaire du SCHEMA plus haut.
  if (exists('item') && !cols('item').includes('weapon_passive')) db.exec('ALTER TABLE item ADD COLUMN weapon_passive TEXT;');
  if (exists('item') && !cols('item').includes('warframe_passive')) db.exec('ALTER TABLE item ADD COLUMN warframe_passive TEXT;');
  // Possession : Incarnon Genesis débloqué/installé sur cette arme (par compte, partagé entre variantes en jeu mais suivi par item ici).
  if (exists('user_item') && !cols('user_item').includes('incarnon')) db.exec('ALTER TABLE user_item ADD COLUMN incarnon INTEGER NOT NULL DEFAULT 0;');
  // Adaptateur EN POCHE (Circuit Steel Path / marché) mais pas forcément installé — distinct
  // d'`incarnon` (installé). Sans ça, un adaptateur farmé-mais-pas-encore-posé ne se distingue
  // pas de « jamais obtenu » : la tuile Circuit (annotateCircuitOwnership) ne peut pas dire
  // « inutile de refarm cette semaine », et le bandeau Incarnon Genesis n'a qu'un seul état
  // possédé/pas alors que le jeu en a deux (obtenu → installé). `incarnon=1` implique
  // `incarnon_owned=1` (on n'installe pas ce qu'on n'a pas) — appliqué côté route, pas ici.
  if (exists('user_item') && !cols('user_item').includes('incarnon_owned')) db.exec('ALTER TABLE user_item ADD COLUMN incarnon_owned INTEGER NOT NULL DEFAULT 0;');
  // Perks Incarnon choisis par config : JSON {EVO1:'Incarnon Form',EVO2:'…',…} (armes Incarnon uniquement).
  if (exists('config') && !cols('config').includes('incarnon_perks')) db.exec('ALTER TABLE config ADD COLUMN incarnon_perks TEXT;');
  // Partage de build : jeton de lien permanent par config (NULL = non partagé). Index unique partiel.
  if (exists('config') && !cols('config').includes('share_token')) {
    db.exec('ALTER TABLE config ADD COLUMN share_token TEXT;');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_config_share_token ON config(share_token) WHERE share_token IS NOT NULL;');
  }
  if (exists('user_modular_config') && !cols('user_modular_config').includes('share_token')) {
    db.exec('ALTER TABLE user_modular_config ADD COLUMN share_token TEXT;');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_modular_config_share ON user_modular_config(share_token) WHERE share_token IS NOT NULL;');
  }
  // Build favori : épinglé sur la page d'accueil (Home). Symétrique pour configs d'item et de modulaire.
  if (exists('config') && !cols('config').includes('is_favorite')) db.exec('ALTER TABLE config ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;');
  if (exists('user_modular_config') && !cols('user_modular_config').includes('is_favorite')) db.exec('ALTER TABLE user_modular_config ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;');
  // Rang maximal réel par mod (WFCD fusionLimit) — utilisé par la simulation de capacité de build.
  if (exists('mod') && !cols('mod').includes('fusion_limit')) db.exec('ALTER TABLE mod ADD COLUMN fusion_limit INTEGER;');
  // Coût de base (rang 0) d'un mod (WFCD baseDrain) — nécessaire au calcul de coût par rang.
  if (exists('mod') && !cols('mod').includes('base_drain')) db.exec('ALTER TABLE mod ADD COLUMN base_drain INTEGER;');
  // Rang maximal réel par arcane (dérivé de levelStats.length-1 à l'enrich).
  if (exists('arcane') && !cols('arcane').includes('max_rank')) db.exec('ALTER TABLE arcane ADD COLUMN max_rank INTEGER;');
  // Effet au rang max d'un mod (dernier palier de WFCD levelStats) — texte de la carte composite
  // du build creator (la `description` WFCD est souvent vide pour les mods à stats).
  if (exists('mod') && !cols('mod').includes('max_stats')) db.exec('ALTER TABLE mod ADD COLUMN max_stats TEXT;');
  // Effet du mod PAR RANG (levelStats complet, index = rang) : le rang d'un mod est editable dans
  // le build creator, le readout de stats doit suivre. NULL sur base non re-enrichie => repli
  // silencieux sur max_stats (comportement d'avant : effet au rang max quel que soit le rang).
  if (exists('mod') && !cols('mod').includes('level_stats')) db.exec('ALTER TABLE mod ADD COLUMN level_stats TEXT;');
  // Build creator : mods + arcanes choisis par config, JSON {slot:{mod_id|arcane_id,rank,polarity?}}.
  if (exists('config') && !cols('config').includes('mod_loadout')) db.exec('ALTER TABLE config ADD COLUMN mod_loadout TEXT;');
  if (exists('config') && !cols('config').includes('arcane_loadout')) db.exec('ALTER TABLE config ADD COLUMN arcane_loadout TEXT;');
  if (exists('user_modular_config') && !cols('user_modular_config').includes('mod_loadout')) db.exec('ALTER TABLE user_modular_config ADD COLUMN mod_loadout TEXT;');
  if (exists('user_modular_config') && !cols('user_modular_config').includes('arcane_loadout')) db.exec('ALTER TABLE user_modular_config ADD COLUMN arcane_loadout TEXT;');
  // Réacteur Orokin par build (ex-pref viewer globale) : affiché read-only côté vue publique.
  if (exists('config') && !cols('config').includes('reactor')) db.exec('ALTER TABLE config ADD COLUMN reactor INTEGER NOT NULL DEFAULT 1;');
  if (exists('user_modular_config') && !cols('user_modular_config').includes('reactor')) db.exec('ALTER TABLE user_modular_config ADD COLUMN reactor INTEGER NOT NULL DEFAULT 1;');
  // Polarités natives (non-forma) d'une arme/Warframe (WFCD polarities/exilusPolarity) — permet au
  // build creator de pré-remplir les slots s1..s8/exilus avec la vraie polarité de départ de l'objet.
  if (exists('item') && !cols('item').includes('polarities')) db.exec('ALTER TABLE item ADD COLUMN polarities TEXT;');
  if (exists('item') && !cols('item').includes('exilus_polarity')) db.exec('ALTER TABLE item ADD COLUMN exilus_polarity TEXT;');
  // Stats de base rang 30 (WFCD) — panneau de stats de build en direct (public/js/buildstats.mjs).
  if (exists('item') && !cols('item').includes('base_stats')) db.exec('ALTER TABLE item ADD COLUMN base_stats TEXT;');
  // Excalibur Umbra n'est pas subsumable en jeu (exception hardcodée DE).
  if (exists('item')) db.prepare("UPDATE item SET is_subsumable=0, subsumed_ability=NULL WHERE unique_name LIKE '%ExcaliburUmbra%'").run();
  // Mods de set (Vigilante, Hawk...) : groupe WFCD `modSet`, nombre de pièces + bonus par palier.
  if (exists('mod') && !cols('mod').includes('set_uid')) db.exec('ALTER TABLE mod ADD COLUMN set_uid TEXT;');
  if (exists('mod') && !cols('mod').includes('set_name')) db.exec('ALTER TABLE mod ADD COLUMN set_name TEXT;');
  if (exists('mod') && !cols('mod').includes('set_count')) db.exec('ALTER TABLE mod ADD COLUMN set_count INTEGER;');
  if (exists('mod') && !cols('mod').includes('set_bonus')) db.exec('ALTER TABLE mod ADD COLUMN set_bonus TEXT;');
  // Bonus Valence Kuva/Tenet/Coda : type de dégât + magnitude (0-60%), propriété de l'arme
  // possédée (pas d'un build) — cf. src/mod-compat.mjs isKuvaTenetCoda/KUVA_BONUS_ELEMENTS.
  if (exists('user_item') && !cols('user_item').includes('kuva_bonus_element')) db.exec('ALTER TABLE user_item ADD COLUMN kuva_bonus_element TEXT;');
  if (exists('user_item') && !cols('user_item').includes('kuva_bonus_pct')) db.exec('ALTER TABLE user_item ADD COLUMN kuva_bonus_pct INTEGER;');
  // Mods d'Exilus (WFCD isExilus) : picker Exilus filtré dessus, cf. routes/catalog.mjs.
  if (exists('mod') && !cols('mod').includes('is_exilus')) db.exec('ALTER TABLE mod ADD COLUMN is_exilus INTEGER NOT NULL DEFAULT 0;');
  // Sous-type d'arme WFCD (Rifle/Shotgun/Sniper/Bow/Pistol...) : compat mod plus précis pour
  // Primary/Secondary, cf. modCompatTags (src/mod-compat.mjs) et routes/catalog.mjs.
  if (exists('item') && !cols('item').includes('weapon_class')) db.exec('ALTER TABLE item ADD COLUMN weapon_class TEXT;');
  // Slot (0..3) de l'aptitude native remplacée par le pouvoir Helminth choisi — rangée d'aptitudes
  // cliquable dans configCard, cf. docs/features.md.
  if (exists('config') && !cols('config').includes('helminth_slot')) db.exec('ALTER TABLE config ADD COLUMN helminth_slot INTEGER;');
  // Échangeable entre joueurs (WFCD `tradable`) : filtre le récap « offres par syndicat » (onglet
  // Alerts) au seul REVENDABLE. NULL sur base non ré-enrichie → traité comme revendable (repli).
  if (exists('mod') && !cols('mod').includes('tradable')) db.exec('ALTER TABLE mod ADD COLUMN tradable INTEGER;');
  if (exists('arcane') && !cols('arcane').includes('tradable')) db.exec('ALTER TABLE arcane ADD COLUMN tradable INTEGER;');
  // Coût en standing (réputation) de l'offre chez son syndicat vendeur — scrapé du wiki
  // (SynOfferBox) à l'enrich → onglet Syndicates : prix plat par point de réputation. NULL si
  // non couvert (base non ré-enrichie, ou offre absente du wiki) → « p/rep » simplement masqué.
  if (exists('mod') && !cols('mod').includes('standing_cost')) db.exec('ALTER TABLE mod ADD COLUMN standing_cost INTEGER;');
  if (exists('arcane') && !cols('arcane').includes('standing_cost')) db.exec('ALTER TABLE arcane ADD COLUMN standing_cost INTEGER;');
  // Libellé du filtre in-game de la console d'arcanes (wiki Module:Arcane/data). NULL sur base non
  // ré-enrichie → l'onglet Arcanes retombe sur `type` (WFCD) et montre tout, cf. src/arcane-cats.mjs.
  if (exists('arcane') && !cols('arcane').includes('game_type')) db.exec('ALTER TABLE arcane ADD COLUMN game_type TEXT;');
  // Polarité Aura NATIVE (WFCD `aura`, absente jusqu'ici — l'appli traitait à tort l'Aura comme
  // toujours vierge). Vaut pour toute Warframe fournissant ce champ (pas seulement Sirius & Orion).
  if (exists('item') && !cols('item').includes('aura_polarity')) db.exec('ALTER TABLE item ADD COLUMN aura_polarity TEXT;');
  // Frame à double forme (Sirius & Orion, hold-swap) : l'export WFCD liste les 2 formes comme 2
  // items distincts (même dossier uniqueName) ; l'officiel n'en garde qu'une (l'autre a
  // productCategory=SpecialItems, écartée comme les armes exaltées). alt_* porte les données
  // de la forme JUMELLE (aura + les 4 aptitudes propres), résolues par appariement de dossier à
  // l'enrich (scripts/enrich-official.mjs) — NULL pour toute Warframe à forme unique.
  if (exists('item') && !cols('item').includes('alt_aura_polarity')) db.exec('ALTER TABLE item ADD COLUMN alt_aura_polarity TEXT;');
  if (exists('item') && !cols('item').includes('alt_abilities')) db.exec('ALTER TABLE item ADD COLUMN alt_abilities TEXT;');
  if (exists('item') && !cols('item').includes('alt_base_stats')) db.exec('ALTER TABLE item ADD COLUMN alt_base_stats TEXT;');
  // Forme active choisie par le joueur pour CE build (0=forme principale, 1=forme jumelle) —
  // pilote la rangée Helminth + la polarité Aura native affichées, cf. configCard toggle Sirius/Orion.
  if (exists('config') && !cols('config').includes('alt_form')) db.exec('ALTER TABLE config ADD COLUMN alt_form INTEGER NOT NULL DEFAULT 0;');
  // Helminth propre à la forme jumelle (Sirius & Orion) : la forme principale garde has_helminth/
  // helminth_* existants, la jumelle a les siens — pas partagés, chaque forme a ses propres aptitudes.
  if (exists('config') && !cols('config').includes('alt_has_helminth')) db.exec('ALTER TABLE config ADD COLUMN alt_has_helminth INTEGER NOT NULL DEFAULT 0;');
  if (exists('config') && !cols('config').includes('alt_helminth_id')) db.exec('ALTER TABLE config ADD COLUMN alt_helminth_id INTEGER;');
  if (exists('config') && !cols('config').includes('alt_helminth_ability')) db.exec('ALTER TABLE config ADD COLUMN alt_helminth_ability TEXT;');
  if (exists('config') && !cols('config').includes('alt_helminth_slot')) db.exec('ALTER TABLE config ADD COLUMN alt_helminth_slot INTEGER;');
  // Build (mods/arcanes/réacteur) séparé par forme (Sirius & Orion) — un build à part entière par
  // forme, pas partagé (demande utilisateur : « il faut que je puisse avoir un build par forme »).
  if (exists('config') && !cols('config').includes('alt_mod_loadout')) db.exec('ALTER TABLE config ADD COLUMN alt_mod_loadout TEXT;');
  if (exists('config') && !cols('config').includes('alt_arcane_loadout')) db.exec('ALTER TABLE config ADD COLUMN alt_arcane_loadout TEXT;');
  if (exists('config') && !cols('config').includes('alt_reactor')) db.exec('ALTER TABLE config ADD COLUMN alt_reactor INTEGER NOT NULL DEFAULT 1;');

  // Rack Plexus (le « build » du Railjack) par utilisateur — cf. le commentaire de user_railjack.
  if (exists('user_railjack') && !cols('user_railjack').includes('plexus')) db.exec('ALTER TABLE user_railjack ADD COLUMN plexus TEXT;');
  // Classement d'un mod Plexus dans la console du Railjack (wiki « Plexus Mods ») : plexus_type =
  // integrated | battle | tactical ; plexus_group = l'onglet du wiki — thème pour les Integrated
  // (Turrets, Engines, Faction, Forge, Ordnance, Artillery, Railjack Aura), palier de slot pour
  // les Battle/Tactical (defensive | offensive | super). NULL sur base non ré-enrichie → le rack
  // Plexus n'a aucun mod à proposer, mais rien ne casse (repli silencieux).
  if (exists('mod') && !cols('mod').includes('plexus_type')) db.exec('ALTER TABLE mod ADD COLUMN plexus_type TEXT;');
  if (exists('mod') && !cols('mod').includes('plexus_group')) db.exec('ALTER TABLE mod ADD COLUMN plexus_group TEXT;');

  // Lieux de farm CURÉS des ressources (table « Farming Locations » du wiki : planète/nœud/type/
  // niveau) — section « Where to farm », distincte de `drops` (la « Drop table » chiffrée). Rempli
  // à l'enrich (src/wiki-farm.mjs). NULL = pas de table curée → seule la drop table s'affiche.
  if (exists('resource') && !cols('resource').includes('farm_locations')) db.exec('ALTER TABLE resource ADD COLUMN farm_locations TEXT;');

  // user_arcane est né en 3 états (owned/maxed, copie de user_mod) puis recalé sur le RANG réel
  // (0..arcane.max_rank) pour coller à la console d'arcanes du jeu. Ancienne forme → nouvelle :
  // maxed=1 devient le rang max de l'arcane, owned nu devient rang 0. SQLite ne sait pas
  // supprimer une colonne d'une table à clé composite proprement ici → recréation + copie.
  if (exists('user_arcane') && cols('user_arcane').includes('maxed')) {
    db.exec(`
      CREATE TABLE user_arcane_new (
        user_id   INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
        arcane_id INTEGER NOT NULL REFERENCES arcane(id) ON DELETE CASCADE,
        rank      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, arcane_id)
      );
      INSERT INTO user_arcane_new(user_id, arcane_id, rank)
        SELECT ua.user_id, ua.arcane_id,
               CASE WHEN ua.maxed = 1 THEN COALESCE((SELECT a.max_rank FROM arcane a WHERE a.id = ua.arcane_id), 0) ELSE 0 END
        FROM user_arcane ua WHERE ua.owned = 1;
      DROP TABLE user_arcane;
      ALTER TABLE user_arcane_new RENAME TO user_arcane;
    `);
  }
  // Tâches perso : reset quotidien à une heure locale choisie (comme la Sortie, à heure fixe)
  // + section d'affichage personnalisée (« Vendors »/« Syndicates »…) découplée de la catégorie
  // (= comportement de reset). NULL sur base non migrée → reset 00:00 UTC / section de la catégorie.
  if (exists('user_custom_task') && !cols('user_custom_task').includes('reset_hour')) db.exec('ALTER TABLE user_custom_task ADD COLUMN reset_hour INTEGER;');
  if (exists('user_custom_task') && !cols('user_custom_task').includes('group_label')) db.exec('ALTER TABLE user_custom_task ADD COLUMN group_label TEXT;');
  // Ordre perso des tâches (glisser-déposer) dans leur section. NULL = ordre catalogue par défaut.
  if (exists('user_task') && !cols('user_task').includes('position')) db.exec('ALTER TABLE user_task ADD COLUMN position INTEGER;');
  // Masque Excalibur Prime (founders exclusive, plus obtenable) de l'affichage ET des compteurs.
  if (exists('app_user') && !cols('app_user').includes('hide_excalibur_prime')) db.exec('ALTER TABLE app_user ADD COLUMN hide_excalibur_prime INTEGER NOT NULL DEFAULT 0;');
  // Dédup de l'import d'inventaire (fichier complet, cf. routes/account.mjs) : un riven déjà
  // importé une fois (identifié par son ItemId DE) ne doit pas se recréer si le même fichier est
  // réimporté plus tard.
  if (exists('user_riven') && !cols('user_riven').includes('import_uid')) db.exec('ALTER TABLE user_riven ADD COLUMN import_uid TEXT;');
  // Famille de riven partagée (2026-09-08, ex. Hek/Vaykor Hek/Kuva Hek) — cf. commentaire du
  // schéma pour le détail, ajoutée après coup sur une base déjà existante.
  if (exists('user_riven') && !cols('user_riven').includes('riven_family')) db.exec('ALTER TABLE user_riven ADD COLUMN riven_family TEXT;');
  // Même dédup pour les assemblages modulaires importés (Kitgun/Zaw/Amp/MOA/Hound).
  if (exists('user_modular') && !cols('user_modular').includes('import_uid')) db.exec('ALTER TABLE user_modular ADD COLUMN import_uid TEXT;');
  // Même dédup pour les CONFIGS de ces assemblages (2026-09-06, chantier « import configs modulaires »).
  if (exists('user_modular_config') && !cols('user_modular_config').includes('import_uid')) {
    db.exec('ALTER TABLE user_modular_config ADD COLUMN import_uid TEXT;');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_modular_config_import_uid ON user_modular_config(user_id, import_uid) WHERE import_uid IS NOT NULL;');
  }
  // Chip « Auto imported » pour les modulaires (2026-09-06, demandé « exactement le même
  // fonctionnement que pour les autres items ») — même patron que config/user_loadout.is_auto_import.
  if (exists('user_modular') && !cols('user_modular').includes('is_auto_import')) db.exec('ALTER TABLE user_modular ADD COLUMN is_auto_import INTEGER NOT NULL DEFAULT 0;');
  if (exists('user_modular_config') && !cols('user_modular_config').includes('is_auto_import')) db.exec('ALTER TABLE user_modular_config ADD COLUMN is_auto_import INTEGER NOT NULL DEFAULT 0;');
  // Riven de Kitgun/Zaw lié à sa pièce principale (Chamber/Strike) + disposition sur la pièce
  // elle-même (2026-08-31, demandé « le riven s'adapte à la chamber/strike »).
  if (exists('modular_part') && !cols('modular_part').includes('disposition_tier')) db.exec('ALTER TABLE modular_part ADD COLUMN disposition_tier INTEGER;');
  if (exists('modular_part') && !cols('modular_part').includes('disposition')) db.exec('ALTER TABLE modular_part ADD COLUMN disposition REAL;');
  if (exists('modular_part') && !cols('modular_part').includes('grip_class')) db.exec('ALTER TABLE modular_part ADD COLUMN grip_class TEXT;');
  if (exists('modular_part') && !cols('modular_part').includes('combat_stats')) db.exec('ALTER TABLE modular_part ADD COLUMN combat_stats TEXT;');
  if (exists('user_riven') && !cols('user_riven').includes('modular_part_id')) db.exec('ALTER TABLE user_riven ADD COLUMN modular_part_id INTEGER REFERENCES modular_part(id) ON DELETE SET NULL;');

  // Import de build réel (Configs[i] d'un objet possédé, dump d'inventaire authentifié complet,
  // cf. src/build-import.mjs) : chaque config importée est TOUJOURS une NOUVELLE ligne (jamais une
  // fusion avec une config déjà créée à la main — demandé explicitement, la correspondance entre
  // les 3 configs anonymes du jeu et des configs déjà nommées dans l'app serait une supposition).
  // `is_auto_import` pilote le chip informatif sur la carte ; `import_uid` (synthétique, PAS un
  // identifiant DE natif — un Config n'en a pas — dérivé de l'ItemId de L'ARME + son INDEX 0/1/2
  // dans Configs[], stable d'un import à l'autre) dédup un ré-import du même fichier.
  if (exists('config') && !cols('config').includes('is_auto_import')) db.exec('ALTER TABLE config ADD COLUMN is_auto_import INTEGER NOT NULL DEFAULT 0;');
  if (exists('config') && !cols('config').includes('import_uid')) db.exec('ALTER TABLE config ADD COLUMN import_uid TEXT;');
  // Bug réel corrigé (2026-09-15, trouvé en testant contre une base VRAIMENT fraîche, cf.
  // CLAUDE.md « Serveur de test ») : `migrate(db)` tourne AVANT `db.exec(SCHEMA)` (getDb) — sur un
  // 1ᵉʳ boot (fichier neuf), `config` n'existe pas encore à ce stade, et cette ligne (seule de tout
  // le bloc à ne pas suivre le garde-fou `exists('config')` déjà systématique ci-dessus) plantait
  // migrate() en entier avant même que SCHEMA n'ait la chance de créer les tables — un premier
  // démarrage sur une base neuve ne pouvait donc jamais réussir. Repli déjà idempotent une fois
  // gardé (SCHEMA recrée l'index normalement au boot suivant si la table venait d'apparaître).
  if (exists('config')) db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_config_import_uid ON config(user_id, import_uid) WHERE import_uid IS NOT NULL;');

  // Loadouts nommés importés depuis le jeu (LoadOutPresets du dump, cf. src/build-import.mjs) :
  // `kind` distingue le preset Warframe (NORMAL, banque Arsenal+Operator existante) du preset
  // Véhicule (nouveau, ARCHWING+MECH réunis — Archwing-frame/Arch-Gun/Arch-Melee/Necramech, cf.
  // VEHICLE_LOADOUT_SLOTS src/loadout.mjs) ; un loadout créé à la main reste 'warframe' (défaut,
  // rétrocompatible avec tous les loadouts déjà existants). `is_auto_import`/`import_uid` même
  // esprit que `config` ci-dessus — le `ItemId` top-level de CHAQUE preset du dump est un
  // identifiant DE stable (contrairement à un Config d'arme), réutilisé tel quel.
  if (exists('user_loadout') && !cols('user_loadout').includes('kind')) db.exec("ALTER TABLE user_loadout ADD COLUMN kind TEXT NOT NULL DEFAULT 'warframe';");
  if (exists('user_loadout') && !cols('user_loadout').includes('is_auto_import')) db.exec('ALTER TABLE user_loadout ADD COLUMN is_auto_import INTEGER NOT NULL DEFAULT 0;');
  if (exists('user_loadout') && !cols('user_loadout').includes('import_uid')) db.exec('ALTER TABLE user_loadout ADD COLUMN import_uid TEXT;');
  // Lien permanent Combined→Warframe/Vehicle (2026-09-06). `ON DELETE SET NULL` valide en ALTER
  // TABLE ici (parent key = INTEGER PRIMARY KEY + défaut NULL, seul cas autorisé par SQLite pour
  // une FK ajoutée après coup) — suppression du loadout source débranche le lien automatiquement.
  if (exists('user_loadout') && !cols('user_loadout').includes('link_warframe_id')) db.exec('ALTER TABLE user_loadout ADD COLUMN link_warframe_id INTEGER REFERENCES user_loadout(id) ON DELETE SET NULL;');
  if (exists('user_loadout') && !cols('user_loadout').includes('link_vehicle_id')) db.exec('ALTER TABLE user_loadout ADD COLUMN link_vehicle_id INTEGER REFERENCES user_loadout(id) ON DELETE SET NULL;');
  // Même garde-fou que `idx_config_import_uid` ci-dessus (même bug, même cause : `migrate()` avant
  // `SCHEMA` sur une base neuve).
  if (exists('user_loadout')) db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_loadout_import_uid ON user_loadout(user_id, import_uid) WHERE import_uid IS NOT NULL;');

  // Résolution du unique_name DE brut par variante d'armement Railjack (2026-09-07, import
  // inventory.json) : `rj_armament` est reconstruite en DELETE+réinsertion à chaque enrich (aucun
  // id référencé par une donnée utilisateur, cf. commentaire de la table) — cette colonne
  // supplémentaire reste sûre dans ce régime, best-effort (NULL si non résolu), jamais consultée
  // pour la validation d'une config (`cleanRailjack` continue de faire foi sur {model,house,mk}).
  if (exists('rj_armament') && !cols('rj_armament').includes('unique_name')) db.exec('ALTER TABLE rj_armament ADD COLUMN unique_name TEXT;');

  // Config « pas retrouvée au dernier scan » (2026-09-10, signalé « si une config est supprimée
  // en jeu entre deux imports elle reste sur le site — est-ce le cas ? ») : oui, confirmé — aucun
  // mécanisme de suppression n'a jamais existé dans le pipeline d'import (additif par conception,
  // cf. `reconcileImportedConfigs`), la suppression d'une config en jeu ne pouvait donc jamais se
  // répercuter ici. Demandé un simple SIGNAL plutôt qu'une suppression automatique (risque réel :
  // un scan incomplet ou un export DE en retard supprimerait à tort une config encore bien réelle)
  // — `import_missing` (bool) posé par `reconcileImportedConfigs`/`reconcileImportedModularConfigs`
  // quand une config déjà importée (`import_uid IS NOT NULL`) n'a plus AUCUNE trace de contenu réel
  // à sa position dans le scan le plus récent, jamais une suppression ; ré-effacé automatiquement
  // dès qu'un scan suivant la retrouve (faux positif auto-corrigé), ou par un clic explicite
  // (`PUT .../:id/clear-missing`, même geste que `chip-auto-confirm`) si l'utilisateur préfère
  // garder la config comme référence malgré sa disparition en jeu.
  if (exists('config') && !cols('config').includes('import_missing')) db.exec('ALTER TABLE config ADD COLUMN import_missing INTEGER NOT NULL DEFAULT 0;');
  if (exists('user_modular_config') && !cols('user_modular_config').includes('import_missing')) db.exec('ALTER TABLE user_modular_config ADD COLUMN import_missing INTEGER NOT NULL DEFAULT 0;');

  // Badge « new » (2026-09-11, demandé « mettre un tag new sur une card marquée comme possédée
  // suite à un nouvel import, qui s'enlève quand l'écran passe sur la card ») : posé au moment de
  // l'apply d'un import (routes/account.mjs) sur les lignes de possession fraîchement CRÉÉES
  // (jamais sur une ligne déjà existante re-confirmée) + sur les configs/user_modular_config
  // fraîchement INSÉRÉES (pas sur une mise à jour en place, cf. reconcileImportedConfigs) — effacé
  // par le front dès que la carte entre dans le viewport (`PUT .../seen`, bulk par lots d'ids).
  if (exists('user_item') && !cols('user_item').includes('is_new')) db.exec('ALTER TABLE user_item ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0;');
  if (exists('user_cosmetic') && !cols('user_cosmetic').includes('is_new')) db.exec('ALTER TABLE user_cosmetic ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0;');
  if (exists('user_glyph') && !cols('user_glyph').includes('is_new')) db.exec('ALTER TABLE user_glyph ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0;');
  if (exists('user_honorific') && !cols('user_honorific').includes('is_new')) db.exec('ALTER TABLE user_honorific ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0;');
  if (exists('config') && !cols('config').includes('is_new')) db.exec('ALTER TABLE config ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0;');
  if (exists('user_modular_config') && !cols('user_modular_config').includes('is_new')) db.exec('ALTER TABLE user_modular_config ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0;');

  // Bounty Alerts : selection globale avec exclusion (2026-09-14, cf. commentaire du SCHEMA
  // pour user_bounty_alert plus haut) -- table deja existante depuis le matin meme sur une base
  // reelle, colonnes ajoutees en ALTER TABLE comme le reste de ce fichier.
  if (exists('user_bounty_alert') && !cols('user_bounty_alert').includes('mission_type_exclude')) db.exec('ALTER TABLE user_bounty_alert ADD COLUMN mission_type_exclude TEXT;');
  if (exists('user_bounty_alert') && !cols('user_bounty_alert').includes('objective_exclude')) db.exec('ALTER TABLE user_bounty_alert ADD COLUMN objective_exclude TEXT;');
  // Meme selection globale avec exclusion, etendue au palier minimum (2026-09-15, cf. commentaire du SCHEMA).
  if (exists('user_bounty_alert') && !cols('user_bounty_alert').includes('min_tier_exclude')) db.exec('ALTER TABLE user_bounty_alert ADD COLUMN min_tier_exclude TEXT;');
}

let _db = null;
export function getDb() {
  if (_db) return _db;
  _db = new DatabaseSync(DB_PATH);
  _db.exec('PRAGMA foreign_keys = ON;');
  // Si la base est verrouillée par une autre connexion (ex: enrich qui tourne pendant
  // que le serveur écrit), on patiente jusqu'à 5 s au lieu d'échouer immédiatement.
  // Rend l'enrichissement concurrent sûr, sans devoir arrêter l'app.
  _db.exec('PRAGMA busy_timeout = 5000;');
  // Réglages de perf lecture (connexion) — le gros du trafic est du SELECT (catalogue
  // partagé + configs par user). synchronous=NORMAL est sûr sous WAL (durabilité conservée
  // sauf perte d'alim exactement pendant un checkpoint) ; cache_size négatif = Kio (≈32 Mio) ;
  // mmap_size mappe la base (4 Mio) en mémoire → moins de syscalls read sur les pages chaudes.
  _db.exec('PRAGMA synchronous = NORMAL;');
  _db.exec('PRAGMA cache_size = -32000;');
  _db.exec('PRAGMA mmap_size = 134217728;');
  // Bug réel corrigé (2026-09-15, trouvé en testant contre une base VRAIMENT fraîche, cf. CLAUDE.md
  // « Serveur de test ») : `migrate(_db)` tournait ENTIÈREMENT avant `_db.exec(SCHEMA)` — sur un 1ᵉʳ
  // boot (fichier neuf), AUCUNE table n'existe encore à ce stade, donc CHAQUE garde `exists(t)` de
  // `migrate()` (des dizaines) valait FAUX et sautait silencieusement l'ALTER correspondant ; 2
  // lignes non gardées (`CREATE UNIQUE INDEX ... ON config`/`ON user_loadout`) n'avaient même pas ce
  // garde-fou et plantaient migrate() en entier avant que SCHEMA n'ait la moindre chance de créer
  // les tables — un premier démarrage sur une base neuve ne pouvait donc jamais réussir. Fix :
  // `migrateEarly` (le SEUL cas qui doit précéder SCHEMA — DROP d'une vieille table v1 pour que
  // SCHEMA la recrée en v2 ce même boot, cf. son commentaire) tourne d'abord, puis SCHEMA crée
  // toutes les tables dans leur forme COURANTE, puis `migrate()` applique le reste des évolutions
  // incrémentales — ses `exists(t)` voient désormais les tables fraîchement créées, sans risque
  // pour une base EXISTANTE (`CREATE TABLE IF NOT EXISTS` y est un no-op, comportement inchangé).
  migrateEarly(_db);
  _db.exec(SCHEMA);
  migrate(_db);
  // One-time : renumérote user_goal.position par colonne (status) selon la priorité, pour
  // donner l'ordre par défaut du board Kanban. Ensuite, le tri se fait par position seule,
  // donc tout réordonnancement manuel (drag) est préservé. Idempotent via flag meta.
  if (!_db.prepare('SELECT 1 FROM meta WHERE key=?').get('goals_reorder_init')) {
    const upd = _db.prepare('UPDATE user_goal SET position=? WHERE id=?');
    for (const { user_id } of _db.prepare('SELECT DISTINCT user_id FROM user_goal').all()) {
      for (const st of ['todo', 'in_progress', 'done']) {
        _db.prepare('SELECT id FROM user_goal WHERE user_id=? AND status=? ORDER BY priority DESC, position, id')
          .all(user_id, st).forEach((r, i) => upd.run(i, r.id));
      }
    }
    _db.prepare("INSERT INTO meta(key,value) VALUES('goals_reorder_init','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  }
  // One-time : la 4e maison du Railjack était écrite « Zekti » (faute — le jeu et le wiki
  // écrivent « Zetki »). Sans réécriture, cleanRailjack ne reconnaîtrait plus la maison
  // enregistrée et retomberait SILENCIEUSEMENT sur Sigma → choix de l'utilisateur perdu.
  // Réécriture textuelle du JSON stocké (la chaîne n'apparaît que comme valeur de maison).
  if (!_db.prepare('SELECT 1 FROM meta WHERE key=?').get('rj_zetki_fix')) {
    _db.exec(`UPDATE user_railjack SET
      armaments  = REPLACE(armaments,  '"Zekti"', '"Zetki"'),
      components = REPLACE(components, '"Zekti"', '"Zetki"')
      WHERE armaments LIKE '%Zekti%' OR components LIKE '%Zekti%';`);
    _db.prepare("INSERT INTO meta(key,value) VALUES('rj_zetki_fix','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  }
  // One-time : le badge "New" (`is_new`, ajouté 2026-09-11) a été introduit APRÈS que la plupart
  // des comptes existants aient déjà fait leur plus gros import — chaque ligne qui transitionnait
  // vers "possédé"/"nouvelle config" à ce moment-là a LÉGITIMEMENT posé `is_new=1`, produisant d'un
  // coup un backlog de centaines de lignes (signalé 2026-09-19, « j'ai toujours le badge, je ne
  // comprends pas pourquoi » — 572 items/17 configs/837 cosmétiques/124 glyphs/63 Honoria sur le
  // seul compte vérifié) qu'aucun utilisateur ne peut raisonnablement survoler carte par carte pour
  // l'éteindre. Un correctif de DONNÉES lancé à la main sur une copie de dev ne se propage JAMAIS à
  // la vraie prod (base gitignorée, jamais touchée par le déploiement continu, cf. .github/
  // workflows/deploy.yml) — seule une migration comme celle-ci, exécutée au 1er boot de CHAQUE base
  // après ce déploiement, atteint la vraie prod sans accès SSH manuel. Efface TOUT `is_new` existant
  // à CET instant précis (jamais rejoué ensuite, flag meta) : tout `is_new` posé APRÈS cette
  // migration est un import RÉEL et récent, jamais concerné. Purement un reset d'état d'affichage
  // "vu/pas vu" — aucune donnée de jeu, build ou possession n'est modifiée. `scripts/admin.mjs
  // clear-new <pseudo>` reste disponible pour un futur gros import qui reproduirait le même symptôme.
  if (!_db.prepare('SELECT 1 FROM meta WHERE key=?').get('new_badge_backlog_cleared')) {
    for (const t of ['user_item', 'config', 'user_modular_config', 'user_cosmetic', 'user_glyph', 'user_honorific']) {
      _db.exec(`UPDATE ${t} SET is_new=0 WHERE is_new=1`);
    }
    _db.prepare("INSERT INTO meta(key,value) VALUES('new_badge_backlog_cleared','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  }
  return _db;
}

export function setMeta(key, value) {
  getDb().prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(value));
}
export function getMeta(key) {
  const row = getDb().prepare('SELECT value FROM meta WHERE key=?').get(key);
  return row ? row.value : null;
}
