#!/usr/bin/env bash
# Sauvegarde la base SQLite (via VACUUM INTO : snapshot cohérent, WAL fusionné,
# fonctionne même avec l'app qui écrit en même temps grâce au mode WAL).
# Ne garde que les $KEEP sauvegardes les plus récentes.

set -euo pipefail

PROJECT_DIR="/data/hugo/warframetracker"
# Sauvegardes stockées HORS du dossier projet : une suppression accidentelle
# du projet (comme celle du 2026-07-21) ne doit plus emporter les backups avec.
BACKUP_DIR="/home/hugo/backup"
KEEP=3
TIMESTAMP="$(date +%Y-%m-%d_%H-%M-%S)"
CONTAINER_TMP_NAME="warframe-tracker_${TIMESTAMP}.db"
CONTAINER_DEST="/app/data/backups/${CONTAINER_TMP_NAME}"

mkdir -p "$BACKUP_DIR"
cd "$PROJECT_DIR"
docker compose exec -T app mkdir -p /app/data/backups

docker compose exec -T app node --experimental-sqlite -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/app/data/warframe-tracker.db');
db.exec(\"VACUUM INTO '${CONTAINER_DEST}'\");
db.close();
"

# Le VACUUM écrit dans le conteneur (visible côté hôte via ./data, monté sur /app/data) ;
# on copie le résultat hors du dossier projet, puis on supprime la copie temporaire
# via le conteneur (le fichier appartient à son UID, pas à celui qui lance ce script).
cp "$PROJECT_DIR/data/backups/${CONTAINER_TMP_NAME}" "$BACKUP_DIR/${CONTAINER_TMP_NAME}"
docker compose exec -T app rm "${CONTAINER_DEST}"

ls -1t "$BACKUP_DIR"/warframe-tracker_*.db 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm --

echo "Backup OK : ${CONTAINER_TMP_NAME}"
