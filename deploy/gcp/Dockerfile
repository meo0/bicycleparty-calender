FROM node:24-bookworm-slim AS dependencies
WORKDIR /srv
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY app/package.json app/package.json
COPY cal/package.json cal/package.json
COPY tools/package.json tools/package.json
RUN npm ci --workspace app --include-workspace-root=false --omit=dev --ignore-scripts --no-audit --no-fund && npm rebuild sqlite3

FROM node:24-bookworm-slim
ENV NODE_ENV=production AUTO_INITIALIZE_DB=false
WORKDIR /srv
COPY --from=dependencies /srv/node_modules ./node_modules
COPY --chown=node:node app ./app
USER node
WORKDIR /srv/app
EXPOSE 8080
CMD ["node", "gcp/server.js"]
