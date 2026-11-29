# Étape 1 : build de l'application React (fichiers statiques : construits sur la plateforme de build, même pour ARM)
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Étape 2 : fichiers statiques servis par nginx, /api relayé vers l'API Gateway
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY security-headers.inc /etc/nginx/conf.d/security-headers.inc
COPY --from=build /web/dist /usr/share/nginx/html
EXPOSE 80
