# Contexte de build : racine du dépôt (accès aux contrats partagés et aux données de démonstration)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/services/insurance-soap
COPY services/insurance-soap/package.json services/insurance-soap/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY contracts /app/contracts
COPY shared /app/shared
COPY services/insurance-soap/src ./src
USER node
EXPOSE 8001
CMD ["node", "src/server.js"]
