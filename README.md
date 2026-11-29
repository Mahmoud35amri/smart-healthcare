# Smart Health — Plateforme d'hôpital connecté et de suivi de santé à domicile

Projet de 3ᵉ année ING GINF — *Service Oriented Computing* (2026-2027).

Quatre microservices hétérogènes (**SOAP, REST, GraphQL, gRPC**) et un **assistant clinique IA**, orchestrés par
un processus métier d'urgence, exposés derrière une **API Gateway** unique et consommés par un **client web temps réel**
installable (PWA). Chaque service a sa **base PostgreSQL**, chaque appel est **tracé** (OpenTelemetry → Jaeger),
chaque contrat est documenté (WSDL, OpenAPI, SDL, .proto). Déploiement **docker compose** ou **Kubernetes**.

```bash
cp .env.example .env               # puis remplacer chaque « a-remplacer » (et GEMINI_API_KEY pour l'IA)
docker compose up -d --build       # ~1 min au premier lancement
# client web : http://localhost:8088   ·   traces Jaeger : http://localhost:16686
```

| Compte (démo) | Identifiant / mot de passe | Accès |
|---|---|---|
| Médecin | `medecin` / `Medecin@2026` | Surveillance, orchestration, régulation, dossiers, CNAM, architecture |
| Patient | `patient` / `Patient@2026` | Mon espace (rendez-vous, ordonnances, profil) |
| Administrateur | `admin` / `Admin@2026` | Toutes les vues de supervision |

---

## Architecture

```mermaid
flowchart LR
  web["Client web (PWA)<br/>React · nginx :8088"] -->|HTTP + SSE| gw["API Gateway :3000<br/>JWT · rôles · quotas · corrélation"]
  gw -->|SOAP 1.1| soap["Dossier & CNAM<br/>SOAP :8001"]
  gw -->|REST| rest["Portail & régulation<br/>REST :8002"]
  gw -->|GraphQL + SSE| gql["Tableau de bord<br/>GraphQL :8003"]
  gw -->|gRPC → SSE| grpc["Télémétrie & alertes<br/>gRPC :50051"]
  gw -->|REST + SSE| orch["Orchestrateur :8004"]
  iot["Capteurs IoT virtuels"] <-->|gRPC bidirectionnel| grpc
  grpc -->|flux d'alertes| orch
  orch --> soap & rest & gql & ia["Assistant clinique IA<br/>REST :8005 → Gemini"]
  gql -->|résolveurs| grpc & rest & ia
  soap & rest & gql & grpc & orch -.->|une base par service| pg[("PostgreSQL")]
```

| Service | Protocole | Contrat | Rôle |
|---|---|---|---|
| `insurance-soap` | SOAP 1.1 document/literal | [`contracts/dossier-cnam.wsdl`](contracts/dossier-cnam.wsdl) | Système « legacy » : dossier patient certifié, droits CNAM, feuilles de soins signées |
| `portal-rest` | REST (JSON) | [`contracts/portal-openapi.yaml`](contracts/portal-openapi.yaml) | Portail patient (profil, créneaux, rendez-vous, ordonnances) et régulation des ambulances |
| `dashboard-graphql` | GraphQL (+ souscription SSE) | [`contracts/dashboard.graphql`](contracts/dashboard.graphql) | Vue médecin consolidée : agrège dossier local + gRPC + REST + IA en une requête |
| `telemetry-grpc` | gRPC / HTTP/2 / Protobuf | [`contracts/telemetry.proto`](contracts/telemetry.proto) | Flux biométriques temps réel, score NEWS2, détection et diffusion d'alertes |
| `assistant-ai` | REST (JSON) → LLM | [`contracts/assistant-openapi.yaml`](contracts/assistant-openapi.yaml) | Synthèse clinique et priorité (P1 à P3) de chaque intervention, par Google Gemini avec repli par règles |
| `iot-sensors` | gRPC (client) | `.proto` | 6 objets connectés virtuels (1 mesure/s + tracé ECG 250 Hz) |
| `orchestrator` | Clients de tous les protocoles | — | Processus métier de prise en charge d'une alerte (partie A) |
| `gateway` | HTTP | — | Point d'entrée unique, sécurité, médiation gRPC → SSE, supervision, documentation |
| `web` | — | — | Client web unique (React, PWA), servi par nginx |
| `postgres` | SQL | — | Une base et un rôle par service |
| `jaeger` | OTLP | — | Traces distribuées de tous les services |

**Database per service** : un seul serveur PostgreSQL, mais une base et un rôle par service (`cnam`, `portal`,
`dashboard`, `telemetry`, `orchestrator`) ; chaque rôle n'a accès qu'à sa propre base
([`infra/postgres/init-databases.sh`](infra/postgres/init-databases.sh)). Aucune jointure entre services : ils ne se
parlent que par leurs contrats. Chaque service crée son schéma au démarrage et l'amorce depuis `shared/patients.json`.

## Partie A — Workflow d'urgence orchestré

Déclenché automatiquement par toute alerte gRPC de sévérité `WARNING` ou `CRITICAL` :

| # | Protocole | Étape | Comportement en cas de panne |
|---|---|---|---|
| 1 | gRPC | Réception de l'alerte (flux serveur `SubscribeAlerts`) | reconnexion automatique du flux |
| 2 | SOAP | `consulterDossier` + `verifierDroitsCNAM` en parallèle | 3 tentatives (backoff exponentiel) puis **prise en charge provisoire** |
| 3 | REST | `CRITICAL` → envoi de l'ambulance la plus proche (suivie sur la carte) ; `WARNING` → téléconsultation urgente | repli **régulation manuelle** |
| 4 | SOAP | `emettreFeuilleDeSoins` (actes URG + AMB, signature RSA) | reportée si la CNAM est indisponible |
| 5 | GraphQL | `createIntervention` → poussée en direct au médecin (souscription) | 4 tentatives |
| 6 | IA | Synthèse clinique et priorité par Gemini, ajoutée à la fiche (`attachAiSummary`) | **règles cliniques** si le LLM est absent, lent ou en erreur |

Règle métier : **l'urgence n'attend jamais l'assurance ni l'IA**. Des droits expirés (patient Youssef Hammami)
donnent un statut « non couvert », mais l'ambulance part quand même. Une escalade `WARNING → CRITICAL`
(scénario sepsis) relance le workflow même pendant la période anti-rebond. Chaque exécution forme **une seule trace
Jaeger** (bouton « Voir la trace dans Jaeger » sur la page Orchestration).

## Points forts

- **Mur de surveillance façon réanimation** : tracé ECG réel (PQRST, fibrillation ventriculaire, asystolie)
  transporté en `sint32` packed par gRPC, relayé en SSE par la gateway, affiché par balayage sur canvas,
  avec alarme visuelle et sonore (motif haute priorité inspiré d'IEC 60601-1-8).
- **Score NEWS2** (Royal College of Physicians) calculé à chaque mesure → niveau de risque, filtre GraphQL.
- **Injection de scénarios cliniques** (arrêt cardiaque, détresse respiratoire, chute, sepsis) : la commande
  descend jusqu'au capteur par le flux gRPC **bidirectionnel**.
- **Régulation des ambulances** : carte du Grand Tunis, l'ambulance disponible la plus proche rejoint le patient puis
  l'hôpital et rentre à sa base. Les positions sont calculées par le service REST à partir du plan de mission
  (simulation ×6), et deux envois simultanés ne peuvent pas prendre la même ambulance (verrou SQL).
- **Assistant clinique IA** (5ᵉ microservice, contrat OpenAPI) : synthèse et priorité P1 à P3 sur chaque fiche,
  briefing à la demande (`aiBriefing` en GraphQL). Seules des données **pseudonymisées** partent vers Gemini (âge, sexe,
  pathologies, traitement, allergies, constantes : ni nom ni identifiant). Sans clé ou en cas de panne, repli par règles.
- **Traçage distribué** : OpenTelemetry sans modifier le code des services ; une alerte = une trace qui traverse
  SOAP, REST, GraphQL, l'IA et PostgreSQL.
- **Visualisation du workflow en direct** : pipeline animé, durées, nombre de tentatives, et **inspecteur
  des messages bruts** (enveloppes SOAP, requêtes/réponses REST, requêtes GraphQL, message gRPC, appel IA).
- **Résilience démontrable** : délais, nouvelles tentatives, replis, mode dégradé, reprise automatique.
- **Feuilles de soins certifiées** : empreinte SHA-256 + signature RSA ; `verifierFeuilleDeSoins` détecte
  toute altération (bouton « Altérer 1 caractère » dans la console SOAP). L'émission est transactionnelle
  (plafond annuel du patient verrouillé).
- **Sécurité** : JWT HS256 en cookie `httpOnly` + `SameSite=Strict`, rôles (médecin / patient / admin),
  mots de passe hachés `scrypt`, limitation de débit, isolation des données patient appliquée par le service
  propriétaire, `createIntervention` réservée au trafic interne, secrets hors du code (`.env`).
- **PWA installable** : manifeste, icônes, service worker (l'interface s'ouvre hors connexion, les données restent
  toujours fraîches), mise en page adaptée au téléphone.
- **Console « Trafic »** (icône terminal) : chaque appel du client vers la gateway, avec protocole, statut, durée, taille.
- **Carte d'architecture vivante** : santé de chaque service sondée dans son propre protocole, toutes les 5 s.
- **GraphQL** : pas de N+1 (instantané gRPC chargé une fois par requête), réponses **partielles** si une
  source tombe, agrégation côté serveur (`careSummary`).
- **REST** : validation par le contrat OpenAPI (le YAML est la source de vérité), erreurs **RFC 7807**.
- **Kubernetes** : manifestes pour tout le système, testés sur un cluster kind (voir plus bas).

## Scénario de démonstration (5 minutes)

1. **Connexion médecin** → *Surveillance* : 6 patients télésuivis, ECG en direct, NEWS2 par patient.
2. Sur **Mohamed Ben Salah**, injecter « Arrêt cardiaque » : fibrillation ventriculaire, alarme, notification.
3. Cliquer la notification → *Orchestration* : les 6 étapes (≈ 100 ms jusqu'à la fiche médecin, puis la synthèse IA
   en 1 à 2 s), l'enveloppe SOAP, la requête GraphQL et l'appel IA dans l'inspecteur.
   « Voir la trace dans Jaeger » : la même alerte vue comme une seule trace distribuée.
4. *Régulation* : l'ambulance part vers le domicile du patient, puis vers l'hôpital ; ETA et phase en direct.
5. *Dossiers* : la fiche d'intervention est apparue en direct (souscription), avec la synthèse IA et sa priorité
   → « Prendre en charge ». Ouvrir le patient : la requête GraphQL unique qui consolide toutes les sources.
6. Sur **Youssef Hammami** (droits CNAM expirés), injecter « Chute » → étape SOAP « non couvert »,
   l'ambulance part quand même.
7. **Résilience** : `docker compose stop insurance-soap`, injecter un scénario → étape SOAP en mode
   dégradé après 3 tentatives, workflow terminé. `docker compose start insurance-soap` pour rétablir.
8. *Assurance CNAM* : émettre une feuille de soins, puis la vérifier, altérer 1 caractère, re-vérifier.
9. **Connexion patient** → *Mon espace* : réserver un créneau, déplacer, annuler, modifier son profil.
10. *Architecture* : carte vivante, Swagger UI, GraphiQL, WSDL, .proto.

Le scénario « Sepsis » montre l'intérêt du score NEWS2 : la dégradation est lente, le score passe de
faible à moyen (téléconsultation urgente) puis à élevé (escalade vers l'ambulance) avant tout seuil critique.

## Documentation technique

Servie par la gateway (sans authentification) :

| Contrat | URL |
|---|---|
| OpenAPI 3 — Swagger UI interactif | http://localhost:8088/api/docs/rest/ |
| OpenAPI portail (YAML) | http://localhost:8088/api/docs/portal-openapi.yaml |
| OpenAPI assistant IA (YAML) | http://localhost:8088/api/docs/assistant-openapi.yaml |
| WSDL | http://localhost:8088/api/docs/dossier-cnam.wsdl |
| SDL GraphQL | http://localhost:8088/api/docs/dashboard.graphql |
| Protocol Buffers | http://localhost:8088/api/docs/telemetry.proto |
| GraphiQL (connecté en médecin) | http://localhost:8088/api/graphql |
| Jaeger (traces) | http://localhost:16686 |

Pour SoapUI / Postman : `POST /api/auth/login` renvoie aussi un `token` à passer en `Authorization: Bearer …`.

## Tests

```bash
# Tests unitaires de la logique critique
cd services/telemetry-grpc && npm test   # score NEWS2 et alertes
cd services/insurance-soap && npm test   # règles CNAM et signature
cd services/portal-rest && npm test      # missions d'ambulance (distance, ETA, phases, disponibilité)
cd services/assistant-ai && npm test     # règles de repli, validation de la sortie du LLM, budget d'appels
cd services/dashboard-graphql && npm test  # profondeur et alias GraphQL bornés (schéma cyclique)
cd gateway && npm test                   # plafond de flux temps réel par IP

# Test de bout en bout de la plateforme démarrée (tous les protocoles, sécurité, workflow complet avec IA)
node scripts/smoke.mjs                                   # docker compose
BASE_URL=http://localhost:8090 node scripts/smoke.mjs    # Kubernetes
```

## Déploiement Kubernetes (kind)

```bash
bash k8s/deploy.sh                            # crée le cluster kind « smart-healthcare », charge les images, déploie
# client web : http://localhost:8090   ·   Jaeger : http://localhost:16687
kind delete cluster --name smart-healthcare   # pour tout supprimer
```

Prérequis : Docker, [kind](https://kind.sigs.k8s.io/), kubectl et le fichier `.env`. Le script ne change pas le
contexte kubectl courant, et les ports (8090, 16687) sont décalés pour coexister avec docker compose.

- Un fichier par composant dans [`k8s/base/`](k8s/base) (Service + Deployment), assemblés par `kustomization.yaml`.
- PostgreSQL en **StatefulSet** avec volume persistant. Le script d'initialisation et les mots de passe viennent
  de `infra/` et de `.env` (ConfigMap et Secret créés par le script, jamais écrits dans le dépôt).
- Sondes distinctes : *readiness* = `/health` (dépendances joignables), *liveness* = port TCP, pour qu'une panne
  de la base retire le service du trafic sans le redémarrer en boucle.
- `portal-rest` tourne en **2 réplicas** : il est sans état, et sa migration est protégée par un verrou consultatif
  PostgreSQL. Les services qui gardent un état en mémoire (flux gRPC, souscriptions GraphQL, orchestrateur abonné
  aux alertes) restent à 1 réplica ; l'orchestrateur se met à jour en `Recreate` pour ne jamais traiter une alerte deux fois.
- Conteneurs non-root, ressources demandées et limitées.
- Résilience : `kubectl --context kind-smart-healthcare -n smart-healthcare scale deploy/insurance-soap --replicas=0`,
  injecter un scénario, puis `--replicas=1`.

## Production : https://health.mahmoudamri.me

Même déploiement Kubernetes, sur k3s dans une VM Oracle Cloud (ARM, un cœur partagé avec d'autres services).
[`k8s/production/`](k8s/production) réutilise `k8s/base/` et ajoute :

- une entrée HTTPS (Ingress Traefik) avec un certificat Let's Encrypt obtenu et renouvelé par cert-manager, et la
  redirection HTTP → HTTPS ;
- un cookie de session réservé à HTTPS, et l'IP réelle du client derrière Traefik puis nginx (quotas par visiteur) ;
- Jaeger non exposé : `ssh -L 16687:localhost:30687 pfe-server`, puis http://localhost:16687 ;
- de petites réservations CPU, et Pod Security « baseline » sur le namespace ;
- des mots de passe de production générés une seule fois sur le cluster (aucun secret dans le dépôt).

```bash
bash k8s/production/deploy.sh    # depuis un dépôt propre : images ARM étiquetées avec le commit, envoyées par SSH
BASE_URL=https://health.mahmoudamri.me node scripts/smoke.mjs
```

Les images sont construites sur la machine de développement (émulation ARM) puis importées directement dans
containerd sur la VM : pas de registre, et le cœur unique du serveur n'est pas mobilisé par les builds.

## Lancer sans Docker (développement)

Node.js ≥ 22. Démarrer l'infrastructure avec `docker compose up -d postgres jaeger`. Dans chaque dossier
`services/*`, `gateway` et `web` : `npm install`. Démarrer ensuite `telemetry-grpc`, `insurance-soap`, `portal-rest`,
`assistant-ai`, `dashboard-graphql`, `orchestrator`, `gateway` et `iot-sensors` avec `npm start`, en donnant aux
services qui ont une base leur `DATABASE_URL` (par exemple `postgres://portal:<PORTAL_DB_PASSWORD>@localhost:5433/portal`).
Lancer enfin le client avec `npm run dev` (http://localhost:5173, `/api` relayé vers la gateway).

## Arborescence

```
contracts/        WSDL, OpenAPI (portail, assistant IA), SDL GraphQL, .proto — partagés par tous les services
shared/           données de démonstration (patients) ; otel-shutdown.mjs (arrêt propre avec OpenTelemetry)
infra/postgres/   création des bases et des rôles (database per service)
services/
  insurance-soap/     SOAP    — src/cnam.js (règles métier + signature), src/db.js, src/server.js
  portal-rest/        REST    — src/server.js, src/mission.js (trajets d'ambulance), src/db.js
  dashboard-graphql/  GraphQL — src/resolvers.js, src/clinical.js, src/db.js
  telemetry-grpc/     gRPC    — src/assess.js (NEWS2 + alertes), src/server.js, src/db.js
  assistant-ai/       IA      — src/gemini.js (LLM), src/rules.js (repli), src/server.js
  iot-sensors/        capteurs virtuels — src/ecg.js, src/scenarios.js
  orchestrator/       workflow — src/workflow.js, src/clients.js, src/db.js
gateway/          API Gateway — auth, proxy, médiation gRPC → SSE, supervision
web/              client React (PWA) + nginx
k8s/              base/ (manifestes communs), deploy.sh (cluster kind local), production/ (k3s, HTTPS)
scripts/smoke.mjs test de bout en bout
```

## Choix et limites assumés

- Tarifs CNAM, nomenclature et codes APCI **simulés** à titre pédagogique ; une APCI couvre ici tous les actes du patient.
- NEWS2 calculé en supposant le patient à l'air ambiant (échelle SpO₂ 1).
- Trajets d'ambulance **à vol d'oiseau** à 45 km/h (pas de moteur d'itinéraire), simulation accélérée ×6.
- Les synthèses IA aident la régulation mais ne posent pas de diagnostic. Les données sont fictives, et la clé Gemini
  gratuite a des quotas : en cas de refus, le repli par règles prend le relais automatiquement.
- La clé RSA de signature est générée au premier démarrage puis conservée en base ; sans `JWT_SECRET`, le secret
  JWT est aléatoire à chaque démarrage de la gateway (voir `.env.example`).
- Kubernetes sur un seul nœud (kind en local, k3s en production), sans autoscaling : un redémarrage de la VM coupe le service.
- Internet nécessaire pour les tuiles de la carte, GraphiQL et l'IA (le reste fonctionne hors ligne).
- Port du client web : `8088` par défaut (8080 est souvent occupé par Oracle XE / Tomcat), modifiable via `WEB_PORT`.
