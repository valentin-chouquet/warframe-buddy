# Warframe Buddy

Suivi de ton arsenal WARFRAME : Warframes, armes, compagnons, Archwing — avec
**comptes utilisateurs**, **configurations (loadouts)** par objet, suivi des
**aptitudes Helminth** et **versions du jeu** (mainline / hotfix).

Application **zéro dépendance npm** : serveur HTTP natif Node.js + base SQLite
intégrée (`node:sqlite`) + front vanilla (HTML/CSS/JS). Le catalogue est
enrichi depuis le **Public Export** de Warframe (données communautaires WFCD).

---

## Prérequis

- **Node.js ≥ 22.5** (utilise le module natif `node:sqlite`, encore expérimental →
  flag `--experimental-sqlite`, déjà inclus dans les scripts npm).

## Installation & lancement

```bash
npm run enrich     # 1) construit/peuple la base (catalogue + versions + abilities)
npm start          # 2) démarre le serveur
```

Puis ouvre **http://localhost:3000**. Crée un compte depuis l'écran d'accueil,
et c'est parti.

> Astuce : après une mise à jour du jeu, relance `npm run enrich` pour
> rafraîchir le catalogue et la liste des versions.

---

## Comptes & connexion

- Chaque personne crée un **compte local** (pseudo + mot de passe) ; sa
  progression (possession, configs, Helminth) est **isolée** des autres comptes.
- Mots de passe **hachés avec scrypt** (`node:crypto`), jamais stockés en clair.
- Sessions gérées par **cookie httpOnly** (`wf_sid`, 30 jours). Le jeton de session
  n'est stocké en base **que sous forme d'empreinte SHA-256** : une fuite de la base
  ne permet pas de rejouer les sessions.
- **Limites assumées** : pas de réinitialisation de mot de passe ni d'e-mail.
  Pour l'exposition sur Internet, voir la section **Déploiement** ci-dessous.

---

## Déploiement (sous-domaine gratuit + HTTPS reconnu, sans acheter de domaine)

L'app tourne **derrière un reverse proxy qui termine le TLS** (approche standard) :
Caddy chiffre les connexions et transmet à l'app Node qui reste en HTTP. Avec un
**nom d'hôte public** (un sous-domaine DuckDNS gratuit pointant vers l'IP du serveur),
Caddy obtient un **vrai certificat Let's Encrypt** : cadenas vert partout, **aucun
avertissement**, rien à installer côté client.

> **Prérequis** : le serveur doit être joignable depuis Internet sur les ports **80 et
> 443** (challenge ACME). Sur un VPS, ouvre ces ports dans le pare-feu. Sur un serveur
> domestique, redirige-les vers la machine depuis ta box.

### Étape 0 — Sous-domaine DuckDNS (gratuit, 2 min)

1. Va sur **[duckdns.org](https://www.duckdns.org)** et connecte-toi (Google/GitHub…).
2. Crée un sous-domaine, ex. `monwf` → tu obtiens **`monwf.duckdns.org`**.
3. Renseigne l'**IP publique de ton serveur** dans le champ « current ip », puis « update ».
   (IP dynamique à la maison ? DuckDNS fournit un script de mise à jour automatique.)

### Option A — Docker Compose (recommandé)

Stack complet (app + Caddy) en une commande. L'image runtime **n'embarque aucune
dépendance npm**. La base SQLite n'est **pas** dans l'image : elle est montée comme
volume (`./data`), donc ta base peuplée + tes comptes partent avec le dossier.

```bash
# 1. Copie le projet sur le serveur — AVEC data/warframe-tracker.db (ta base peuplée).
# 2. Renseigne ton sous-domaine et ton email :
cp .env.example .env && nano .env        # SITE_ADDRESS=monwf.duckdns.org  ACME_EMAIL=...
# 3. Lance :
docker compose up -d --build
```

C'est tout. Ouvre **https://monwf.duckdns.org** : certificat valide, cadenas vert,
aucun avertissement. Pour les logs / l'arrêt :

```bash
docker compose logs -f          # suivre (tu y verras l'obtention du certificat)
docker compose down             # arrêter (le certificat et la base sont conservés)
```

> **Sauvegarde** : tout l'état mutable est dans `./data/` (base + cache images) et
> dans le volume `caddy_data` (certificats). Sauvegarde `./data/` régulièrement.
>
> **Mise à jour du catalogue** : l'enrichissement se lance directement dans le conteneur
> app (qui embarque `lzma`), sans l'arrêter — voir « Maintenance » ci-dessous. Il peut
> tourner automatiquement chaque jour via cron.
>
> **Permissions du dossier `data/`** : le conteneur doit tourner sous le même uid:gid
> que le propriétaire de `data/`, sinon SQLite ouvre la base en lecture seule et l'app
> plante (`attempt to write a readonly database`). Par défaut le conteneur tourne en
> uid 1000 (`node`). Si ton compte serveur n'est pas en 1000 (vérifie avec `id -u` ;
> souvent 1001), décommente `APP_UID`/`APP_GID` dans `.env` avec tes valeurs, puis
> `docker compose up -d`. Cette méthode résiste aux rsync ultérieurs (contrairement à
> un `chown`, qui serait défait à chaque copie).

### Maintenance (une fois l'app en Docker)

**Régénérer le catalogue** (après une mise à jour du jeu) — l'enrichissement tourne
**dans le conteneur app** (qui embarque `lzma`), avec le bon utilisateur, **sans
arrêter l'app**. Il ne touche **que** le catalogue et les versions ; **les comptes et
la progression sont préservés** (le `PRAGMA busy_timeout` rend l'écriture concurrente sûre) :

```bash
docker compose exec -T app node --experimental-sqlite scripts/enrich-official.mjs
```

> Nécessite un accès réseau à `content.warframe.com` depuis le serveur.

**Automatiser chaque jour (cron)** — sur le serveur, `crontab -e` (en tant que `hugo`,
pas root), puis ajoute une ligne pour un enrich quotidien à 4h du matin :

```cron
0 4 * * * cd /home/hugo/warframe-tracker && docker compose exec -T app node --experimental-sqlite scripts/enrich-official.mjs >> /home/hugo/warframe-tracker/enrich.log 2>&1
```

Le `-T` (pas de pseudo-TTY) est indispensable pour l'exécution non-interactive de cron.
Les logs vont dans `enrich.log` (gitignoré). Si cron ne trouve pas `docker`, remplace-le
par le chemin absolu `/usr/bin/docker`.

**Espace d'administration (web)** — un compte marqué administrateur (drapeau `is_admin`
en base) voit un onglet **Admin** dans l'interface. Depuis cette page il peut :
- **réimporter le catalogue** (relance l'enrichissement sans toucher aux comptes) ;
- **lister les comptes**, **réinitialiser un mot de passe**, **supprimer un compte**
  (sauf le sien).

Les routes admin sont protégées côté serveur (403 pour tout autre compte). On promeut un
compte via le CLI (à faire une fois) :

```bash
docker compose exec app node --experimental-sqlite scripts/admin.mjs grant hugo
docker compose exec app node --experimental-sqlite scripts/admin.mjs revoke <pseudo>   # pour retirer
```

**Gérer les comptes en ligne de commande** — alternative au web, un CLI s'exécute dans
le conteneur en marche (sûr pendant que l'app tourne) :

```bash
docker compose exec app node --experimental-sqlite scripts/admin.mjs list
docker compose exec app node --experimental-sqlite scripts/admin.mjs passwd <pseudo> <motdepasse>
docker compose exec app node --experimental-sqlite scripts/admin.mjs delete <pseudo>
docker compose exec app node --experimental-sqlite scripts/admin.mjs rename <ancien> <nouveau>
docker compose exec app node --experimental-sqlite scripts/admin.mjs clear-new <pseudo>
```

- `passwd` change le mot de passe **et invalide les sessions** du compte (reconnexion forcée).
- `delete` supprime le compte **et toutes ses données** (possession, configs, Helminth).
- `clear-new` éteint le point de notification « New » resté allumé pour un compte (typiquement
  après un premier gros import — des centaines de lignes marquées neuves d'un coup, aucune façon
  réaliste de toutes les survoler une par une pour l'éteindre). Ne touche **que** l'état
  d'affichage « vu/pas vu » — aucune donnée de jeu, build ou possession n'est modifiée.

### Option B — bare-metal (sans Docker)

**1. Lance l'app en mode proxy** (variables d'environnement, voir `.env.example`) :

```bash
TRUST_PROXY=1 SECURE_COOKIES=1 npm start
```

**2. Mets Caddy devant** (`deploy/Caddyfile` est paramétré par variables d'env) :

```bash
SITE_ADDRESS=monwf.duckdns.org ACME_EMAIL=toi@exemple.fr caddy run --config deploy/Caddyfile
```

**3. (Optionnel) Démarrage automatique au boot** via systemd
(`deploy/warframe-tracker.service`, voir les commentaires d'installation dedans).

### Déploiement continu (CI/CD via GitHub Actions)

À chaque `git push` sur `main`, GitHub Actions vérifie la syntaxe puis se connecte au
serveur en SSH, fait un `git pull` et relance Compose (`.github/workflows/deploy.yml`).
Le build se fait sur le serveur. **Ta base et ton `.env` ne sont jamais touchés** : ils
sont gitignorés, donc absents du dépôt et préservés sur le serveur à chaque déploiement.

Mise en place, **une seule fois** :

**1. Dépôt GitHub** — depuis ta machine, pousse le code (le `.gitignore` exclut déjà la
base, le `.env` et l'override) :

```bash
git init -b main
git add -A && git commit -m "Initial commit"
git remote add origin https://github.com/hugo3452/warframetracker.git
git push -u origin main
```

> **Public ou privé ?** Le dépôt peut rester **public** sans risque (aucun secret n'y est
> committé grâce au `.gitignore`) ; le serveur fait alors `git pull` sans authentification,
> via l'URL HTTPS. Pour un **dépôt privé**, le serveur a besoin d'une *deploy key* en
> lecture seule — voir l'encadré « Dépôt privé » à l'étape 3.

**2. Clé SSH de déploiement** — génère une paire dédiée et autorise-la sur le serveur :

```bash
ssh-keygen -t ed25519 -f ~/.ssh/wf_deploy -N "" -C "github-actions"
ssh-copy-id -i ~/.ssh/wf_deploy.pub <SSH_USER>@<SERVEUR>   # installe la clé publique
```

Puis dans GitHub (**Settings → Secrets and variables → Actions**), crée les secrets :

| Secret | Valeur |
|---|---|
| `SSH_HOST` | IP ou hôte du serveur (ex. `warframetracker.duckdns.org`) |
| `SSH_USER` | utilisateur SSH (ex. `hugo`) |
| `SSH_KEY` | **clé privée** : contenu de `~/.ssh/wf_deploy` (`cat ~/.ssh/wf_deploy`) |
| `SSH_PORT` | port SSH (optionnel, défaut `22`) |

**3. Convertir le dossier du serveur en clone git** (à la place du rsync). Sur le serveur,
dans `~/warframe-tracker` — la base, le `.env` et l'override sont gitignorés, donc conservés :

```bash
cd ~/warframe-tracker
git init -b main
git remote add origin https://github.com/hugo3452/warframetracker.git
git fetch origin
git reset --hard origin/main
git branch --set-upstream-to=origin/main main
```

> **Dépôt privé** — l'URL HTTPS ci-dessus échoue (authentification requise). Crée une
> *deploy key* en lecture seule, **sur le serveur** :
>
> ```bash
> ssh-keygen -t ed25519 -f ~/.ssh/github_deploy -N "" -C "warframetracker-deploy"
> cat ~/.ssh/github_deploy.pub        # → à coller dans GitHub
> # GitHub : repo → Settings → Deploy keys → Add deploy key (NE PAS cocher "Allow write")
> printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
> ssh-keyscan github.com >> ~/.ssh/known_hosts   # évite l'invite de confiance non-interactive
> ```
>
> Puis utilise l'URL **SSH** au lieu de HTTPS pour le remote :
> `git remote add origin git@github.com:hugo3452/warframetracker.git`

C'est terminé. Désormais `git push` → déploiement automatique. Tu peux aussi le lancer à
la main depuis l'onglet **Actions** (bouton « Run workflow »). Plus besoin de rsync.

### Durcissement de sécurité inclus

Activé d'office côté serveur, sans dépendance npm :

- **HTTPS** via le reverse proxy (cookies marqués `Secure` automatiquement dès que
  la connexion cliente est en HTTPS, **HSTS** émis sur HTTPS).
- **Jetons de session hachés** (SHA-256) en base — pas de session rejouable en cas de fuite.
- **Rate limiting** sur `register`/`login` : 10 tentatives par IP / 15 min → `429`.
- **En-têtes de sécurité** : CSP stricte, `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`, COOP/CORP.
- **Anti-CSRF** : `SameSite=Lax` + vérification de l'en-tête `Origin` sur les requêtes mutantes.
- **Limite de taille de requête** (64 Ko par défaut) → `413`, anti-DoS mémoire.
- **Erreurs 500 assainies** : le détail est journalisé côté serveur, jamais renvoyé au client.

> ⚠️ N'active `TRUST_PROXY=1` **que** derrière un proxy de confiance : exposée en
> direct, l'app croirait n'importe quel en-tête `X-Forwarded-For`/`-Proto` usurpé.

---

## Fonctionnalités

- **Cartes par objet** avec image associée (Warframe / arme / compagnon…),
  regroupant nom, catégorie, MR, l'état de possession **et la liste des configs**
  (chaque config avec sa pastille « à jour / à mettre à jour »). Les images
  transitent par un **proxy local** (`/img/...`) : ton navigateur ne contacte que
  `localhost`, le serveur va chercher l'image sur le CDN WFCD et la met en cache
  (`data/img-cache/`). Ça évite les blocages par adblock/VPN/extensions. Si une
  image reste introuvable, la carte affiche proprement les **initiales**.
- **Possession en un clic** : un interrupteur directement sur la carte.
- **Configurations (loadouts)** : 1 à N par objet, avec version du build,
  lien du template, rôle/utilité, et aptitude Helminth éventuelle.
- **Helminth** : pour chaque Warframe subsumable, sa **liste d'aptitudes**
  s'affiche en pastilles ; tu cliques celle que tu as extraite (ce qui marque
  automatiquement la frame comme subsumée).
- **Versions mainline / hotfix** : la liste reprend le format du launcher
  (`42 — LATEST`, `41.1 — HOTFIX`, `41 — MAINLINE`…).
- **Statut « à jour »** : une config est **à jour tant qu'elle n'est pas en
  dessous de la dernière mainline**. Concrètement, le plancher est le numéro
  majeur de la mainline la plus récente *affichée comme MAINLINE* (la toute
  dernière version étant étiquetée LATEST). Avec les données actuelles, un build
  en `41` (ou plus récent) est donc considéré à jour.

---

## Sources de données

- **Catalogue & aptitudes** : Public Export via le dépôt communautaire
  [WFCD/warframe-items](https://github.com/WFCD/warframe-items) (méthode par
  défaut, référencée par le wiki).
- **Versions** : [WFCD/warframe-patchlogs](https://github.com/WFCD/warframe-patchlogs).
- **Helminth** : toutes les Warframes **non-Prime** (68) sont subsumables.
  L'app n'utilise plus de fichier d'amorce : pour chaque frame, tu choisis
  directement, dans **sa liste d'aptitudes** (issue du Public Export), celle que
  tu as extraite. La source de vérité reste le
  [wiki](https://wiki.warframe.com/w/Helminth#Subsumable_Ability_Checklist).

### Alternative : Public Export officiel

`npm run enrich:official` utilise le CDN officiel `content.warframe.com`
(décompression LZMA — nécessite `npm i lzma`). Fourni en option ; non testé
dans l'environnement de développement car ce CDN y est bloqué.

---

## Architecture

```
warframe-tracker/
├── server.mjs              # serveur HTTP + API REST + auth + proxy images (zéro dépendance)
├── src/
│   ├── db.mjs              # schéma SQLite v2 + migration douce depuis la v1
│   └── auth.mjs            # hachage scrypt, sessions, cookies
├── scripts/
│   ├── enrich-official.mjs # (re)peuplement du catalogue depuis le CDN officiel
│   └── admin.mjs           # CLI de gestion des comptes (list/passwd/delete/rename)
├── public/                 # front (index.html, app.js, style.css)
├── deploy/                 # Caddyfile (HTTPS) + service systemd
├── Dockerfile              # image runtime (sans dépendance npm)
├── docker-compose.yml      # stack app + Caddy (HTTPS auto)
├── .dockerignore
├── data/
│   ├── warframe-tracker.db # base générée
│   └── img-cache/          # cache local des images (créé à la volée)
├── .env.example            # variables de déploiement documentées
└── package.json
```

### API (résumé)

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/api/auth/register` · `/login` · `/logout` | comptes & session |
| GET | `/api/auth/me` | utilisateur courant |
| GET | `/api/meta` · `/api/versions` | infos catalogue & versions (public) |
| GET | `/api/catalog` | catalogue filtré (auth) |
| GET | `/api/items/:id` | détail + configs (auth) |
| PUT | `/api/items/:id/ownership` | possession (auth) |
| POST | `/api/items/:id/configs` | créer une config (auth) |
| PUT/DELETE | `/api/configs/:id` | modifier/supprimer une config (auth) |
| GET | `/api/helminth` · PUT `/api/helminth/:id` | aptitudes subsumées (auth) |
| GET | `/api/helminth-owned` | aptitudes pour les menus de config (auth) |
| GET | `/api/admin/users` | liste des comptes (**admin**) |
| DELETE | `/api/admin/users/:id` | supprimer un compte (**admin**) |
| POST | `/api/admin/users/:id/password` | réinitialiser un mot de passe (**admin**) |
| POST | `/api/admin/reimport` | relancer l'enrichissement du catalogue (**admin**) |

---

## Note de version (v2)

La v2 **change le schéma de base** pour devenir multi-comptes. Une base v1
(mono-utilisateur) est migrée automatiquement au démarrage : les tables de
données qui changent de forme (`user_item`, `config`, `user_helminth`) sont
recréées — **les données mono-utilisateur de la v1 ne sont pas conservées**.
Le catalogue, lui, est simplement régénéré par `npm run enrich`.
