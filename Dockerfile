FROM node:24-slim AS build

WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.26.1 --activate
ENV PORT=8080 BASE_PATH=/

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY artifacts ./artifacts
COPY lib ./lib
COPY scripts ./scripts
COPY replit.md ./replit.md

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @workspace/instashop-finance run build
RUN pnpm --filter @workspace/api-server run build

FROM node:24-slim AS runtime
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.26.1 --activate
ENV NODE_ENV=production
COPY --from=build /app /app
EXPOSE 8080
CMD ["sh", "-c", "pnpm --filter @workspace/db run ensure-other-item-plans && pnpm --filter @workspace/db run ensure-device-location-columns && pnpm --filter @workspace/db run ensure-advance-finance-columns && pnpm --filter @workspace/db run ensure-device-token-generation && node --enable-source-maps artifacts/api-server/dist/index.mjs"]
