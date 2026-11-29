#!/usr/bin/env bash
# Déploie Smart Health sur un cluster kind local dédié « smart-healthcare » (créé s'il n'existe pas).
# Usage, depuis la racine du projet : bash k8s/deploy.sh      (prérequis : Docker, kind, kubectl, fichier .env)
# Le contexte kubectl courant n'est pas modifié : chaque commande cible explicitement kind-smart-healthcare.
set -euo pipefail
cd "$(dirname "$0")/.."

CLUSTER=smart-healthcare
CTX="kind-$CLUSTER"
NS=smart-healthcare
k() { kubectl --context "$CTX" "$@"; }

[ -f .env ] || { echo "Fichier .env manquant : copier .env.example en .env et le compléter." >&2; exit 1; }

if ! kind get clusters | grep -qx "$CLUSTER"; then
  previous=$(kubectl config current-context 2>/dev/null || true)
  kind create cluster --config k8s/kind-cluster.yaml
  if [ -n "$previous" ]; then kubectl config use-context "$previous" >/dev/null; fi # kind bascule le contexte : on le rétablit
fi

# Les images construites par docker compose sont copiées dans le nœud kind (aucun registre nécessaire).
# Export mono-plateforme : avec le magasin d'images containerd de Docker Desktop, `kind load docker-image`
# échoue (« content digest not found ») sur les manifestes d'attestation absents de l'archive.
docker compose build
platform=$(docker version -f '{{.Server.Os}}/{{.Server.Arch}}')
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
for image in $(docker compose config --images); do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
  docker save --platform "$platform" "$image" -o "$archive"
  kind load image-archive "$archive" --name "$CLUSTER"
done

k apply -f k8s/base/namespace.yaml
# Secret et script d'initialisation générés depuis .env et infra/ : aucun secret n'est écrit dans k8s/.
k -n "$NS" create secret generic smart-healthcare-env --from-env-file=.env --dry-run=client -o yaml | k apply -f -
k -n "$NS" create configmap postgres-init --from-file=infra/postgres/init-databases.sh --dry-run=client -o yaml | k apply -f -
existing=$(k -n "$NS" get deployments -o name 2>/dev/null || true)
k apply -k k8s/base

# Mise à jour : les nouvelles images gardent le tag latest, on redémarre les pods pour qu'ils les prennent.
if [ -n "$existing" ]; then k -n "$NS" rollout restart deployment; fi
k -n "$NS" rollout status statefulset/postgres --timeout=180s
for d in $(k -n "$NS" get deployments -o name); do k -n "$NS" rollout status "$d" --timeout=300s; done

echo
echo "Smart Health : http://localhost:8090   ·   Jaeger : http://localhost:16687"
echo "Test de bout en bout : BASE_URL=http://localhost:8090 node scripts/smoke.mjs"
