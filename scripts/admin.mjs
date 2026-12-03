// scripts/admin.mjs — Command-line account management (no web admin interface).
// Safe to run while the server is running: SQLite (WAL) serializes writes.
//
// In Docker container:
//   docker compose exec app node --experimental-sqlite scripts/admin.mjs list
//   docker compose exec app node --experimental-sqlite scripts/admin.mjs passwd <username> <password>
//   docker compose exec app node --experimental-sqlite scripts/admin.mjs delete <username>
//   docker compose exec app node --experimental-sqlite scripts/admin.mjs rename <old> <new>
//
// Locally (outside Docker): node --experimental-sqlite scripts/admin.mjs <command>

import { listUsers, setPassword, deleteUser, renameUser, userExists, setAdmin, clearNewBadges } from '../src/auth.mjs';

const [cmd, a, b] = process.argv.slice(2);
const die = (msg) => { console.error('✘ ' + msg); process.exit(1); };

switch (cmd) {
  case 'list': {
    const users = listUsers();
    if (!users.length) { console.log('No accounts.'); break; }
    for (const u of users) console.log(`#${u.id}\t${u.username}${u.is_admin ? '  [admin]' : ''}\t(created ${u.created_at})`);
    console.log(`\n${users.length} account(s).`);
    break;
  }
  case 'grant': {
    if (!a) die('Usage: grant <username>');
    if (!setAdmin(a, true)) die(`No account named "${a}".`);
    console.log(`✔ "${a}" is now an administrator.`);
    break;
  }
  case 'revoke': {
    if (!a) die('Usage: revoke <username>');
    if (!setAdmin(a, false)) die(`No account named "${a}".`);
    console.log(`✔ "${a}" is no longer an administrator.`);
    break;
  }
  case 'passwd': {
    if (!a || !b) die('Usage: passwd <username> <new_password>');
    if (b.length < 6) die('Password must be at least 6 characters.');
    if (!setPassword(a, b)) die(`No account named "${a}".`);
    console.log(`✔ Password for "${a}" updated. Their sessions have been invalidated.`);
    break;
  }
  case 'delete': {
    if (!a) die('Usage: delete <username>');
    if (!deleteUser(a)) die(`No account named "${a}".`);
    console.log(`✔ Account "${a}" deleted (with its progress, configs and Helminth).`);
    break;
  }
  case 'rename': {
    if (!a || !b) die('Usage: rename <old_username> <new_username>');
    if (!userExists(a)) die(`No account named "${a}".`);
    if (userExists(b)) die(`The username "${b}" is already taken.`);
    if (!renameUser(a, b)) die('Rename failed.');
    console.log(`✔ "${a}" renamed to "${b}".`);
    break;
  }
  case 'clear-new': {
    // Éteint le point de notification "New" resté allumé indéfiniment sur un compte (typiquement
    // après un premier gros import — des centaines de lignes marquées neuves d'un coup, aucune
    // façon réaliste de toutes les survoler une par une). Ne touche QUE l'état "vu/pas vu" —
    // aucune donnée de jeu, build ou possession n'est modifiée.
    if (!a) die('Usage: clear-new <username>');
    const counts = clearNewBadges(a);
    if (!counts) die(`No account named "${a}".`);
    const total = Object.values(counts).reduce((s, n) => s + n, 0);
    if (!total) { console.log(`✔ "${a}" had no "New" badges left to clear.`); break; }
    console.log(`✔ Cleared ${total} "New" badge(s) for "${a}": ` +
      Object.entries(counts).filter(([, n]) => n).map(([t, n]) => `${t}=${n}`).join(', '));
    break;
  }
  default:
    console.log(`Account management — Warframe Buddy

Commands:
  list                            list accounts (with admin status)
  grant <username>                promote account to administrator
  revoke <username>               remove administrator status
  passwd <username> <password>    change password (invalidates sessions)
  delete <username>               delete an account and ALL its data
  rename <old> <new>              rename an account
  clear-new <username>            clear the "New" notification badge (display state only)`);
    if (cmd) process.exit(1);
}
