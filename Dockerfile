# Dockerfile — Arsenal Tracker.
# L'app n'a AUCUNE dépendance npm au runtime (serveur = modules natifs Node + node:sqlite).
# On n'exécute donc pas `npm install` : image minimale, démarrage instantané, peu de CVE.
# (Le script d'enrichissement optionnel `enrich:official` a besoin de `lzma` ; il se lance
#  hors conteneur — voir README. La base SQLite est fournie via un volume monté.)

FROM node:22-slim

WORKDIR /app

# Dépendances : uniquement `lzma`, utilisé par l'enrichissement du catalogue. Le serveur
# lui-même n'en a besoin d'aucune, mais l'avoir dans l'image permet de lancer l'enrich
# directement dans le conteneur (`docker compose exec app …`), avec le bon utilisateur et
# sans conteneur séparé. Couche séparée pour profiter du cache de build.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# Code applicatif uniquement. `data/` n'est PAS copié (voir .dockerignore) : la base et le
# cache d'images vivent dans un volume monté, mutable et persistant.
COPY server.mjs ./
COPY routes/ ./routes/
COPY src/ ./src/
COPY public/ ./public/
COPY scripts/ ./scripts/

# Le module node:sqlite (>=22.5) est encore derrière un flag sur Node 22.
ENV NODE_ENV=production
EXPOSE 3000

# Sonde de vie : l'endpoint /api/meta est public et répond 200 si le serveur est sain.
# `fetch` est global depuis Node 18 — pas besoin de curl dans l'image.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/api/meta').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Tourne en utilisateur non privilégié (uid 1000, fourni par l'image node).
USER node

CMD ["node", "--experimental-sqlite", "server.mjs"]
