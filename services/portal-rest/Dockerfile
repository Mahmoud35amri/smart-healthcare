# Contexte de build : racine du dépôt (accès aux contrats partagés et aux données de démonstration)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/services/portal-rest
COPY services/portal-rest/package.json services/portal-rest/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY contracts /app/contracts
COPY shared /app/shared
COPY services/portal-rest/src ./src
USER node
EXPOSE 8002
CMD ["node", "src/server.js"]
