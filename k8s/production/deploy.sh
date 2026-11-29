#!/usr/bin/env bash
# Déploie Smart Health en production : k3s sur la VM Oracle Cloud « pfe-server » (ARM), https://health.mahmoudamri.me.
# Usage, depuis la racine du projet sur la machine de développement : bash k8s/production/deploy.sh
# Prérequis : Docker (émulation ARM), kubectl, l'alias SSH « pfe-server » (sudo), un dépôt git propre et .env (clé Gemini).
#
# Les images sont construites ici pour linux/arm64 (la VM n'a qu'un cœur, partagé avec d'autres services),
# étiquetées avec le commit, puis envoyées directement dans containerd par SSH : aucun registre n'est nécessaire.
set -euo pipefail
cd "$(dirname "$0")/../.."

SERVER=pfe-server
NS=smart-healthcare
kube() { ssh "$SERVER" sudo k3s kubectl "$@"; }

[ -z "$(git status --porcelain)" ] || { echo "Dépôt modifié : committer avant de déployer (l'image porte le commit)." >&2; exit 1; }
[ -f .env ] || { echo "Fichier .env manquant (clé Gemini)." >&2; exit 1; }
TAG=$(git rev-parse --short HEAD)

echo "==> Images linux/arm64, étiquette $TAG"
images=()
build() { # service, contexte, Dockerfile
  docker build --quiet --platform linux/arm64 -t "smart-healthcare-$1:$TAG" -f "$3" "$2" >/dev/null
  images+=("smart-healthcare-$1:$TAG")
  echo "    $1"
}
for s in telemetry-grpc iot-sensors insurance-soap portal-rest assistant-ai dashboard-graphql orchestrator; do
  build "$s" . "services/$s/Dockerfile"
done
build gateway . gateway/Dockerfile
build web web web/Dockerfile

echo "==> Envoi vers containerd sur $SERVER"
docker save --platform linux/arm64 "${images[@]}" | gzip -1 | ssh "$SERVER" 'gunzip | sudo k3s ctr -n k8s.io images import -'

echo "==> Namespace, secrets et configuration"
kube apply -f - < k8s/base/namespace.yaml
if ! kube -n "$NS" get secret smart-healthcare-env >/dev/null 2>&1; then
  # Générés une seule fois : PostgreSQL fige les mots de passe à la création de son volume.
  rand() { openssl rand -hex 24; }
  env_value() { grep "^$1=" .env | cut -d= -f2- || true; }
  kubectl create secret generic smart-healthcare-env -n "$NS" --dry-run=client -o yaml \
    --from-literal=POSTGRES_PASSWORD="$(rand)" --from-literal=CNAM_DB_PASSWORD="$(rand)" \
    --from-literal=PORTAL_DB_PASSWORD="$(rand)" --from-literal=DASHBOARD_DB_PASSWORD="$(rand)" \
    --from-literal=TELEMETRY_DB_PASSWORD="$(rand)" --from-literal=ORCHESTRATOR_DB_PASSWORD="$(rand)" \
    --from-literal=JWT_SECRET="$(openssl rand -hex 32)" \
    --from-literal=GEMINI_API_KEY="$(env_value GEMINI_API_KEY)" --from-literal=GEMINI_MODEL="$(env_value GEMINI_MODEL)" \
    | kube apply -f -
fi
kubectl create configmap postgres-init -n "$NS" --from-file=infra/postgres/init-databases.sh --dry-run=client -o yaml \
  | kube apply -f -

echo "==> Manifestes (k8s/production)"
kubectl kustomize k8s/production | sed -E "s#(image: smart-healthcare-[a-z-]+):latest#\1:$TAG#" | kube apply -f -
kube -n "$NS" rollout status statefulset/postgres --timeout=300s
for d in $(kube -n "$NS" get deployments -o name); do kube -n "$NS" rollout status "$d" --timeout=300s; done

echo
echo "En ligne : https://health.mahmoudamri.me  (commit $TAG)"
echo "Jaeger   : ssh -L 16687:localhost:30687 $SERVER   puis http://localhost:16687"
echo "Test     : BASE_URL=https://health.mahmoudamri.me node scripts/smoke.mjs"
