# Contexte de build : racine du dépôt (accès aux contrats partagés et aux données de démonstration)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/services/orchestrator
COPY services/orchestrator/package.json services/orchestrator/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY contracts /app/contracts
COPY shared /app/shared
COPY services/orchestrator/src ./src
USER node
EXPOSE 8004
CMD ["node", "src/server.js"]
