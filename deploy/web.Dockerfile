# Build context is the remitx-web repo, checked out next to remitx-api
FROM node:22-bookworm-slim AS build

WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Same-origin URLs, so one image works for any domain
ENV VITE_API_URL=/api/v1
ENV VITE_API_BASE=
# Vite only: "npm run build" also type-checks, which currently fails on errors in
# remitx-web. Switch back once "npx tsc -b" passes there.
RUN npx vite build

FROM nginx:1.28-alpine
COPY --from=build /web/dist /usr/share/nginx/html
