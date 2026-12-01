FROM node:20-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY apps/api/package.json ./apps/api/package.json

RUN npm install --workspace=apps/api --include-workspace-root

COPY apps/api ./apps/api

RUN npm run build --workspace=apps/api

FROM node:20-bookworm-slim AS runner

WORKDIR /app

COPY package.json package-lock.json* ./
COPY apps/api/package.json ./apps/api/package.json

RUN npm install --omit=dev --workspace=apps/api --include-workspace-root

COPY --from=builder /app/apps/api/dist ./apps/api/dist

ENV NODE_ENV=production
ENV PORT=4000
ENV TZ=Asia/Kolkata

EXPOSE 4000

CMD ["node", "apps/api/dist/index.js"]
