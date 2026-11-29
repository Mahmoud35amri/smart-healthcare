# Contexte de build : racine du dépôt (accès aux contrats partagés et aux données de démonstration)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/services/dashboard-graphql
COPY services/dashboard-graphql/package.json services/dashboard-graphql/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY contracts /app/contracts
COPY shared /app/shared
COPY services/dashboard-graphql/src ./src
USER node
EXPOSE 8003
CMD ["node", "src/server.js"]
