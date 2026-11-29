#!/bin/sh
# Database per service : une base et un rôle par microservice, chaque rôle n'a accès qu'à sa propre base.
# Exécuté une seule fois par l'image postgres, à la création du volume.
set -eu

create() {
  name="$1"
  password="$2"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -v name="$name" -v password="$password" <<'SQL'
CREATE ROLE :"name" LOGIN PASSWORD :'password';
CREATE DATABASE :"name" OWNER :"name";
REVOKE ALL ON DATABASE :"name" FROM PUBLIC;
SQL
}

create cnam "$CNAM_DB_PASSWORD"
create portal "$PORTAL_DB_PASSWORD"
create dashboard "$DASHBOARD_DB_PASSWORD"
create telemetry "$TELEMETRY_DB_PASSWORD"
create orchestrator "$ORCHESTRATOR_DB_PASSWORD"
