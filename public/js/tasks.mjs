// Généré par découpage de app.js (cf. CLAUDE.md « Architecture front »).
import { $, $$, esc, api, toast, confirmDialog, state } from './core.mjs';
// `bounty-alerts.mjs` est un module PUR (aucune dépendance, aucun DOM) — même famille que
// `riven-data.mjs`/`buildstats.mjs`, une feuille peut l'importer directement (la règle « aucune
// feuille n'importe une feuille » vise worldstate.mjs/rivens.mjs/etc., pas ces modules purs
// partagés). Réutilisé ici pour croiser les tasks localisées (location → hub de bounty, déjà fait
// pour le popover live ci-dessous) contre les règles Bounty Alerts de l'utilisateur.
import { matchAllBountyAlerts, bountyAlertSummary, HUB_TASK_ID } from './bounty-alerts.mjs';

// ============ TÂCHES (Daily / Weekly / Other) ============
const TASK_ICONS = '/tasks-icons/';
const T_SEC = 1000, T_MIN = 60000, T_HOUR = 3600000, T_DAY = 86400000;

// Données + état (rechargés à chaque ouverture de l'onglet)
let taskCat = { daily: [], weekly: [], other: [] };
let taskState = {};            // { id: {checked, checked_at, hidden, notify} }
let taskTimer = null;          // intervalle du compte à rebours (1 s)
let taskToolbarWired = false;
let taskShowHidden = false;
// Masquer les tâches déjà validées jusqu'à leur prochain reset (préférence persistée).
// « Effectivement validée » s'annule seule au reset (taskEffective) → la tâche reparaît.
let taskHideDone = localStorage.getItem('wf_tasks_hide_done') === '1';
let taskActiveCat = '';        // '' = tout, 'daily' | 'weekly' | 'other' = filtré
const taskTrack = {};          // { id: {lastReset, effective} } — suivi pour reset/notif auto
// Bounty Alerts EN COURS, par hub de bounty (2026-09-17, demandé « colorer une ligne task si elle
// correspond à une custom alert en cours ») : `Map<hubKey, règle[]>` — hub présent = au moins une
// règle ACTIVÉE de l'utilisateur matche AU MOINS un palier réellement en rotation LÀ, MAINTENANT
// (cf. loadTaskAlertHubs). Une task se rattache à un hub via `TASK_ALERT_HUB_TASKS`, table curée
// des dailies de standing réellement gagnées via leurs bounties (cf. plus bas — PAS le mapping
// `locLiveKind(t.location)` du popover live ci-dessous, bien trop large, cf. bug corrigé).
let taskAlertHubs = new Map();
let taskAlertTimer = null;     // rafraîchit taskAlertHubs (indépendant de taskTimer, cadence bien plus lâche)
let taskCatLoaded = false;     // `taskCat` peuplé au moins 1x (loadTasks) — garde anti-render-à-vide

const tState = (id) => taskState[id] || { checked: false, checked_at: null, hidden: false, notify: false, position: null };
let taskDragEl = null;         // ligne/groupe en cours de glisser
let taskDidDrop = false;       // un drop a-t-il eu lieu (sinon dragend restaure l'ordre)

// ---- Calculs de reset (repris de warframetools, en UTC / fuseau du jeu) ----
function nextDailyReset() {
  const e = new Date();
  const t = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate() + 1));
  t.setUTCHours(0, 0, 0, 0);
  return t.getTime();
}
function lastWeeklyReset() {
  const e = new Date();
  const day = e.getUTCDay();              // 0 = dimanche
  const back = day === 0 ? 6 : day - 1;   // recule jusqu'au lundi
  const r = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate()));
  r.setUTCDate(r.getUTCDate() - back);
  r.setUTCHours(0, 0, 0, 0);
  return r.getTime();
}
// Prochain reset quotidien à une heure LOCALE fixe (tâche perso « daily » avec reset_hour) :
// même logique que la Sortie (heure d'ancrage constante), mais calée sur le fuseau du navigateur
// — le serveur ne connaît pas le fuseau de l'utilisateur, donc l'ancrage vit ici.
function nextDailyResetAt(hour) {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}
function parseDur(str) {
  if (!str) return 0;
  const mult = { d: T_DAY, h: T_HOUR, m: T_MIN, s: T_SEC };
  let total = 0;
  for (const m of String(str).toLowerCase().matchAll(/(\d+)([a-z])/g)) total += parseInt(m[1], 10) * (mult[m[2]] || 0);
  return total;
}
// Heure d'été côté serveurs du jeu (America/Toronto) : compare le décalage courant au
// décalage hivernal/estival. Le jeu cale certains resets sur l'heure locale de DE.
// La boucle des tâches (1 s) appelle isTorontoDst en boucle : on réutilise un seul
// formatter par fuseau et on mémorise les décalages jan/juil par année, sinon on
// reconstruirait des Intl.DateTimeFormat (coûteux) des dizaines de fois par seconde.
const _tzFmt = new Map();
function tzOffH(ts, tz) {
  let fmt = _tzFmt.get(tz);
  if (!fmt) { fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, timeZoneName: 'shortOffset' }); _tzFmt.set(tz, fmt); }
  const part = fmt.formatToParts(new Date(ts)).find((p) => p.type === 'timeZoneName').value;
  return parseInt(part.replace('GMT', '').split(':')[0], 10) || 0;
}
const _dstYear = new Map();
function isTorontoDst(ts) {
  const y = new Date(ts).getUTCFullYear();
  let off = _dstYear.get(y);
  if (!off) {
    off = { jan: tzOffH(Date.UTC(y, 0, 1), 'America/Toronto'), jul: tzOffH(Date.UTC(y, 6, 1), 'America/Toronto') };
    _dstYear.set(y, off);
  }
  if (off.jan === off.jul) return false;
  return tzOffH(ts, 'America/Toronto') === Math.max(off.jan, off.jul);
}
// Cycle d'une tâche périodique (period/ref/duration/observesDst). Renvoie le début du
// cycle courant, la prochaine réinitialisation, l'éventuelle fin de disponibilité.
// **Bug réel corrigé (2026-09-21, signalé « je ne peux pas cocher la case Sortie »)** : la
// correction DST (« ramène l'ancrage EST/EDT à l'heure locale réelle ») n'était appliquée qu'à
// `nextReset`/`leave`, JAMAIS à `start`/`lastReset` — pendant l'heure d'été (Toronto), `start`
// restait callé sur l'heure d'hiver (`ref` a été posée un 3 décembre, donc en EST), 1h EN AVANCE
// sur la vraie limite de cycle. `taskEffective(t)` compare `checked_at >= lastReset` : chaque jour,
// durant CETTE heure-là (ex. 16h-17h UTC en été), `lastReset` tombait dans le FUTUR par rapport à
// « maintenant » — cocher la case sauvegardait bien côté serveur, mais `taskTick()` (réconciliation
// auto, 1×/s) la redécochait aussitôt puisque `taskEffective` retombait sur `false`. Touchait Sortie
// (`daily_sortie`, ancrée midi Est) ET Baro Ki'Teer (`other_baro`, même `observesDst`) — jamais les
// autres tâches « other » (Yonta/Loid/Glast/Eleanor), qui n'ont pas ce flag. Fix : `start` reçoit la
// MÊME correction indépendante que `nextReset`/`leave` (sa propre valeur AVANT correction, comme
// pour les 2 autres) — vérifié par simulation sur 3 ans à la minute près (aucun écart résiduel, y
// compris sur les 2 vraies journées de bascule DST/an, où un jour « civil » de 23h/25h reste normal).
function periodInfo(t) {
  const now = Date.now();
  const ref = new Date(t.ref || 0).getTime();
  const period = parseDur(t.period);
  let diff = now - ref;
  if (t.observesDst && isTorontoDst(now)) diff += T_HOUR;
  const cycle = Math.floor(diff / period);
  let start = ref + cycle * period;
  let nextReset = start + period;
  let leave = start + parseDur(t.duration);
  if (t.observesDst) {
    if (isTorontoDst(start)) start -= T_HOUR;
    if (isTorontoDst(nextReset)) nextReset -= T_HOUR;
    if (isTorontoDst(leave)) leave -= T_HOUR;
  }
  const available = t.duration ? now < leave : true;
  return { lastReset: start, nextReset, leave, available };
}
// Bornes de reset d'une tâche (feuille ou parent), selon son type.
function taskBoundaries(t) {
  if (t.period) return periodInfo(t);
  // Tâche perso « daily » à heure locale fixe (reset_hour) : reset au prochain passage de l'heure.
  if (t.reset_hour != null) { const next = nextDailyResetAt(t.reset_hour); return { lastReset: next - T_DAY, nextReset: next, available: true }; }
  // Tâche à cooldown personnel (selfCooldown) : le décompte part du COCHAGE (checked_at),
  // pas d'un cycle global ancré (period/ref) — ex. Nightmare Mode, pas de reset live à suivre.
  if (t.selfCooldown) {
    const s = tState(t.id);
    if (!s.checked_at) return { lastReset: 0, nextReset: Infinity, available: true };
    const at = Date.parse(s.checked_at);
    const resetAt = at + parseDur(t.selfCooldown);
    if (Date.now() >= resetAt) return { lastReset: resetAt, nextReset: Infinity, available: true };
    return { lastReset: at, nextReset: resetAt, available: true };
  }
  // Tâche perso « other » sans période : reset manuel uniquement → jamais auto-décochée.
  if (t.custom && t.category === 'other') return { lastReset: 0, nextReset: Infinity, available: true };
  if (t.id.startsWith('weekly')) { const last = lastWeeklyReset(); return { lastReset: last, nextReset: last + 7 * T_DAY, available: true }; }
  const next = nextDailyReset(); return { lastReset: next - T_DAY, nextReset: next, available: true };
}
// Une tâche « à reset propre » porte son propre compte à rebours par ligne (période, heure
// locale fixe, ou tâche rangée dans une section personnalisée dont l'en-tête ne peut pas
// résumer un reset unique). Les daily/weekly simples restent résumées par l'en-tête de section.
const taskSelfReset = (t) => !!(t.period || t.reset_hour != null || t.group || t.selfCooldown);
// Cochée *effectivement* : cochée ET pas avant le dernier reset (sinon auto-décochée).
function taskEffective(t) {
  const s = tState(t.id);
  if (!s.checked) return false;
  const at = s.checked_at ? Date.parse(s.checked_at) : 0;
  return at >= taskBoundaries(t).lastReset;
}
// Récap pour le hub (page d'accueil) : tâches restantes par section, SANS toucher l'état du
// rendu de l'onglet Tasks (fetch + calcul autonomes, réutilise les bornes de reset pures).
// Compte les feuilles cochables (tâches simples + sous-tâches), masquées exclues.
export async function taskCounts() {
  const d = await api('/api/tasks');
  const assign = (arr, p) => arr.map((t) => (t.ref && !t.period ? { ...t, period: p } : t));
  const st = d.state || {};
  const eff = (t) => {
    const s = st[t.id];
    if (!s || !s.checked) return false;
    const at = s.checked_at ? Date.parse(s.checked_at) : 0;
    return at >= taskBoundaries(t).lastReset;
  };
  const tally = (arr) => {
    let total = 0, remaining = 0;
    for (const t of arr) {
      const leaves = (t.subtasks && t.subtasks.length) ? t.subtasks : [t];
      for (const l of leaves) {
        if ((st[l.id] || {}).hidden) continue;
        total++;
        if (!eff(l)) remaining++;
      }
    }
    return { total, remaining };
  };
  return { daily: tally(assign(d.tasks.daily, '1d')), weekly: tally(assign(d.tasks.weekly, '7d')) };
}

function fmtDur(ms) {
  if (ms <= 0) return '00:00:00';
  const d = Math.floor(ms / T_DAY); ms -= d * T_DAY;
  const h = Math.floor(ms / T_HOUR); ms -= h * T_HOUR;
  const m = Math.floor(ms / T_MIN); ms -= m * T_MIN;
  const s = Math.floor(ms / T_SEC);
  const p = (n) => String(n).padStart(2, '0');
  return (d > 0 ? d + 'd ' : '') + p(h) + ':' + p(m) + ':' + p(s);
}

// Fetch + transformation SEULES (pas de rendu/wiring) — factorisé pour être appelable au BOOT
// (`startTaskAlertWatcher`, sans jamais avoir ouvert l'onglet Tasks) comme depuis `loadTasks`
// (visite réelle, refetch systématique pour rester à jour si l'état a changé ailleurs).
async function fetchTaskCatalog() {
  const d = await api('/api/tasks');
  // À l'instar de warframetools : une tâche daily/weekly portant une « ref » devient
  // périodique (Sortie = 1d ancrée midi Est). Les autres suivent le reset de section.
  const assign = (arr, p) => arr.map((t) => (t.ref && !t.period ? { ...t, period: p } : t));
  taskCat = { daily: assign(d.tasks.daily, '1d'), weekly: assign(d.tasks.weekly, '7d'), other: d.tasks.other };
  taskState = d.state || {};
  taskCatLoaded = true;
}

async function loadTasks() {
  await fetchTaskCatalog();
  wireTaskToolbar();
  updateNotifBtn();
  renderTasks();
  if (!taskTimer) taskTimer = setInterval(taskTick, 1000);
  // Bounty Alerts en cours (2026-09-17) : même cadence que le cache locLiveData (2 min) — les 3
  // zones de bounty tournent sur des heures, pas la peine de repoller plus vite. `startTaskAlertWatcher`
  // tourne déjà depuis le BOOT (onLoggedIn, app.js) — rappelée ici pour rafraîchir immédiatement plutôt
  // que d'attendre le prochain tick de fond, l'intervalle lui-même reste idempotent.
  startTaskAlertWatcher();
}

// Tous les objets suivis par la boucle (tâches simples, parents de groupe ET
// sous-tâches). Les parents servent au suivi des notifications de groupe ; leur
// ligne n'ayant pas de case à cocher, la réconciliation visuelle les ignore.
function leafTasks() {
  const out = [];
  for (const cat of ['daily', 'weekly', 'other']) for (const t of taskCat[cat]) {
    out.push(t);
    if (t.subtasks) for (const s of t.subtasks) out.push(s);
  }
  return out;
}

// Aligne le segment de filtre sur les sections perso courantes : garde All/Daily/Weekly/Other
// (statiques dans l'HTML) et (ré)ajoute un bouton `.dyn` par section perso (data-cat « g:<nom> »),
// en retirant ceux dont la section a disparu. Reflète aussi l'état actif.
function syncCatFilter(groupNames) {
  const seg = $('#taskCatFilter'); if (!seg) return;
  const want = new Set(groupNames.map((n) => 'g:' + n));
  for (const b of $$('button.dyn', seg)) { if (!want.has(b.dataset.cat)) b.remove(); }
  const have = new Set($$('button.dyn', seg).map((b) => b.dataset.cat));
  for (const n of groupNames) {
    if (have.has('g:' + n)) continue;
    const b = document.createElement('button');
    b.className = 'dyn'; b.dataset.cat = 'g:' + n; b.textContent = n;
    seg.appendChild(b);
  }
  for (const b of $$('button', seg)) b.classList.toggle('on', b.dataset.cat === taskActiveCat);
}

function renderTasks() {
  const wrap = $('#tasksContainer'); wrap.innerHTML = '';
  const collapsed = JSON.parse(localStorage.getItem('wf_tasks_collapsed') || '{}');
  // Le reset Warframe tombe à 00:00 UTC (lundi pour l'hebdo) : on le traduit en
  // heure LOCALE du navigateur (ex. 02:00 en France l'été) pour éviter toute confusion.
  const locTime = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const locDayTime = (ts) => new Date(ts).toLocaleString(undefined, { weekday: 'long', hour: '2-digit', minute: '2-digit' });
  // Section d'affichage d'une tâche : `group` nommé daily/weekly/other → section NATIVE (l'utilisateur
  // peut ranger sa tâche perso sous Daily/Weekly comme sous une section à lui) ; tout autre `group` →
  // section personnalisée (clé « g: », jamais de collision) ; pas de `group` → section de la catégorie.
  const BUILTIN = { daily: 1, weekly: 1, other: 1 };
  const sectionKey = (t, cat) => {
    if (!t.group) return cat;
    const k = t.group.trim().toLowerCase();
    return BUILTIN[k] ? k : 'g:' + t.group;
  };
  const bucket = { daily: [], weekly: [], other: [] };
  const groupNames = [], groupTasks = {};
  for (const cat of ['daily', 'weekly', 'other']) for (const t of taskCat[cat]) {
    const key = sectionKey(t, cat);
    if (key.startsWith('g:')) {
      const name = key.slice(2);
      if (!groupTasks[name]) { groupTasks[name] = []; groupNames.push(name); }
      groupTasks[name].push(t);
    } else bucket[key].push(t);
  }
  syncCatFilter(groupNames);
  // Filtre pointant une section perso disparue (dernière tâche retirée) → repli sur « All ».
  if (taskActiveCat.startsWith('g:') && !groupNames.includes(taskActiveCat.slice(2))) { taskActiveCat = ''; syncCatFilter(groupNames); }
  const SECTIONS = [
    { key: 'daily', label: 'Daily', sub: `Resets every day at ${locTime(nextDailyReset())}`, tasks: bucket.daily },
    { key: 'weekly', label: 'Weekly', sub: `Weekly reset ${locDayTime(lastWeeklyReset() + 7 * T_DAY)}`, tasks: bucket.weekly },
    { key: 'other', label: 'Other', sub: 'Variable cycles — see each task', tasks: bucket.other },
    ...groupNames.map((n) => ({ key: 'g:' + n, label: n, sub: 'Custom section — see each task', tasks: groupTasks[n] })),
  ].filter((s) => !taskActiveCat || s.key === taskActiveCat);
  for (const sec of SECTIONS) {
    const section = document.createElement('div');
    section.className = 'task-section' + (collapsed[sec.key] ? ' collapsed' : '');
    section.dataset.cat = sec.key;

    const head = document.createElement('div');
    head.className = 'task-section-head';
    // Le compteur vit dans un <b> stable : taskTick ne réécrit que son texte
    // (jamais l'innerHTML), pour éviter de recréer des nœuds et faire clignoter.
    const resetSpan = (sec.key === 'daily' || sec.key === 'weekly') ? `<span class="task-reset" data-reset="${sec.key}">Reset in <b></b></span>` : '';
    head.innerHTML = `<h3><span class="chevron">▾</span>${sec.label}
      <span class="task-section-sub">· ${esc(sec.sub)}</span></h3>${resetSpan}`;
    head.addEventListener('click', () => {
      section.classList.toggle('collapsed');
      const c = JSON.parse(localStorage.getItem('wf_tasks_collapsed') || '{}');
      c[sec.key] = section.classList.contains('collapsed');
      localStorage.setItem('wf_tasks_collapsed', JSON.stringify(c));
    });
    section.appendChild(head);

    const list = document.createElement('div');
    list.className = 'task-list';
    wireTaskDrop(list);
    let hiddenCount = 0, doneCount = 0;
    // Ordre perso (glisser-déposer) : tri stable par position ; les tâches sans position gardent
    // l'ordre catalogue (Infinity → en fin, l'ordre d'origine préservé par la stabilité du tri).
    const posOf = (t) => { const p = tState(t.id).position; return p == null ? Infinity : p; };
    const items = sec.tasks.slice().sort((a, b) => posOf(a) - posOf(b));
    for (const t of items) {
      if (t.subtasks && t.subtasks.length) {
        const g = buildGroup(t);
        if (g.hiddenCount) hiddenCount += g.hiddenCount;
        if (g.doneCount) doneCount += g.doneCount;
        if (g.el) list.appendChild(g.el);
      } else {
        if (tState(t.id).hidden && !taskShowHidden) { hiddenCount++; continue; }
        if (taskHideDone && taskEffective(t)) { doneCount++; continue; }
        list.appendChild(buildRow(t, false));
      }
    }
    if (!list.children.length) {
      const e = document.createElement('div');
      e.className = 'task-section-empty';
      e.textContent = hiddenCount ? `${hiddenCount} hidden task(s) — enable "Show hidden tasks".`
        : doneCount ? `All done — ${doneCount} completed task(s) hidden until reset.` : 'No tasks.';
      list.appendChild(e);
    } else {
      if (doneCount) {
        const e = document.createElement('div');
        e.className = 'task-section-empty';
        e.textContent = `✓ ${doneCount} completed — hidden until reset`;
        list.appendChild(e);
      }
      if (hiddenCount) {
        const e = document.createElement('div');
        e.className = 'task-section-empty';
        e.textContent = `+ ${hiddenCount} hidden task(s)`;
        list.appendChild(e);
      }
    }
    section.appendChild(list);
    wrap.appendChild(section);
  }
  taskTick(); // remplit les compte à rebours immédiatement
}

// Découpe « Titre: description » → titre en gras + reste atténué.
function taskTextHTML(text) {
  const i = text.indexOf(':');
  if (i < 0) return `<span class="task-title">${esc(text)}</span>`;
  return `<span class="task-title">${esc(text.slice(0, i))}</span><span class="task-desc">${esc(text.slice(i))}</span>`;
}
// ============ TOOLTIP LIVE SUR LA LOCALISATION (2026-08-29, demandé) ============
// Survoler le chip 📍 d'une tâche affiche la donnée LIVE du lieu si elle existe : cycle open
// world (jour/nuit Cetus, chaud/froid Fortuna, Fass/Vome Cambion) ou rotation de bounties (les
// 3 hubs à bounties). `/api/alerts`/`/api/bounties` sont PUBLICS (routes/public.mjs) — fetchés
// directement ici, feuille à feuille (tasks.mjs ne peut pas importer worldstate.mjs, qui a déjà
// ses propres fetch/rendu/compteurs pour l'onglet Alerts ; cf. règle ES modules du projet).
// Table VOLONTAIREMENT locale et réduite (pas le CYCLE_META complet de worldstate.mjs, qui porte
// aussi Duviri/l'affichage de carte — hors sujet ici) : un doublon de 6 lignes de libellés est
// moins coûteux à garder synchro qu'une dépendance inter-feuilles.
const TASK_CYCLE_META = {
  cetus: { place: 'Cetus · Earth', states: { day: '☀ Day', night: '☾ Night' } },
  vallis: { place: 'Fortuna · Venus', states: { warm: '♨ Warm', cold: '❄ Cold' } },
  cambion: { place: 'Necralisk · Deimos', states: { fass: '◑ Fass', vome: '◐ Vome' } },
};
// Zones de bounties (mêmes clés que `BOUNTY_ZONES`, server.mjs) — libellé court pour l'en-tête.
const TASK_BOUNTY_ZONE = {
  ZarimanSyndicate: 'Chrysalith · Zariman',
  EntratiLabSyndicate: 'Sanctum Anatomica · Deimos',
  HexSyndicate: 'Höllvania Central Mall',
};
// Mot-clé (sous-chaîne du `location` libre de la tâche) → cycle ou zone de bounty. Vérifié contre
// les 17 valeurs RÉELLES de `src/tasks-catalog.mjs` (Cetus/Fortuna/Necralisk → cycle ; Zariman/
// Sanctum Anatomica/Höllvania → bounties). Les autres lieux (Base of Operations, Maroo's Bazaar,
// Any Relay, Duviri/Dormizone, Drifter's Camp, Iron Wake…) n'ont aucune donnée live intégrée ici →
// gardent leur `title` natif simple, aucune régression.
const TASK_LOC_KEYWORDS = [
  [/Cetus/i, { kind: 'cycle', key: 'cetus' }],
  [/Fortuna/i, { kind: 'cycle', key: 'vallis' }],
  [/Necralisk/i, { kind: 'cycle', key: 'cambion' }],
  [/Zariman/i, { kind: 'bounty', key: 'ZarimanSyndicate' }],
  [/Sanctum Anatomica/i, { kind: 'bounty', key: 'EntratiLabSyndicate' }],
  [/H[öo]llvania/i, { kind: 'bounty', key: 'HexSyndicate' }],
];
function locLiveKind(location) {
  for (const [re, m] of TASK_LOC_KEYWORDS) if (re.test(location)) return m;
  return null;
}
// Cache module-level (pas de requête à chaque survol) : les cycles/bounties changent en heures,
// pas en secondes — réutilisé 2 min, re-fetché ensuite au survol suivant (pas de ticker caché).
let locLiveCache = null, locLiveCacheAt = 0;
async function locLiveData() {
  if (locLiveCache && Date.now() - locLiveCacheAt < 120000) return locLiveCache;
  const [alerts, bounties] = await Promise.all([
    api('/api/alerts').catch(() => null),
    api('/api/bounties').catch(() => null),
  ]);
  locLiveCache = { cycles: (alerts && alerts.cycles) || [], zones: (bounties && bounties.zones) || [], bountyExpiry: (bounties && bounties.expiry) || null };
  locLiveCacheAt = Date.now();
  return locLiveCache;
}
const locMin = (ms) => Math.max(0, Math.round(ms / 60000));

// ============ CORRESPONDANCE AVEC LES BOUNTY ALERTS (2026-09-17, demandé) ============
// **Re-signalé le même jour (« des tasks sans rapport avec les bounties sont surlignées, ex.
// Archimedean Yonta / Coda Weapons »)** : la 1ʳᵉ version réutilisait `locLiveKind(t.location)` (le
// mapping du popover 📍 ci-dessus) — pensé pour une INFOBULLE INFORMATIVE (« montrer le cycle live
// de CE lieu », vrai pour toute task qui s'y déroule), beaucoup trop large pour « cette task EST une
// bounty » : 12 tasks du catalogue ont un `location` à Zariman/Cavia/Höllvania, mais 9 sont des
// achats/visites de boutique (Voidplumes, Voca, shop Eleanor…) ou des modes DISTINCTS du mode Bounty
// (Netracells, Deep Archimedea) qui se déroulent juste au même endroit — vérifié contre tout
// `src/tasks-catalog.mjs`. Seules les dailies de STANDING SYNDICALE (Holdfasts/Cavia/Hex/Entrati)
// sont réellement gagnées en écrasante majorité via LEURS bounties respectives → table CURÉE plutôt
// qu'un match texte (même discipline que le reste du projet face à une source ambiguë).
// `HUB_TASK_ID` (hub→id) vit dans `bounty-alerts.mjs` (module PUR partagé) : `worldstate.mjs` en a
// AUSSI besoin (badge de l'onglet Alerts teinté selon que cette même task est faite, demandé le même
// jour) et ne peut pas importer cette feuille-ci (règle ES modules) — seul un module pur peut être
// partagé entre 2 feuilles. Inversion triviale ici (4 entrées, cherchée par task — sens naturel pour
// `taskAlertHub`), pas la peine de maintenir une 2ᵉ table dans l'autre sens.
function taskAlertHub(t) {
  const hit = Object.entries(HUB_TASK_ID).find(([, id]) => id === t.id);
  return hit ? hit[0] : null;
}
// Règles Bounty Alerts qui matchent EN CE MOMENT le hub de cette task (déduplique par id — un même
// hub peut avoir plusieurs paliers en rotation matchés par la même règle). `null`/[] = pas de lien.
function taskAlertRules(t) {
  const hub = taskAlertHub(t);
  return hub ? (taskAlertHubs.get(hub) || null) : null;
}
// (Re)calcule `taskAlertHubs` depuis les règles de l'utilisateur + le cycle de bounties LIVE (même
// cache 2 min que le popover 📍, aucune requête en plus si déjà chaud). Ne re-rend la liste QUE si
// l'ensemble des hubs matchés a réellement changé (sinon rien à refléter : seuls le fond de ligne
// et la puce dépendent de `taskAlertHubs`, tous deux déjà à jour tant que l'ensemble ne bouge pas).
async function loadTaskAlertHubs() {
  let map = new Map();
  try {
    const [rulesResp, live] = await Promise.all([api('/api/bounty-alerts'), locLiveData()]);
    const rules = (rulesResp && rulesResp.rules) || [];
    const hits = matchAllBountyAlerts(rules, live.zones);
    for (const h of hits) {
      const list = map.get(h.zoneKey) || [];
      for (const r of h.rules) if (!list.some((x) => x.id === r.id)) list.push(r);
      map.set(h.zoneKey, list);
    }
  } catch { map = new Map(); }
  const changed = [...map.keys()].sort().join(',') !== [...taskAlertHubs.keys()].sort().join(',');
  taskAlertHubs = map;
  // `taskCatLoaded` (pas juste `#tasksContainer`, TOUJOURS présent en DOM que l'onglet ait été
  // visité ou non) : re-render une liste jamais chargée (`taskCat` encore `{daily:[],weekly:[],
  // other:[]}`) ne ferait qu'un aller-retour pour rien, `loadTasks()` la peuplera et rendra
  // correctement à la 1ʳᵉ vraie visite.
  if (changed && taskCatLoaded) renderTasks();
}
// Démarre la veille (1er calcul immédiat + poll 2 min), idempotente comme `startBountyAlertWatcher`/
// `startFissWatcher` (worldstate.mjs, même patron) — appelée à la fois au BOOT (`onLoggedIn`) et
// depuis `loadTasks()` (rafraîchit tout de suite au lieu d'attendre le prochain tick). Le poll
// périodique 2 min ne refetch PAS le catalogue à chaque tick (seulement la correspondance de hub) —
// un refetch en fond pendant que l'onglet est activement utilisé (drag, édition) risquerait
// d'écraser un état local optimiste juste posé par `setTaskFlag`.
function startTaskAlertWatcher() {
  if (!taskCatLoaded) fetchTaskCatalog().catch(() => {});
  loadTaskAlertHubs();
  if (!taskAlertTimer) taskAlertTimer = setInterval(loadTaskAlertHubs, 120000);
}
// Pastille « 🔔 Alert »/« ✓ Alert done » posée sur la ligne (jamais la seule couleur du fond de
// ligne : icône+texte distincts). `data-tip` résume la/les règle(s) qui matchent (réutilise
// `bountyAlertSummary`, déjà utilisé pour ce même résumé sur l'onglet Bounty Alerts lui-même).
function taskAlertChip(t) {
  const rules = taskAlertRules(t);
  if (!rules || !rules.length) return '';
  const done = taskEffective(t);
  const tip = rules.map((r) => r.label || bountyAlertSummary(r)).join(' · ');
  return `<span class="tchip alert-tag ${done ? 'is-done' : 'is-pending'}" data-tip="Matches your bounty alert: ${esc(tip)}">${done ? '✓ Alert done' : '🔔 Alert'}</span>`;
}
// Contenu HTML du popover pour un cycle ou une zone de bounty — `data` = cache locLiveData().
function locLiveHTML(live, data) {
  if (live.kind === 'cycle') {
    const meta = TASK_CYCLE_META[live.key];
    const c = data.cycles.find((x) => x.key === live.key);
    if (!c || !meta.states[c.state]) return `<div class="tloc-place">${esc(meta.place)}</div><div class="tloc-empty">Cycle unavailable right now.</div>`;
    const mins = locMin(c.expiry - Date.now());
    const next = Object.keys(meta.states).find((k) => k !== c.state);
    return `<div class="tloc-place">${esc(meta.place)}</div>
      <div class="tloc-state">${meta.states[c.state]}</div>
      <div class="tloc-sub">${meta.states[next] || '—'} in ${mins}m</div>`;
  }
  const zone = data.zones.find((z) => z.key === live.key);
  if (!zone || !zone.tiers || !zone.tiers.length) return `<div class="tloc-place">${esc(TASK_BOUNTY_ZONE[live.key] || '')}</div><div class="tloc-empty">Bounties unavailable right now.</div>`;
  // Type de mission ET objectif secondaire (re-demandé : « il y a un mélange, je veux les 2 pour
  // chaque level ») — avant, `t.missionType || t.objective` n'affichait que l'un OU l'autre.
  //
  // BUG RÉEL corrigé (2026-09-04, signalé « le type de mission manque sur certains levels
  // Höllvania ») : `missionType` est `null` pour les nœuds `BOUNTY_NO_MT` (server.mjs — leur NOM
  // contient déjà le type, ex. « Exterminate: Scaldra ») MAIS AUSSI pour le nœud « Legacyte
  // Harvest » (Endless Capture) dont le nom, lui, NE contient PAS le type — ce popover n'affiche
  // jamais `t.node` nulle part (contrairement au board principal `bountyTierRow`, worldstate.mjs,
  // qui a déjà ce repli) donc masquer le titre y laissait un vrai trou visuel plutôt qu'une
  // redondance évitée. Même repli que `bountyTierRow` : `t.node` sert de titre quand `missionType`
  // est absent, jamais de ligne sans titre.
  const rows = zone.tiers.map((t) => {
    const title = t.missionType || t.node || '';
    return `<div class="tloc-bounty-row">
    <span class="tloc-bounty-lv">${esc(t.minLevel ?? '?')}-${esc(t.maxLevel ?? '?')}</span>
    <span class="tloc-bounty-main">
      ${title ? `<b>${esc(title)}</b>` : ''}
      ${t.objective ? `<span class="tloc-bounty-obj">${esc(t.objective)}</span>` : (title ? '' : '—')}
    </span>
  </div>`;
  }).join('');
  const reset = data.bountyExpiry ? `<div class="tloc-sub">Resets in ${locMin(data.bountyExpiry - Date.now())}m</div>` : '';
  return `<div class="tloc-place">${esc(TASK_BOUNTY_ZONE[live.key] || zone.place || '')}</div>${reset}<div class="tloc-bounties">${rows}</div>`;
}
let tlocPop = null, tlocAnchor = null, tlocToken = 0;
function hideTlocPop() { if (tlocPop) { tlocPop.remove(); tlocPop = null; } tlocAnchor = null; }
async function showTlocPop(el) {
  const raw = el.dataset.locLive; if (!raw) return;
  const [kind, key] = raw.split(':');
  tlocAnchor = el;
  const token = ++tlocToken;
  const pop = document.createElement('div');
  pop.className = 'tloc-pop';
  pop.innerHTML = '<div class="tloc-empty">Loading…</div>';
  document.body.appendChild(pop);
  if (tlocPop) tlocPop.remove();
  tlocPop = pop;
  positionTlocPop(el, pop);
  const data = await locLiveData();
  if (token !== tlocToken || tlocAnchor !== el) return; // souris repartie pendant le fetch
  pop.innerHTML = locLiveHTML({ kind, key }, data);
  positionTlocPop(el, pop);
}
// Ancrée au-dessus du chip (position:fixed — un chip peut vivre dans une liste avec overflow,
// cf. même piège déjà documenté pour .rv-hint-pop), recentrée horizontalement, jamais hors écran.
function positionTlocPop(el, pop) {
  const r = el.getBoundingClientRect();
  const pw = pop.offsetWidth || 240;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
  let top = r.top - pop.offsetHeight - 8;
  if (top < 8) top = r.bottom + 8; // pas de place au-dessus → bascule sous le chip
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}
// Délégué sur `document` (posé une fois, survit à tout re-render de #tasksContainer) : souris ET
// clavier (tabindex="0" posé sur le chip → focus-visible suit la même convention que le reste du
// site). `mouseover`/`mouseout` plutôt que enter/leave (ne bubblent pas, delegation impossible).
document.addEventListener('mouseover', (e) => {
  const el = e.target.closest('.tchip.loc.has-live');
  if (el && el !== tlocAnchor) showTlocPop(el);
});
document.addEventListener('mouseout', (e) => {
  const el = e.target.closest('.tchip.loc.has-live');
  if (el && el === tlocAnchor && !el.contains(e.relatedTarget)) hideTlocPop();
});
document.addEventListener('focusin', (e) => {
  const el = e.target.closest('.tchip.loc.has-live');
  if (el && el !== tlocAnchor) showTlocPop(el);
});
document.addEventListener('focusout', (e) => {
  if (e.target.closest('.tchip.loc.has-live') === tlocAnchor) hideTlocPop();
});

function taskChips(t) {
  const chips = [];
  if (t.npc) chips.push(`<span class="tchip npc" data-tip="NPC">👤 ${esc(t.npc)}</span>`);
  if (t.location) {
    // Tooltip live au survol (2026-08-29, demandé : Cetus → day/night, Zariman → liste des
    // bounties) — `data-tip` générique retiré pour CE chip seul quand une donnée live existe (sinon
    // les 2 se superposent, `.tloc-pop` gère alors le survol) ; sans correspondance (Base of
    // Operations, Maroo's Bazaar…) le chip garde son `data-tip="Location"` habituel, inchangé.
    const live = locLiveKind(t.location);
    chips.push(live
      ? `<span class="tchip loc has-live" data-loc-live="${esc(live.kind)}:${esc(live.key)}" tabindex="0">📍 ${esc(t.location)}</span>`
      : `<span class="tchip loc" data-tip="Location">📍 ${esc(t.location)}</span>`);
  }
  if (t.terminal) chips.push(`<span class="tchip" data-tip="Terminal / console">🖥 ${esc(t.terminal)}</span>`);
  if (t.prereq) chips.push(`<span class="tchip prereq" data-tip="Prerequisite">🔒 ${esc(t.prereq)}</span>`);
  if (t.info) chips.push(`<span class="tchip info" data-tip="Info">ℹ ${esc(t.info)}</span>`);
  const alertChip = taskAlertChip(t);
  if (alertChip) chips.push(alertChip);
  return chips.length ? `<div class="task-meta">${chips.join('')}</div>` : '';
}

// Reflète immédiatement l'état d'une cloche (icône + classe), sans re-render complet :
// setTaskFlag ne redessine que sur masquage, donc le clic cloche n'avait aucun retour
// visuel et donnait l'impression d'être inopérant.
function paintBell(btn, on) {
  btn.classList.toggle('on', on);
  btn.textContent = on ? '🔔' : '🔕';
}

// Reflète l'état alerte (pending/done) sur une ligne DÉJÀ montée — ligne (fond) ET puce, sans
// reconstruire le DOM. Réutilisé au montage initial (buildRow), au clic de la case (change ne
// passe pas toujours par renderTasks, cf. setTaskFlag) et à la réconciliation `taskTick` (reset
// auto qui décoche une task sans passer par un clic).
function paintRowAlertState(row, t, done) {
  const rules = taskAlertRules(t);
  const has = !!(rules && rules.length);
  row.classList.toggle('is-alert-pending', has && !done);
  row.classList.toggle('is-alert-done', has && done);
  const chip = row.querySelector(':scope > .task-main > .task-meta > .alert-tag');
  if (chip) {
    chip.classList.toggle('is-pending', !done);
    chip.classList.toggle('is-done', done);
    chip.textContent = done ? '✓ Alert done' : '🔔 Alert';
  }
}

function buildRow(t, isSub) {
  const s = tState(t.id);
  const hidden = s.hidden;
  const row = document.createElement('div');
  row.className = 'task-row' + (isSub ? ' sub' : '') + (hidden ? ' is-hidden' : '') + (t.custom ? ' is-custom' : '');
  row.dataset.id = t.id;

  const checkHTML = `<label class="task-check"><input type="checkbox"><span></span></label>`;
  const icon = t.icon ? `<img class="task-icon" src="${TASK_ICONS}${esc(t.icon)}" alt="" loading="lazy">` : '';
  const countdown = taskSelfReset(t) ? `<div class="task-countdown" data-period><span class="cd-l"></span> <b class="cd-v"></b></div>` : '';
  // Seules les lignes de 1er niveau (pas les sous-tâches) sont réordonnables par glisser-déposer.
  const handle = isSub ? '' : '<span class="drag-handle" data-tip="Drag to reorder" aria-hidden="true">⠿</span>';
  row.innerHTML = `${handle}${checkHTML}${icon}
    <div class="task-main">
      <div class="task-line">${taskTextHTML(t.text)}</div>
      ${taskChips(t)}${countdown}
    </div>
    <div class="task-actions">
      ${t.custom ? '<button class="task-act edit" data-tip="Edit custom task" aria-label="Edit custom task">✎</button>' : ''}
      <button class="task-act bell${s.notify ? ' on' : ''}" data-tip="Notify on each reset" aria-label="Notify on each reset">${s.notify ? '🔔' : '🔕'}</button>
      <button class="task-act eye${hidden ? ' on' : ''}" data-tip="${hidden ? 'Show' : 'Hide'}" aria-label="${hidden ? 'Show task' : 'Hide task'}">${hidden ? '🙈' : '👁'}</button>
    </div>`;

  const cb = $('input', row);
  cb.checked = taskEffective(t);
  paintRowAlertState(row, t, cb.checked);
  cb.addEventListener('change', () => {
    setTaskFlag(t.id, { checked: cb.checked });
    paintRowAlertState(row, t, cb.checked);
  });
  const bell = $('.bell', row);
  bell.addEventListener('click', () => {
    const on = !tState(t.id).notify;
    if (on && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(updateNotifBtn);
    paintBell(bell, on);
    setTaskFlag(t.id, { notify: on });
  });
  $('.eye', row).addEventListener('click', () => setTaskFlag(t.id, { hidden: !tState(t.id).hidden }));
  if (t.custom) $('.edit', row).addEventListener('click', () => openCustomTaskModal(t));
  if (!isSub) wireTaskDrag(row, t.id);
  return row;
}

// Rend une ligne/un groupe glissable (réordonnancement dans sa section). Les éléments
// interactifs (case, boutons, liens) ne déclenchent pas le drag → restent cliquables.
function wireTaskDrag(el, id) {
  el.draggable = true;
  el.addEventListener('dragstart', (e) => {
    if (e.target.closest('input,button,a,label')) { e.preventDefault(); return; }
    taskDragEl = el; taskDidDrop = false;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', id); } catch {}
    requestAnimationFrame(() => el.classList.add('dragging'));
  });
  el.addEventListener('dragend', () => {
    el.classList.remove('dragging');
    taskDragEl = null;
    if (!taskDidDrop) renderTasks(); // drag annulé → restaure l'ordre courant
  });
}

// Élément après lequel insérer le glissé, selon la position verticale du curseur (frères de
// 1er niveau non-glissés uniquement — les sous-tâches d'un groupe ne comptent pas).
function taskDragAfter(list, y) {
  const sibs = [...list.querySelectorAll(':scope > .task-row:not(.dragging), :scope > .task-group:not(.dragging)')];
  let best = { offset: -Infinity, el: null };
  for (const c of sibs) {
    const box = c.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > best.offset) best = { offset, el: c };
  }
  return best.el;
}

// Fait d'une liste de section une zone de dépôt : déplacement DOM live + persistance au drop.
// `list.contains(taskDragEl)` borne le geste à SA section (pas de passage inter-section).
function wireTaskDrop(list) {
  list.addEventListener('dragover', (e) => {
    if (!taskDragEl || !list.contains(taskDragEl)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const after = taskDragAfter(list, e.clientY);
    if (after == null) list.appendChild(taskDragEl);
    else list.insertBefore(taskDragEl, after);
  });
  list.addEventListener('drop', (e) => {
    if (!taskDragEl || !list.contains(taskDragEl)) return;
    e.preventDefault();
    taskDidDrop = true;
    const ids = [...list.children].filter((c) => c.dataset && c.dataset.id).map((c) => c.dataset.id);
    reorderTasks(ids);
  });
}

async function reorderTasks(ids) {
  // Optimiste : pose les positions localement (le prochain renderTasks trie dessus, sans refetch).
  ids.forEach((id, i) => { (taskState[id] || (taskState[id] = { checked: false, checked_at: null, hidden: false, notify: false, position: null })).position = i; });
  try { await api('/api/tasks/reorder', { method: 'PUT', body: { ids } }); }
  catch (e) { toast(e.message); }
  renderTasks();
}

function buildGroup(t) {
  const subs = t.subtasks || [];
  const s = tState(t.id);

  // Groupe entier masqué (via l'œil du groupe) : on le retire et on remonte le compte
  // à la section (parent + tous ses sous-items).
  if (s.hidden && !taskShowHidden) return { el: null, hiddenCount: subs.length + 1 };

  const shown = subs.filter((st) => taskShowHidden || !tState(st.id).hidden);
  const hiddenSubCount = subs.length - shown.length;
  // Masque les sous-tâches déjà validées si l'option est active (réapparaissent au reset).
  const visible = taskHideDone ? shown.filter((st) => !taskEffective(st)) : shown;
  const doneSubCount = shown.length - visible.length;
  const collapsed = groupCollapsed()[t.id];

  const el = document.createElement('div');
  el.className = 'task-group' + (s.hidden ? ' is-hidden' : '') + (collapsed ? ' collapsed' : '');
  el.dataset.id = t.id; // cible du réordonnancement (le groupe se glisse en bloc)
  const icon = t.icon ? `<img class="task-icon" src="${TASK_ICONS}${esc(t.icon)}" alt="" loading="lazy">` : '';
  const head = document.createElement('div');
  head.className = 'task-group-head';
  // Petite flèche pour replier / déplier les sous-items du groupe.
  head.innerHTML = `<span class="drag-handle" data-tip="Drag to reorder" aria-hidden="true">⠿</span><div class="task-group-title">${icon}${taskTextHTML(t.text)}</div>
    ${taskChips(t)}
    <div class="task-actions">
      <button class="task-act bell${s.notify ? ' on' : ''}" data-tip="Notify on each reset" aria-label="Notify on each reset">${s.notify ? '🔔' : '🔕'}</button>
      <button class="task-act eye${s.hidden ? ' on' : ''}" data-tip="${s.hidden ? 'Show group' : 'Hide entire group'}" aria-label="${s.hidden ? 'Show group' : 'Hide entire group'}">${s.hidden ? '🙈' : '👁'}</button>
      <button class="task-act group-toggle" data-tip="Collapse / expand sub-items" aria-label="Collapse or expand sub-items"><span class="chevron">▾</span></button>
    </div>`;
  const bell = $('.bell', head);
  bell.addEventListener('click', () => {
    const on = !tState(t.id).notify;
    if (on && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(updateNotifBtn);
    paintBell(bell, on);
    setTaskFlag(t.id, { notify: on });
  });
  $('.eye', head).addEventListener('click', () => setTaskFlag(t.id, { hidden: !tState(t.id).hidden }));
  // Replier/déplier : depuis la flèche ou le titre. Persisté en local (par groupe).
  const toggle = () => {
    el.classList.toggle('collapsed');
    const c = groupCollapsed();
    c[t.id] = el.classList.contains('collapsed');
    localStorage.setItem('wf_tasks_group_collapsed', JSON.stringify(c));
  };
  $('.group-toggle', head).addEventListener('click', toggle);
  $('.task-group-title', head).addEventListener('click', toggle);
  $('.task-group-title', head).style.cursor = 'pointer';
  el.appendChild(head);

  const sub = document.createElement('div');
  sub.className = 'task-sub-list';
  for (const st of visible) sub.appendChild(buildRow(st, true));
  // Note récapitulative quand des sous-items sont masqués (validés, ou via l'œil).
  if (doneSubCount) {
    const note = document.createElement('div');
    note.className = 'task-sub-note';
    note.textContent = `✓ ${doneSubCount} completed — hidden until reset`;
    sub.appendChild(note);
  }
  if (!taskShowHidden && hiddenSubCount) {
    const note = document.createElement('div');
    note.className = 'task-sub-note';
    note.textContent = `+ ${hiddenSubCount} hidden sub-item(s)`;
    sub.appendChild(note);
  }
  el.appendChild(sub);
  wireTaskDrag(el, t.id);
  return { el, hiddenCount: 0, doneCount: doneSubCount };
}

function groupCollapsed() { return JSON.parse(localStorage.getItem('wf_tasks_group_collapsed') || '{}'); }

// Mise à jour d'un drapeau côté serveur + état local + re-rendu ciblé.
async function setTaskFlag(id, patch) {
  const cur = tState(id);
  const next = { ...cur, ...patch };
  if (patch.checked !== undefined) next.checked_at = patch.checked ? new Date().toISOString() : null;
  taskState[id] = next;
  taskTrack[id] = { lastReset: taskTrack[id]?.lastReset, effective: patch.checked };
  try { await api('/api/tasks/' + encodeURIComponent(id), { method: 'PUT', body: patch }); }
  catch (e) { toast(e.message); }
  // Re-render complet quand la visibilité change : masquage (œil), ou validation alors
  // que « Hide completed » est actif (la tâche cochée doit disparaître aussitôt). Sinon ciblé.
  if (patch.hidden !== undefined || (taskHideDone && patch.checked !== undefined)) renderTasks();
}

// Boucle 1 s : compte à rebours, auto-décochage au reset, notifications.
function taskTick() {
  const now = Date.now();
  const setText = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
  // Compteurs de section (on ne touche qu'au <b>, pas à l'innerHTML du span)
  setText($('.task-reset[data-reset="daily"] b'), fmtDur(nextDailyReset() - now));
  setText($('.task-reset[data-reset="weekly"] b'), fmtDur(lastWeeklyReset() + 7 * T_DAY - now));
  // Tâches : compteurs périodiques + auto-décochage + notifications
  let reappeared = false; // une tâche validée masquée vient de se réinitialiser
  for (const t of leafTasks()) {
    const b = taskBoundaries(t);
    const tr = taskTrack[t.id] || {};
    // Notification au passage d'un reset
    if (tr.lastReset !== undefined && b.lastReset > tr.lastReset && tState(t.id).notify) {
      fireTaskNotif(t);
    }
    // Réconcilie l'affichage de la coche si le reset l'a annulée
    const eff = taskEffective(t);
    if (taskHideDone && tr.effective === true && eff === false) reappeared = true;
    const row = $(`.task-row[data-id="${cssEsc(t.id)}"]`);
    if (row) {
      const cb = $('input', row);
      if (cb && cb.checked !== eff) { cb.checked = eff; paintRowAlertState(row, t, eff); }
      // compte à rebours périodique : mise à jour texte seulement
      const cd = $('[data-period]', row);
      if (cd) {
        const c = rowCountdown(t);
        const cls = 'task-countdown ' + c.cls;
        if (cd.className !== cls) cd.className = cls;
        setText($('.cd-l', cd), c.label);
        setText($('.cd-v', cd), c.val);
      }
      if (t.period) row.classList.toggle('unavailable', !b.available);
    }
    taskTrack[t.id] = { lastReset: b.lastReset, effective: eff };
  }
  if (reappeared) renderTasks(); // les tâches réinitialisées doivent réapparaître dans la liste
}

// Compte à rebours par ligne (tâche à reset propre) : { cls, label, val } — pour mise à jour
// par textContent (pas d'innerHTML, donc pas de recréation de nœuds / clignotement).
function rowCountdown(t) {
  const b = taskBoundaries(t);
  const now = Date.now();
  if (t.period && t.duration) {
    if (b.available) { const ms = b.leave - now; return { cls: ms < T_HOUR ? 'soon' : '', label: 'Available for', val: fmtDur(ms) }; }
    return { cls: 'unavail', label: 'Available in', val: fmtDur(b.nextReset - now) };
  }
  if (!isFinite(b.nextReset)) return { cls: '', label: 'Manual', val: '—' };
  return { cls: '', label: 'Resets in', val: fmtDur(b.nextReset - now) };
}

function fireTaskNotif(t) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (localStorage.getItem('notifMuted') === '1') return;
  const title = t.text.split(':')[0];
  try { new Notification('WARFRAME — task reset', { body: title, tag: 'wf-' + t.id }); } catch {}
}

// Échappe un id pour un sélecteur CSS (les ids sont en [a-z0-9_], donc sûrs, mais on
// reste prudent au cas où CSS.escape existe).
function cssEsc(s) { return window.CSS && CSS.escape ? CSS.escape(s) : s; }

function updateNotifBtn() {
  const b = $('#taskNotifBtn'); if (!b) return;
  if (!('Notification' in window)) { b.hidden = true; return; }
  b.classList.remove('on');
  b.disabled = false;
  if (Notification.permission === 'denied') {
    b.textContent = '🔕 Notifications blocked by browser'; b.disabled = true;
  } else if (Notification.permission === 'granted' && localStorage.getItem('notifMuted') !== '1') {
    b.textContent = '🔔 Notifications enabled'; b.classList.add('on');
  } else if (Notification.permission === 'granted') {
    b.textContent = '🔕 Notifications muted';
  } else {
    b.textContent = '🔔 Enable notifications';
  }
}

function wireTaskToolbar() {
  if (taskToolbarWired) return;
  taskToolbarWired = true;
  $('#taskAddBtn').addEventListener('click', () => openCustomTaskModal(null));
  $('#taskNotifBtn').addEventListener('click', () => {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      const muted = localStorage.getItem('notifMuted') === '1';
      localStorage.setItem('notifMuted', muted ? '0' : '1');
      updateNotifBtn();
    } else {
      Notification.requestPermission().then(updateNotifBtn);
    }
  });
  $('#taskShowHidden').addEventListener('change', (e) => { taskShowHidden = e.target.checked; renderTasks(); });
  const hideDoneCb = $('#taskHideDone');
  hideDoneCb.checked = taskHideDone;
  hideDoneCb.addEventListener('change', (e) => {
    taskHideDone = e.target.checked;
    localStorage.setItem('wf_tasks_hide_done', taskHideDone ? '1' : '0');
    renderTasks();
  });
  // Délégation (les boutons de section perso sont ajoutés dynamiquement par syncCatFilter).
  $('#taskCatFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    taskActiveCat = b.dataset.cat;
    $$('#taskCatFilter button').forEach((x) => x.classList.toggle('on', x === b));
    renderTasks();
  });
  const pop = $('#taskOptsPop');
  $('#taskOptsBtn').addEventListener('click', (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; });
  document.addEventListener('click', (e) => { if (!e.target.closest('.tasks-menu')) pop.hidden = true; });
  pop.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    pop.hidden = true;
    const act = b.dataset.act;
    try {
      if (act === 'unhide') {
        await api('/api/tasks/unhide-all', { method: 'POST' });
        for (const id in taskState) taskState[id].hidden = false;
        toast('Tasks shown');
      } else {
        const scope = act === 'reset-daily' ? 'daily' : act === 'reset-weekly' ? 'weekly' : 'all';
        await api('/api/tasks/reset', { method: 'POST', body: { scope } });
        for (const id in taskState) {
          if (scope === 'all' || id.startsWith(scope)) { taskState[id].checked = false; taskState[id].checked_at = null; }
        }
        toast('Checks reset');
      }
      renderTasks();
    } catch (err) { toast(err.message); }
  });
}

// ---- Éditeur de tâches personnalisées ----
let editingCustomId = null;          // null = création ; id = édition
const ctModal = $('#taskModal');

function ctFormToggle() {
  const cat = $('#ctCategory').value;
  $('#ctPeriodRow').hidden = cat !== 'other';   // cycle « other » (8h, 2d…)
  $('#ctHourRow').hidden = cat !== 'daily';      // reset quotidien à heure fixe (comme la Sortie)
}
function closeCustomTaskModal() { ctModal.hidden = true; }

// Suggestions du datalist : sections natives (Daily/Weekly/Other, rangement direct) + sections perso
// déjà utilisées. L'utilisateur peut aussi saisir un nom neuf pour créer une nouvelle section.
function ctGroupSuggestions() {
  const dl = $('#ctGroupList'); if (!dl) return;
  const seen = new Set(['Daily', 'Weekly', 'Other']);
  for (const cat of ['daily', 'weekly', 'other']) for (const t of taskCat[cat]) if (t.group) seen.add(t.group);
  dl.innerHTML = [...seen].map((n) => `<option value="${esc(n)}">`).join('');
}

function openCustomTaskModal(t) {
  editingCustomId = t ? t.customId : null;
  $('#taskModalTitle').textContent = t ? 'Edit custom task' : 'New custom task';
  $('#ctText').value = t ? t.text : '';
  $('#ctCategory').value = t ? t.category : (taskActiveCat && !taskActiveCat.startsWith('g:') ? taskActiveCat : 'daily');
  $('#ctPeriod').value = t && t.period ? t.period : '';
  $('#ctHour').value = t && t.reset_hour != null ? t.reset_hour : '';
  // Nouvelle tâche depuis une section perso active → pré-remplit la section.
  $('#ctGroup').value = t ? (t.group || '') : (taskActiveCat.startsWith('g:') ? taskActiveCat.slice(2) : '');
  $('#ctLocation').value = t && t.location ? t.location : '';
  $('#ctNpc').value = t && t.npc ? t.npc : '';
  $('#ctInfo').value = t && t.info ? t.info : '';
  $('#ctDelete').hidden = !t;
  ctGroupSuggestions();
  ctFormToggle();
  ctModal.hidden = false;
  $('#ctText').focus();
}

async function saveCustomTask(e) {
  e.preventDefault();
  const body = {
    text: $('#ctText').value.trim(),
    category: $('#ctCategory').value,
    period: $('#ctPeriod').value.trim(),
    reset_hour: $('#ctHour').value.trim(),
    group: $('#ctGroup').value.trim(),
    location: $('#ctLocation').value.trim(),
    npc: $('#ctNpc').value.trim(),
    info: $('#ctInfo').value.trim(),
  };
  if (!body.text) { toast('A title is required'); return; }
  try {
    if (editingCustomId == null) {
      await api('/api/tasks/custom', { method: 'POST', body });
      toast('Task created');
    } else {
      await api('/api/tasks/custom/' + editingCustomId, { method: 'PUT', body });
      toast('Task updated');
    }
    closeCustomTaskModal();
    await loadTasks();
  } catch (err) { toast(err.message); }
}

async function deleteCustomTask() {
  if (editingCustomId == null) return;
  if (!await confirmDialog('Delete this custom task?', { title: 'Delete task' })) return;
  try {
    await api('/api/tasks/custom/' + editingCustomId, { method: 'DELETE' });
    toast('Task deleted');
    closeCustomTaskModal();
    await loadTasks();
  } catch (err) { toast(err.message); }
}

$('#ctCategory').addEventListener('change', ctFormToggle);
$('#taskForm').addEventListener('submit', saveCustomTask);
$('#ctDelete').addEventListener('click', deleteCustomTask);
$('#ctCancel').addEventListener('click', closeCustomTaskModal);
$('#taskModalClose').addEventListener('click', closeCustomTaskModal);
ctModal.addEventListener('click', (e) => { if (e.target === ctModal) closeCustomTaskModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !ctModal.hidden) closeCustomTaskModal(); });

export { loadTasks, startTaskAlertWatcher };
