FROM node:20-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/package.json

RUN npm install --workspace=apps/web --include-workspace-root

COPY apps/web ./apps/web

RUN npm run build --workspace=apps/web

FROM nginx:1.27-alpine

COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80 4000
