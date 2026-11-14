FROM node:24-bookworm-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY dist/cli ./dist/cli
COPY dist/contracts ./dist/contracts
COPY dist/core ./dist/core
COPY dist/hosted ./dist/hosted
COPY dist/storage ./dist/storage
COPY dist/server ./dist/server
COPY dist/workspace ./dist/workspace
COPY dist/bridge ./dist/bridge
USER node
EXPOSE 8443
CMD ["node", "dist/hosted/index.js"]
