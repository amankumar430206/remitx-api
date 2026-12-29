FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# KYC documents land here; the named volume inherits this ownership
RUN mkdir -p uploads && chown node:node uploads

USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
