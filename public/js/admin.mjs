// Généré par découpage de app.js (cf. CLAUDE.md « Architecture front »).
import { $, esc, api, toast, confirmDialog, refreshStats } from './core.mjs';

// ============ ADMIN ============
async function loadAdmin() {
  try {
    const { users } = await api('/api/admin/users');
    $('#adminUserCount').textContent = `${users.length} account${users.length > 1 ? 's' : ''}`;
    const wrap = $('#adminUsers'); wrap.innerHTML = '';
    for (const u of users) wrap.appendChild(adminUserRow(u));
  } catch (e) { toast(e.message); }
  loadMarketState();
  loadReimportState(); // retrouve un ré-import lancé ailleurs / avant fermeture de l'onglet
}

// ============ PRIX WARFRAME.MARKET ============
// Le serveur rafraîchit seul, une fois par heure, et persiste son cache (`meta.wm_prices`) : ni une
// visite de l'onglet Syndicates ni un redémarrage ne relancent le tour. Ici : l'état du cache et le
// seul déclencheur manuel. Tant qu'un tour est en cours on repolle (il dure ~5 min et publie au fil).
let marketTimer = null;

function marketAgo(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

const marketBtns = () => [$('#marketRefreshFastBtn'), $('#marketRefreshFullBtn')];

async function loadMarketState() {
  clearTimeout(marketTimer);
  const el = $('#marketState');
  if (!el) return;
  let d;
  try { d = await api('/api/admin/market'); } catch { el.textContent = 'unavailable'; return; }
  const priced = `${d.count} offer${d.count > 1 ? 's' : ''} priced`;
  el.textContent = d.refreshing ? `${priced} · refreshing…`
    : d.fetchedAt ? `${priced} · updated ${marketAgo(d.fetchedAt)}`
    : 'never fetched';
  for (const b of marketBtns()) if (b) b.disabled = !!d.refreshing;
  if (d.refreshing) marketTimer = setTimeout(loadMarketState, 10000);
}

// `scope` : 'fast' = syndicats + reliques disponibles ; 'full' = tout (pièces vaultées comprises).
async function refreshMarket(scope) {
  for (const b of marketBtns()) if (b) b.disabled = true;
  try {
    await api(`/api/admin/market/refresh?scope=${scope}`, { method: 'POST' });
    toast(scope === 'full' ? 'Full price refresh started' : 'Price refresh started');
  } catch (e) { toast(e.message); }
  loadMarketState();
}

$('#marketRefreshFastBtn').addEventListener('click', () => refreshMarket('fast'));
$('#marketRefreshFullBtn').addEventListener('click', () => refreshMarket('full'));

function adminUserRow(u) {
  const el = document.createElement('div');
  el.className = 'auser' + (u.isSelf ? ' self' : '');
  el.innerHTML = `
    <div class="auser-main">
      <span class="auser-name">${esc(u.username)}${u.isAdmin ? '<span class="badge-admin">admin</span>' : ''}${u.isSelf ? '<span class="badge-self">you</span>' : ''}</span>
      <span class="auser-meta">${u.owned} owned · ${u.configs} config${u.configs > 1 ? 's' : ''} · created ${new Date(u.created_at).toLocaleDateString('en-US')}</span>
    </div>
    <div class="auser-actions">
      <button class="btn ghost small viewprofile">View profile</button>
      <button class="btn ghost small reset">Reset password</button>
      <button class="btn danger ghost small del"${u.isSelf ? ' disabled title="You cannot delete your own account"' : ''}>Delete</button>
    </div>`;

  $('.viewprofile', el).addEventListener('click', () => { location.hash = '#players/' + encodeURIComponent(u.username); });

  $('.reset', el).addEventListener('click', async () => {
    const pw = prompt(`New password for "${u.username}" (min. 6 characters):`);
    if (pw == null) return;
    if (pw.length < 6) return toast('Password too short (min. 6 characters).');
    try {
      await api(`/api/admin/users/${u.id}/password`, { method: 'POST', body: { password: pw } });
      toast(`Password for ${u.username} reset`);
    } catch (e) { toast(e.message); }
  });

  if (!u.isSelf) $('.del', el).addEventListener('click', async () => {
    if (!await confirmDialog(`Delete account "${u.username}" and ALL its data (ownership, configs, Helminth)? This action is irreversible.`, { title: 'Delete account' })) return;
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      toast(`Account ${u.username} deleted`);
      loadAdmin();
    } catch (e) { toast(e.message); }
  });
  return el;
}

// Ré-import du catalogue : le serveur le lance en TÂCHE DE FOND et rend la main tout de suite
// (202) — l'enrich dure ~20-60 s (batching wiki 2026-07-18 ; ex ~12-14 min). On repolle son état
// (même patron que loadMarketState) : le job survit à la fermeture de l'onglet, et rouvrir
// l'admin pendant un import le retrouve « en cours ».
let reimportTimer = null;

async function loadReimportState({ toastOnDone = false } = {}) {
  clearTimeout(reimportTimer);
  const btn = $('#reimportBtn'); const out = $('#reimportOut');
  if (!btn) return;
  let d;
  try { d = await api('/api/admin/reimport'); } catch { return; }
  btn.disabled = !!d.running;
  btn.textContent = d.running ? '⏳ Importing…' : '↻ Re-import catalog';
  if (d.running) {
    const sec = Math.round((Date.now() - d.startedAt) / 1000);
    out.textContent = `Import in progress… (${sec}s, usually under a minute)`;
    out.hidden = false;
    reimportTimer = setTimeout(() => loadReimportState({ toastOnDone: true }), 5000);
    return;
  }
  if (!d.finishedAt) return; // aucun import depuis le démarrage du serveur
  out.textContent = d.error ? 'Import failed: ' + d.error : (d.summary || 'Import complete.');
  out.hidden = false;
  if (toastOnDone) { toast(d.error ? 'Import failed' : 'Catalog re-imported'); refreshStats(); }
}

$('#reimportBtn').addEventListener('click', async () => {
  if (!await confirmDialog('Re-import the entire catalog from Public Export?', { title: 'Re-import catalog', confirmLabel: 'Re-import', danger: false })) return;
  const out = $('#reimportOut');
  try {
    await api('/api/admin/reimport', { method: 'POST' });
    toast('Import started');
    loadReimportState({ toastOnDone: true });
  } catch (e) {
    out.textContent = e.message; out.hidden = false;
    toast('Import failed');
  }
});

export { loadAdmin };
