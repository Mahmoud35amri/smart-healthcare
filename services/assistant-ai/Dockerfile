# Contexte de build : racine du dépôt (accès aux contrats partagés et aux données de démonstration)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/services/assistant-ai
COPY services/assistant-ai/package.json services/assistant-ai/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY contracts /app/contracts
COPY shared /app/shared
COPY services/assistant-ai/src ./src
USER node
EXPOSE 8005
CMD ["node", "src/server.js"]
