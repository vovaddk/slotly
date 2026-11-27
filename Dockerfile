# syntax=docker/dockerfile:1

# ---- build: compile TypeScript and the Mini App ----
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY miniapp ./miniapp
RUN npm run build

# ---- runtime: production dependencies only, non-root ----
FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    DATABASE_PATH=/data/slotly.db \
    BUSINESS_CONFIG_PATH=/app/config/business.yaml \
    PORT=3000
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
COPY config ./config
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "dist/main.js"]
