# syntax=docker/dockerfile:1

# Build: install everything, compile, then drop the dev dependencies.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Run: compiled code, production dependencies and the migrations, as the unprivileged `node` user.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node db ./db
COPY --chown=node:node scripts/db ./scripts/db
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3000/health || exit 1
# Pending migrations first (one runner at a time, advisory lock); the app starts only if they pass.
CMD ["sh", "-c", "node scripts/db/migrate.mjs && exec node dist/main.js"]
