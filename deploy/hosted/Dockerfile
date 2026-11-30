FROM node:24-bookworm-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/hosted/package.json ./apps/hosted/
RUN npm ci --workspace apps/hosted --omit=dev --ignore-scripts && npm cache clean --force
COPY apps/hosted/dist ./apps/hosted/dist
WORKDIR /app/apps/hosted
USER node
EXPOSE 8443
CMD ["node", "dist/apps/hosted/src/hosted/index.js"]
