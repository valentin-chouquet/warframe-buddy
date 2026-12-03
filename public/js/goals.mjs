// Généré par découpage de app.js (cf. CLAUDE.md « Architecture front »).
import { $, $$, esc, api, toast, confirmDialog, imgTile } from './core.mjs';

// ============ GOALS / TO-DO ============
let goalsAll = [];
let goalHorizonFilter = '';
let goalDragEl = null;     // élément DOM de la carte en cours de glisser-déposer
let goalDidDrop = false;   // un drop a-t-il eu lieu (sinon dragend restaure l'ordre)
const PRIO = { 2: { l: 'High', c: 'high' }, 1: { l: 'Medium', c: 'med' }, 0: { l: 'Low', c: 'low' } };
const HORIZON = { short: { l: 'Short', c: 'short' }, mid: { l: 'Mid', c: 'mid' }, long: { l: 'Long', c: 'long' } };
const GOAL_GROUPS = [['todo', 'To Do'], ['in_progress', 'In Progress'], ['done', 'Done']];
const GOAL_HISTORY_DAYS = 7;
let goalsShowHistory = localStorage.getItem('wf_goals_show_history') === '1';

async function loadGoals() {
  goalsAll = (await api('/api/goals')).goals;
  renderGoals();
}

// Un objectif terminé depuis plus de GOAL_HISTORY_DAYS jours quitte la colonne Done pour
// la section History (repliée par défaut) — done_at reste la même donnée, pure question
// d'affichage/regroupement, jamais un statut ou une colonne distincte côté serveur.
function isHistoryGoal(g) {
  if (g.status !== 'done' || !g.done_at) return false;
  const ms = Date.now() - new Date(g.done_at).getTime();
  return ms >= GOAL_HISTORY_DAYS * 86400000;
}
function replaceGoal(goal) {
  const i = goalsAll.findIndex((x) => x.id === goal.id);
  if (i >= 0) goalsAll[i] = goal; else goalsAll.push(goal);
}

function renderGoals() {
  const cont = $('#goalsContainer');
  cont.innerHTML = '';
  $('#goalsEmpty').hidden = goalsAll.length > 0;
  if (goalsAll.length) {
    const board = document.createElement('div');
    board.className = 'goal-board';
    for (const [key, label] of GOAL_GROUPS) {
      const items = goalsAll.filter((g) => g.status === key && (!goalHorizonFilter || g.horizon === goalHorizonFilter)
        && !(key === 'done' && isHistoryGoal(g)));
      const col = document.createElement('div');
      col.className = 'goal-col goal-col-' + key;
      const h = document.createElement('h3');
      h.className = 'goal-col-head';
      h.innerHTML = `${label} <span class="count">${items.length}</span>`;
      col.appendChild(h);
      const body = document.createElement('div');
      body.className = 'goal-col-body';
      body.dataset.status = key;
      if (items.length) items.forEach((g) => body.appendChild(goalCard(g)));
      else {
        const empty = document.createElement('div');
        empty.className = 'goal-col-empty';
        empty.textContent = 'Drop goals here';
        body.appendChild(empty);
      }
      wireDropZone(body, key);
      col.appendChild(body);
      board.appendChild(col);
    }
    cont.appendChild(board);
  }
  renderGoalsHistory();
}

function renderGoalsHistory() {
  const wrap = $('#goalsHistory');
  const items = goalsAll.filter((g) => isHistoryGoal(g) && (!goalHorizonFilter || g.horizon === goalHorizonFilter));
  wrap.hidden = !items.length;
  if (!items.length) return;
  $('#goalsHistoryCount').textContent = items.length;
  const toggle = $('#goalsHistoryToggle');
  toggle.setAttribute('aria-expanded', String(goalsShowHistory));
  toggle.classList.toggle('is-open', goalsShowHistory);
  const body = $('#goalsHistoryBody');
  body.hidden = !goalsShowHistory;
  body.innerHTML = '';
  if (!goalsShowHistory) return;
  const grid = document.createElement('div');
  grid.className = 'goal-history-grid';
  items.forEach((g) => grid.appendChild(goalCard(g)));
  body.appendChild(grid);
}

// Renvoie la carte avant laquelle insérer la carte glissée (selon la position verticale
// du curseur), ou null pour insérer en fin de colonne.
function getDragAfter(body, y) {
  const cards = [...body.querySelectorAll('.goal-card:not(.dragging)')];
  let best = { offset: -Infinity, el: null };
  for (const c of cards) {
    const box = c.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > best.offset) best = { offset, el: c };
  }
  return best.el;
}

// Branche une colonne comme cible de dépôt : réordonnancement live (déplacement DOM de la
// carte glissée) + persistance au drop (status de la colonne + nouvel ordre des cartes).
function wireDropZone(body, status) {
  body.addEventListener('dragover', (e) => {
    if (!goalDragEl) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    body.classList.add('drag-over');
    const empty = body.querySelector('.goal-col-empty');
    if (empty) empty.remove();
    const after = getDragAfter(body, e.clientY);
    if (after == null) body.appendChild(goalDragEl);
    else body.insertBefore(goalDragEl, after);
  });
  body.addEventListener('dragleave', (e) => {
    if (!body.contains(e.relatedTarget)) body.classList.remove('drag-over');
  });
  body.addEventListener('drop', (e) => {
    e.preventDefault();
    body.classList.remove('drag-over');
    goalDidDrop = true;
    const ids = [...body.querySelectorAll('.goal-card')].map((c) => Number(c.dataset.goalId));
    reorderColumn(status, ids);
  });
}

async function reorderColumn(status, ids) {
  try { await api('/api/goals/reorder', { method: 'PUT', body: { status, ids } }); }
  catch (e) { toast(e.message); }
  await loadGoals(); // recharge l'ordre canonique + statuts/compteurs
}

function goalCard(g) {
  const p = PRIO[g.priority] || PRIO[1];
  const h = HORIZON[g.horizon] || HORIZON.mid;
  const card = document.createElement('div');
  card.className = `goal-card prio-${p.c} status-${g.status}`;
  card.dataset.goalId = g.id;
  card.draggable = true;
  card.addEventListener('dragstart', (e) => {
    // Laisse les champs/boutons/cases à cocher utilisables (pas de drag depuis eux).
    if (e.target.closest('input,textarea,button,a,label')) { e.preventDefault(); return; }
    goalDragEl = card;
    goalDidDrop = false;
    e.dataTransfer.effectAllowed = 'move';
    // Safari exige des données pour démarrer le drag.
    try { e.dataTransfer.setData('text/plain', String(g.id)); } catch {}
    requestAnimationFrame(() => card.classList.add('dragging'));
  });
  card.addEventListener('dragend', () => {
    card.classList.remove('dragging');
    goalDragEl = null;
    // Drag annulé (drop hors colonne / Échap) : on restaure l'ordre canonique du board.
    if (!goalDidDrop) loadGoals();
  });

  // En-tête compacté (2026-09-16, demandé « réduis encore, tu peux revoir le layout ») : les
  // badges priorité/horizon rejoignent la ligne du titre (au lieu d'une rangée dédiée au-dessus)
  // et les actions Edit/Delete montent en icônes dans le coin haut-droit de l'en-tête — l'ex-pied
  // de carte (filet + rangée de boutons texte) disparaît entièrement, gain net d'une section.
  const head = document.createElement('div');
  head.className = 'goal-head';
  const handle = document.createElement('span');
  handle.className = 'drag-handle'; handle.textContent = '⠿'; handle.title = 'Drag to move';
  head.appendChild(handle);
  if (g.item) head.appendChild(imgTile(g.item, 'goal-thumb'));
  const htxt = document.createElement('div');
  htxt.className = 'goal-head-txt';
  const itemLine = g.item
    ? `<span class="goal-item-name">${esc(g.item.name)}${g.config ? ` · <em>${esc(g.config.name)}</em>` : ''}</span>`
    : '';
  htxt.innerHTML = `<div class="goal-title-row">`
    + `<h4 class="goal-title" data-tip="${esc(g.title)}">${esc(g.title)}</h4>`
    + `<span class="goal-prio prio-${p.c}">${p.l}</span>`
    + `<span class="goal-horizon hz-${h.c}">⏱ ${h.l}</span>`
    + `</div>${itemLine}`;
  head.appendChild(htxt);
  const actions = document.createElement('div');
  actions.className = 'goal-head-actions';
  const edit = document.createElement('button');
  edit.type = 'button'; edit.className = 'goal-icon-btn goal-edit'; edit.title = 'Edit'; edit.setAttribute('aria-label', 'Edit goal');
  edit.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  edit.addEventListener('click', () => openGoalModal(g));
  const del = document.createElement('button');
  del.type = 'button'; del.className = 'goal-icon-btn goal-del'; del.title = 'Delete'; del.setAttribute('aria-label', 'Delete goal');
  del.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<polyline points="3 6 5 6 21 6"/>'
    + '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>'
    + '<path d="M10 11v6M14 11v6"/>'
    + '<path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/></svg>';
  del.addEventListener('click', () => removeGoal(g));
  actions.append(edit, del);
  head.appendChild(actions);
  card.appendChild(head);

  if (g.notes) {
    const n = document.createElement('p');
    n.className = 'goal-notes';
    n.textContent = g.notes;
    n.dataset.tip = g.notes;
    card.appendChild(n);
  }

  // Progression + sous-étapes REGROUPÉES dans un seul conteneur (au lieu de 2 enfants directs
  // de la carte) : économise le gap de la carte entre les deux quand une barre de progression
  // existe, sans rien changer d'autre à leur contenu.
  const stepsWrap = document.createElement('div');
  stepsWrap.className = 'goal-steps-wrap';

  if (g.progress.total) {
    const pct = Math.round((100 * g.progress.done) / g.progress.total);
    const pr = document.createElement('div');
    pr.className = 'goal-progress' + (g.progress.done === g.progress.total ? ' complete' : '');
    const bar = document.createElement('div');
    bar.className = 'goal-bar';
    const fill = document.createElement('span');
    // Largeur posée via le CSSOM (et non un attribut style="" inline, bloqué par la CSP
    // `style-src 'self'`) → la barre reflète bien la progression réelle.
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    const lbl = document.createElement('span');
    lbl.className = 'goal-prog-l';
    lbl.textContent = `${g.progress.done}/${g.progress.total}`;
    pr.append(bar, lbl);
    stepsWrap.appendChild(pr);
  }

  const steps = document.createElement('div');
  steps.className = 'goal-steps';
  g.steps.forEach((s) => {
    const row = document.createElement('label');
    row.className = 'goal-step' + (s.done ? ' done' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = s.done;
    cb.addEventListener('change', () => toggleStep(g, s, cb.checked));
    const tx = document.createElement('span');
    tx.className = 'goal-step-txt'; tx.textContent = s.text;
    const del2 = document.createElement('button');
    del2.type = 'button'; del2.className = 'goal-step-x'; del2.textContent = '✕';
    del2.addEventListener('click', (e) => { e.preventDefault(); deleteStep(g, s); });
    row.append(cb, tx, del2);
    steps.appendChild(row);
  });
  // « + Add step » replié par défaut (bouton texte discret) : révèle le vrai champ au clic au
  // lieu de garder un input toujours ouvert sur CHAQUE carte — gain net sur les cartes qui ne
  // reçoivent pas de sous-étape à cet instant précis (l'écrasante majorité, à tout instant donné).
  // Le re-render déjà déclenché par chaque addStep() remet de toute façon le bouton replié, donc
  // ce toggle ne retire aucune capacité déjà là (ajouter un 2ᵉ sous-pas exigeait déjà de recliquer
  // dans l'input, qui perdait le focus au même re-render).
  const addToggle = document.createElement('button');
  addToggle.type = 'button'; addToggle.className = 'goal-step-addbtn'; addToggle.textContent = '+ Add step';
  const addRow = document.createElement('div');
  addRow.className = 'goal-step-add'; addRow.hidden = true;
  const inp = document.createElement('input');
  inp.type = 'text'; inp.placeholder = 'Add a sub-step…'; inp.maxLength = 300;
  inp.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = inp.value.trim();
    if (v) addStep(g, v);
  });
  addRow.appendChild(inp);
  addToggle.addEventListener('click', () => { addToggle.hidden = true; addRow.hidden = false; inp.focus(); });
  steps.append(addToggle, addRow);
  stepsWrap.appendChild(steps);
  card.appendChild(stepsWrap);

  return card;
}

async function toggleStep(g, s, done) {
  try { replaceGoal((await api(`/api/goals/${g.id}/steps/${s.id}`, { method: 'PUT', body: { done } })).goal); renderGoals(); }
  catch (e) { toast(e.message); }
}
async function addStep(g, text) {
  try { replaceGoal((await api(`/api/goals/${g.id}/steps`, { method: 'POST', body: { text } })).goal); renderGoals(); }
  catch (e) { toast(e.message); }
}
async function deleteStep(g, s) {
  try { replaceGoal((await api(`/api/goals/${g.id}/steps/${s.id}`, { method: 'DELETE' })).goal); renderGoals(); }
  catch (e) { toast(e.message); }
}
async function removeGoal(g) {
  if (!await confirmDialog('Delete this goal?', { title: 'Delete goal' })) return;
  try {
    await api('/api/goals/' + g.id, { method: 'DELETE' });
    goalsAll = goalsAll.filter((x) => x.id !== g.id);
    renderGoals();
    toast('Goal deleted');
  } catch (e) { toast(e.message); }
}

// ---- Éditeur d'objectif (création / édition) ----
let editingGoalId = null;
let goalChosenItem = null;       // { id, name, slot, image_name, is_prime, configs:[{id,name}] }
let goalChosenConfigId = null;   // config liée pré-sélectionnée (édition)
let goalItemSearchT;
const goalModal = $('#goalModal');

function closeGoalModal() { goalModal.hidden = true; }

function openGoalModal(g) {
  editingGoalId = g ? g.id : null;
  $('#goalModalTitle').textContent = g ? 'Edit goal' : 'New goal';
  $('#gTitle').value = g ? g.title : '';
  $('#gStatus').value = g ? g.status : 'todo';
  $('#gPriority').value = g ? String(g.priority) : '1';
  $('#gHorizon').value = g ? g.horizon : (goalHorizonFilter || 'mid');
  ['#gStatus', '#gPriority', '#gHorizon'].forEach((s) => $(s).csync && $(s).csync());
  $('#gNotes').value = g && g.notes ? g.notes : '';
  goalChosenItem = g && g.item ? { ...g.item } : null; // g.item.configs fourni par le serveur
  goalChosenConfigId = g && g.config_id ? g.config_id : null;
  $('#gItemSearch').value = '';
  $('#gItemResults').hidden = true;
  renderGoalChosen();
  $('#gDelete').hidden = !g;
  goalModal.hidden = false;
  $('#gTitle').focus();
}

// Sélecteur de config : visible seulement si l'item lié possède au moins une config.
function renderGoalConfigSelect() {
  const row = $('#gConfigRow');
  const sel = $('#gConfig');
  const cfgs = (goalChosenItem && goalChosenItem.configs) || [];
  if (!goalChosenItem || !cfgs.length) {
    row.hidden = true;
    sel.innerHTML = '<option value="">— Whole item —</option>';
    if (sel.csync) sel.csync();
    return;
  }
  sel.innerHTML = '<option value="">— Whole item —</option>'
    + cfgs.map((c) => `<option value="${c.id}" ${c.id === goalChosenConfigId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  row.hidden = false;
  if (sel.csync) sel.csync();
}

function renderGoalChosen() {
  const box = $('#gItemChosen');
  const search = $('#gItemSearch');
  if (!goalChosenItem) {
    box.hidden = true; box.innerHTML = ''; search.hidden = false;
    renderGoalConfigSelect();
    return;
  }
  box.hidden = false;
  box.innerHTML = `<span class="goal-chip-name">${esc(goalChosenItem.name)} <small>${esc(goalChosenItem.slot || '')}</small></span>`
    + `<button type="button" class="goal-chip-x" id="gItemClear" aria-label="Remove">✕</button>`;
  $('#gItemClear').addEventListener('click', () => { goalChosenItem = null; goalChosenConfigId = null; renderGoalChosen(); });
  search.hidden = true;
  renderGoalConfigSelect();
}

async function searchGoalItems(q) {
  try {
    const { items } = await api('/api/catalog?' + new URLSearchParams({ q }));
    const box = $('#gItemResults');
    box.innerHTML = '';
    items.slice(0, 8).forEach((it) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'goal-item-opt';
      b.innerHTML = `<span>${esc(it.name)}</span><small>${esc(it.slot)}</small>`;
      b.addEventListener('click', () => {
        const configs = (it.configs && it.configs.list ? it.configs.list : []).map((c) => ({ id: c.id, name: c.name }));
        goalChosenItem = { id: it.id, name: it.name, slot: it.slot, image_name: it.image_name, is_prime: it.is_prime, configs };
        goalChosenConfigId = null; // nouvel item → on repart sans config
        box.hidden = true;
        renderGoalChosen();
      });
      box.appendChild(b);
    });
    box.hidden = items.length === 0;
  } catch { /* recherche silencieuse */ }
}

async function saveGoal(e) {
  e.preventDefault();
  const cfgVal = $('#gConfig').value;
  const body = {
    title: $('#gTitle').value.trim(),
    status: $('#gStatus').value,
    priority: Number($('#gPriority').value),
    horizon: $('#gHorizon').value,
    notes: $('#gNotes').value.trim(),
    item_id: goalChosenItem ? goalChosenItem.id : null,
    config_id: goalChosenItem && cfgVal ? Number(cfgVal) : null,
  };
  if (!body.title) { toast('A title is required'); return; }
  try {
    if (editingGoalId == null) { await api('/api/goals', { method: 'POST', body }); toast('Goal created'); }
    else { await api('/api/goals/' + editingGoalId, { method: 'PUT', body }); toast('Goal updated'); }
    closeGoalModal();
    await loadGoals();
  } catch (err) { toast(err.message); }
}

async function deleteGoalFromModal() {
  if (editingGoalId == null) return;
  if (!await confirmDialog('Delete this goal?', { title: 'Delete goal' })) return;
  try {
    await api('/api/goals/' + editingGoalId, { method: 'DELETE' });
    toast('Goal deleted');
    closeGoalModal();
    await loadGoals();
  } catch (err) { toast(err.message); }
}

$('#goalAddBtn').addEventListener('click', () => openGoalModal(null));
$$('#goalHorizonFilter button').forEach((b) => b.addEventListener('click', () => {
  goalHorizonFilter = b.dataset.v;
  $$('#goalHorizonFilter button').forEach((x) => x.classList.toggle('on', x === b));
  renderGoals();
}));
$('#goalsHistoryToggle').addEventListener('click', () => {
  goalsShowHistory = !goalsShowHistory;
  localStorage.setItem('wf_goals_show_history', goalsShowHistory ? '1' : '0');
  renderGoalsHistory();
});
$('#goalForm').addEventListener('submit', saveGoal);
$('#gCancel').addEventListener('click', closeGoalModal);
$('#goalModalClose').addEventListener('click', closeGoalModal);
$('#gDelete').addEventListener('click', deleteGoalFromModal);
goalModal.addEventListener('click', (e) => { if (e.target === goalModal) closeGoalModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !goalModal.hidden) closeGoalModal(); });
$('#gItemSearch').addEventListener('input', (e) => {
  clearTimeout(goalItemSearchT);
  const q = e.target.value.trim();
  if (q.length < 2) { $('#gItemResults').hidden = true; return; }
  goalItemSearchT = setTimeout(() => searchGoalItems(q), 220);
});

export { loadGoals };
