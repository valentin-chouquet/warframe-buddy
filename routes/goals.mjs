// routes/goals.mjs — board Kanban d'objectifs : /api/goals(/reorder|/:id|/:id/steps[/:sid]).
// CRUD scopé user.id, sous-étapes en cascade, placement par priorité.

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody, normalizeGoal, placeGoalByPriority, goalToJson } = ctx;

  if (seg[0] === 'goals') {
    // GET /api/goals — liste complète des objectifs de l'utilisateur (avec sous-étapes).
    if (!seg[1] && method === 'GET') {
      // Tri : statut (todo → in_progress → done) puis position dans la colonne (ordre
      // manuel ; par défaut renseigné par priorité — voir placeGoalByPriority / migration).
      const rows = db.prepare(`SELECT * FROM user_goal WHERE user_id=?
        ORDER BY CASE status WHEN 'todo' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
                 position, id`).all(user.id);
      return json(res, { goals: rows.map(goalToJson) });
    }
    // PUT /api/goals/reorder — réordonne (et déplace) les cartes d'une colonne.
    // Body { status, ids:[...] } : applique status + position=index à chaque objectif
    // possédé. Gère le drag intra-colonne ET le passage d'une colonne à l'autre.
    if (seg[1] === 'reorder' && method === 'PUT') {
      const b = await readBody(req);
      const status = ['todo', 'in_progress', 'done'].includes(b.status) ? b.status : null;
      const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(Number.isInteger) : null;
      if (!status || !ids) return json(res, { error: 'status and ids[] required.' }, 400);
      const own = db.prepare('SELECT done_at FROM user_goal WHERE id=? AND user_id=?');
      const upd = db.prepare('UPDATE user_goal SET status=?, position=?, done_at=? WHERE id=? AND user_id=?');
      const now = new Date().toISOString();
      ids.forEach((id, i) => {
        const row = own.get(id, user.id);
        if (!row) return;
        // done_at : posé à l'entrée dans « done », effacé sinon.
        const done_at = status === 'done' ? (row.done_at || now) : null;
        upd.run(status, i, done_at, id, user.id);
      });
      return json(res, { ok: true });
    }
    // POST /api/goals — crée un objectif.
    if (!seg[1] && method === 'POST') {
      const b = await readBody(req);
      const g = normalizeGoal(b, user.id);
      if (!g) return json(res, { error: 'A title is required.' }, 400);
      const done_at = g.status === 'done' ? new Date().toISOString() : null;
      const info = db.prepare(`INSERT INTO user_goal(user_id,title,notes,item_id,config_id,horizon,priority,status,position,created_at,done_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
        .run(user.id, g.title, g.notes, g.item_id, g.config_id, g.horizon, g.priority, g.status, 0, new Date().toISOString(), done_at);
      placeGoalByPriority(user.id, g.status, info.lastInsertRowid, g.priority);
      const row = db.prepare('SELECT * FROM user_goal WHERE id=?').get(info.lastInsertRowid);
      return json(res, { goal: goalToJson(row) });
    }
    // Au-delà : opérations sur un objectif précis (vérif de propriété systématique).
    const goalId = Number(seg[1]);
    const goal = Number.isInteger(goalId) ? db.prepare('SELECT * FROM user_goal WHERE id=? AND user_id=?').get(goalId, user.id) : null;
    if (!goal) return json(res, { error: 'unknown goal' }, 404);

    // ----- Sous-étapes d'un objectif : /api/goals/:id/steps[/:sid] -----
    if (seg[2] === 'steps') {
      // POST — ajoute une sous-étape.
      if (!seg[3] && method === 'POST') {
        const b = await readBody(req);
        const text = (b.text || '').toString().trim().slice(0, 300);
        if (!text) return json(res, { error: 'Step text required.' }, 400);
        const pos = (db.prepare('SELECT COALESCE(MAX(position),-1)+1 p FROM user_goal_step WHERE goal_id=?').get(goalId)).p;
        db.prepare('INSERT INTO user_goal_step(goal_id,text,done,position) VALUES(?,?,0,?)').run(goalId, text, pos);
        return json(res, { goal: goalToJson(goal) });
      }
      const stepId = Number(seg[3]);
      const step = Number.isInteger(stepId) ? db.prepare('SELECT * FROM user_goal_step WHERE id=? AND goal_id=?').get(stepId, goalId) : null;
      if (!step) return json(res, { error: 'unknown step' }, 404);
      // PUT — coche/décoche ou renomme une sous-étape.
      if (method === 'PUT') {
        const b = await readBody(req);
        const done = b.done !== undefined ? (b.done ? 1 : 0) : step.done;
        const text = b.text !== undefined ? (b.text || '').toString().trim().slice(0, 300) || step.text : step.text;
        db.prepare('UPDATE user_goal_step SET done=?, text=? WHERE id=?').run(done, text, stepId);
        return json(res, { goal: goalToJson(goal) });
      }
      // DELETE — supprime une sous-étape.
      if (method === 'DELETE') {
        db.prepare('DELETE FROM user_goal_step WHERE id=?').run(stepId);
        return json(res, { goal: goalToJson(goal) });
      }
    }

    // PUT /api/goals/:id — modifie l'objectif (titre, notes, item, priorité, statut).
    if (!seg[2] && method === 'PUT') {
      const b = await readBody(req);
      const g = normalizeGoal(b, user.id);
      if (!g) return json(res, { error: 'A title is required.' }, 400);
      // done_at : posé au passage à « done », effacé si on en sort.
      let done_at = goal.done_at;
      if (g.status === 'done' && goal.status !== 'done') done_at = new Date().toISOString();
      if (g.status !== 'done') done_at = null;
      db.prepare('UPDATE user_goal SET title=?,notes=?,item_id=?,config_id=?,horizon=?,priority=?,status=?,done_at=? WHERE id=?')
        .run(g.title, g.notes, g.item_id, g.config_id, g.horizon, g.priority, g.status, done_at, goalId);
      // Changement de statut via la modale → on (re)place la carte par priorité dans la
      // colonne cible (l'ordre manuel intra-colonne, lui, n'est pas touché par une édition).
      if (g.status !== goal.status) placeGoalByPriority(user.id, g.status, goalId, g.priority);
      const row = db.prepare('SELECT * FROM user_goal WHERE id=?').get(goalId);
      return json(res, { goal: goalToJson(row) });
    }
    // DELETE /api/goals/:id — supprime l'objectif (sous-étapes en cascade).
    if (!seg[2] && method === 'DELETE') {
      db.prepare('DELETE FROM user_goal WHERE id=?').run(goalId);
      return json(res, { ok: true });
    }
  }
}
