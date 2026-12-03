// routes/tasks.mjs — checklist Daily/Weekly/Other : /api/tasks (catalogue + état),
// /api/tasks/custom (CRUD perso), /api/tasks/reset, /api/tasks/unhide-all, /api/tasks/:id (flags).

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, TASKS, customTaskToCatalog, normalizeCustomTask, isOwnedCustomTask, validTaskIds } = ctx;

  // GET /api/tasks — catalogue statique (+ tâches perso) + état perso (coché / masqué / notif).
  if (seg[0] === 'tasks' && !seg[1] && method === 'GET') {
    const rows = db.prepare('SELECT task_id,checked,checked_at,hidden,notify,position FROM user_task WHERE user_id=?').all(user.id);
    const state = {};
    for (const r of rows) state[r.task_id] = { checked: !!r.checked, checked_at: r.checked_at, hidden: !!r.hidden, notify: !!r.notify, position: r.position };
    // Les tâches personnalisées sont fusionnées dans la catégorie correspondante : elles
    // suivent ainsi le même rendu et la même logique de reset que le catalogue statique.
    const tasks = { daily: [...TASKS.daily], weekly: [...TASKS.weekly], other: [...TASKS.other] };
    for (const c of db.prepare('SELECT * FROM user_custom_task WHERE user_id=? ORDER BY position,id').all(user.id)) {
      (tasks[c.category] || tasks.other).push(customTaskToCatalog(c));
    }
    return json(res, { tasks, state });
  }

  // ---------- Tâches personnalisées (CRUD) ----------
  if (seg[0] === 'tasks' && seg[1] === 'custom') {
    // POST /api/tasks/custom — crée une tâche perso.
    if (!seg[2] && method === 'POST') {
      const b = await readBody(req);
      const t = normalizeCustomTask(b);
      if (!t) return json(res, { error: 'Invalid task (text and category required).' }, 400);
      const info = db.prepare(`INSERT INTO user_custom_task(user_id,category,text,location,npc,info,period,ref,reset_hour,group_label,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
        .run(user.id, t.category, t.text, t.location, t.npc, t.info, t.period, t.ref, t.reset_hour, t.group_label, new Date().toISOString());
      const row = db.prepare('SELECT * FROM user_custom_task WHERE id=?').get(info.lastInsertRowid);
      return json(res, { task: customTaskToCatalog(row) });
    }
    // PUT /api/tasks/custom/:id — modifie une tâche perso.
    if (seg[2] && method === 'PUT') {
      const id = Number(seg[2]);
      const cur = db.prepare('SELECT * FROM user_custom_task WHERE id=? AND user_id=?').get(id, user.id);
      if (!cur) return json(res, { error: 'unknown task' }, 404);
      const b = await readBody(req);
      const t = normalizeCustomTask(b);
      if (!t) return json(res, { error: 'Invalid task (text and category required).' }, 400);
      db.prepare(`UPDATE user_custom_task SET category=?,text=?,location=?,npc=?,info=?,period=?,reset_hour=?,group_label=? WHERE id=? AND user_id=?`)
        .run(t.category, t.text, t.location, t.npc, t.info, t.period, t.reset_hour, t.group_label, id, user.id);
      // Changement de catégorie → la clé d'état (préfixée par catégorie) doit suivre,
      // sinon le reset par scope et les bornes de reset porteraient sur l'ancienne.
      if (cur.category !== t.category) {
        db.prepare('UPDATE user_task SET task_id=? WHERE user_id=? AND task_id=?')
          .run(`${t.category}_custom_${id}`, user.id, `${cur.category}_custom_${id}`);
      }
      const row = db.prepare('SELECT * FROM user_custom_task WHERE id=?').get(id);
      return json(res, { task: customTaskToCatalog(row) });
    }
    // DELETE /api/tasks/custom/:id — supprime la tâche et son état.
    if (seg[2] && method === 'DELETE') {
      const id = Number(seg[2]);
      const cur = db.prepare('SELECT category FROM user_custom_task WHERE id=? AND user_id=?').get(id, user.id);
      if (!cur) return json(res, { error: 'unknown task' }, 404);
      db.prepare('DELETE FROM user_custom_task WHERE id=? AND user_id=?').run(id, user.id);
      db.prepare('DELETE FROM user_task WHERE user_id=? AND task_id=?').run(user.id, `${cur.category}_custom_${id}`);
      return json(res, { ok: true });
    }
  }

  // POST /api/tasks/reset { scope: 'daily'|'weekly'|'other'|'all' } — décoche un groupe.
  if (seg[0] === 'tasks' && seg[1] === 'reset' && method === 'POST') {
    const b = await readBody(req);
    const scope = b.scope || 'all';
    if (scope === 'all') db.prepare('UPDATE user_task SET checked=0, checked_at=NULL WHERE user_id=?').run(user.id);
    else if (['daily', 'weekly', 'other'].includes(scope)) {
      db.prepare("UPDATE user_task SET checked=0, checked_at=NULL WHERE user_id=? AND task_id LIKE ?").run(user.id, scope + '_%');
    } else return json(res, { error: 'unknown scope' }, 400);
    return json(res, { ok: true });
  }

  // PUT /api/tasks/reorder { ids:[...] } — ordre perso (glisser-déposer) d'une section : position=index
  // pour chaque id fourni (tâche catalogue valide ou tâche perso possédée), sans toucher aux autres
  // drapeaux. Doit précéder le PUT /api/tasks/:id générique (sinon « reorder » y serait un id inconnu).
  if (seg[0] === 'tasks' && seg[1] === 'reorder' && !seg[2] && method === 'PUT') {
    const b = await readBody(req);
    const ids = Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === 'string') : null;
    if (!ids) return json(res, { error: 'ids[] required.' }, 400);
    const up = db.prepare(`INSERT INTO user_task(user_id,task_id,position) VALUES(?,?,?)
      ON CONFLICT(user_id,task_id) DO UPDATE SET position=excluded.position`);
    ids.forEach((id, i) => {
      if (!validTaskIds.has(id) && !isOwnedCustomTask(user.id, id)) return;
      up.run(user.id, id, i);
    });
    return json(res, { ok: true });
  }

  // POST /api/tasks/unhide-all — réaffiche toutes les tâches masquées.
  if (seg[0] === 'tasks' && seg[1] === 'unhide-all' && method === 'POST') {
    db.prepare('UPDATE user_task SET hidden=0 WHERE user_id=?').run(user.id);
    return json(res, { ok: true });
  }

  // PUT /api/tasks/:id { checked?, hidden?, notify? } — met à jour un drapeau.
  if (seg[0] === 'tasks' && seg[1] && !seg[2] && method === 'PUT') {
    const id = seg[1];
    if (!validTaskIds.has(id) && !isOwnedCustomTask(user.id, id)) return json(res, { error: 'unknown task' }, 404);
    const b = await readBody(req);
    const cur = db.prepare('SELECT checked,checked_at,hidden,notify FROM user_task WHERE user_id=? AND task_id=?').get(user.id, id)
      || { checked: 0, checked_at: null, hidden: 0, notify: 0 };
    let checked = b.checked !== undefined ? (b.checked ? 1 : 0) : cur.checked;
    let checked_at = cur.checked_at;
    if (b.checked !== undefined) checked_at = b.checked ? new Date().toISOString() : null;
    const hidden = b.hidden !== undefined ? (b.hidden ? 1 : 0) : cur.hidden;
    const notify = b.notify !== undefined ? (b.notify ? 1 : 0) : cur.notify;
    db.prepare(`INSERT INTO user_task(user_id,task_id,checked,checked_at,hidden,notify) VALUES(?,?,?,?,?,?)
      ON CONFLICT(user_id,task_id) DO UPDATE SET checked=excluded.checked, checked_at=excluded.checked_at, hidden=excluded.hidden, notify=excluded.notify`)
      .run(user.id, id, checked, checked_at, hidden, notify);
    return json(res, { ok: true });
  }
}
