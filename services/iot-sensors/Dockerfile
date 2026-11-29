# Contexte de build : racine du dépôt (accès aux contrats partagés et aux données de démonstration)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/services/iot-sensors
COPY services/iot-sensors/package.json services/iot-sensors/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY contracts /app/contracts
COPY shared /app/shared
COPY services/iot-sensors/src ./src
USER node
CMD ["node", "src/sensor.js"]
