# LAN Drop 自托管镜像：网页 + 信令服务器，一个容器搞定
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install --no-audit --no-fund --ignore-scripts
COPY . .
RUN npm run vendor && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/server ./server
COPY --from=build /app/index.html /app/style.css /app/icon.svg /app/manifest.webmanifest /app/sw.js ./
COPY --from=build /app/src ./src
COPY --from=build /app/vendor ./vendor
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1
CMD ["node", "server/server.js"]
