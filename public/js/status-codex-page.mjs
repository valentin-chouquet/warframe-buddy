// status-codex-page.mjs — point d'entrée de la page autonome status-codex.html (CSP script-src
// 'self' interdit tout script inline, même type="module" : ce mount doit vivre dans un fichier).
import { mountStatusCodex } from './status-codex.mjs';
mountStatusCodex(document.getElementById('statusCodexBody'));
