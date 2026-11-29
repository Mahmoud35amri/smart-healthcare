# Contexte de build : racine du dépôt (accès aux contrats partagés et aux données de démonstration)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/services/telemetry-grpc
COPY services/telemetry-grpc/package.json services/telemetry-grpc/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY contracts /app/contracts
COPY shared /app/shared
COPY services/telemetry-grpc/src ./src
USER node
EXPOSE 50051
CMD ["node", "src/server.js"]
