# syntax=docker/dockerfile:1.7
# Node 24 slim, pinned by digest. Update the digest deliberately, never by tag drift.
ARG NODE_IMAGE=node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@12.30.1 --no-fund --no-audit \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini curl gnupg \
 # pg_dump must be as new as the server (Postgres 17). Debian 12 ships 15, so the client comes from the PostgreSQL project's apt repository.
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-17 \
 && apt-get purge -y --auto-remove curl gnupg \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Install dependencies from manifests only, so source edits keep this layer cached.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/api/package.json packages/api/
COPY packages/core/package.json packages/core/
COPY packages/networks/package.json packages/networks/
COPY packages/github/package.json packages/github/
COPY packages/ui/package.json packages/ui/
COPY tools/mock-servers/package.json tools/mock-servers/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store \
 && pnpm install --frozen-lockfile

FROM deps AS source
COPY . .

FROM source AS web-build
ARG SKIP_BUILD_TYPECHECK=0
RUN pnpm --filter @studio/web build

# Web: Next.js standalone server only, running as the unprivileged node user.
FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
# The volume of the worker is mounted here too: this side offers backups as a download and takes one to import.
RUN mkdir -p /backups && chown node:node /backups
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]

# Worker, migrations and mock servers run TypeScript through tsx from the workspace.
FROM source AS worker
ENV NODE_ENV=production
# /backups is where the backups are written (mount a volume there); the node user must own it.
# In /app pnpm writes only its state file and a folder beside it. Never chown /app as a whole: that copies every
# installed package into a second 600 MB layer and took 5 of the 6 minutes of a build.
RUN mkdir -p /backups \
 && chown node:node /backups /app /app/node_modules /app/node_modules/.pnpm-workspace-state-v1.json
USER node
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["pnpm", "--filter", "@studio/worker", "start"]

FROM worker AS migrate
CMD ["pnpm", "--filter", "@studio/core", "db:migrate"]

FROM worker AS mocks
ENV NODE_ENV=development
EXPOSE 4010
CMD ["pnpm", "--filter", "@studio/mock-servers", "start"]

# Test runner: the full workspace plus Chromium for Playwright.
FROM source AS test
RUN pnpm exec playwright install --with-deps chromium
ENV CI=1
CMD ["tools/test-all.sh"]
