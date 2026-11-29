# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Évaluateurs (jury / enseignant)** — l'audience réelle : ils évaluent un projet de 3ᵉ année ING GINF, cours *Service Oriented Computing* (2026-2027), pendant une démonstration en direct à l'oral. Ils regardent soit un écran projeté à distance, soit l'écran du portable (1536×864) de près ; l'interface doit tenir dans les deux situations.
- **Rôles simulés dans l'application** :
  - *Médecin / régulateur* : surveille en continu des patients télésuivis à domicile, réagit aux alertes, consulte des dossiers consolidés, vérifie la couverture CNAM.
  - *Patient* : gère ses rendez-vous, ordonnances et coordonnées.
  - *Administrateur* : supervise la santé de la plateforme.

## Product Purpose

Plateforme d'hôpital connecté et de suivi de santé à domicile qui interconnecte des services hétérogènes (SOAP, REST, GraphQL, gRPC) derrière une API Gateway et les expose dans un client web unique. Succès = le jury voit, en direct et de façon lisible, une alerte biométrique déclencher automatiquement un processus métier traversant les quatre protocoles, et comprend l'architecture qui le rend possible.

## Positioning

Ce n'est pas un tableau de bord médical générique : chaque écran montre un protocole au travail (flux gRPC, enveloppes SOAP, contrat OpenAPI, requête GraphQL unique), et le processus d'urgence orchestré est visible pas à pas, avec ses messages bruts, sa résilience et sa traçabilité.

## Operating Context

- Démonstration orale chronométrée : connexion par comptes de démo, injection de scénarios cliniques (arrêt cardiaque, détresse respiratoire, chute, sepsis), suivi du workflow, puis vue patient.
- Déploiement local par `docker compose` (client web sur le port 8088) ; manifestes Kubernetes en complément.
- Données de démonstration fictives (6 patients tunisiens, nomenclature et tarifs CNAM simulés).
- L'accès Internet pendant l'oral n'est pas garanti.

## Capabilities and Constraints

- Interface en **français**.
- Rôles : médecin, patient, administrateur (JWT, accès filtré par rôle).
- Temps réel par SSE : constantes + tracé ECG, alertes, workflows, interventions (souscription GraphQL).
- Fonctionnalités en cours d'ajout : persistance PostgreSQL par service, traçage distribué (Jaeger), carte des ambulances en direct, synthèse clinique par IA (Gemini, avec repli déterministe), application installable (PWA), manifestes Kubernetes.
- Score de risque NEWS2 (Royal College of Physicians) ; terminologie CNAM (lettres-clés, APCI, filières, feuille de soins).

## Brand Commitments

- Nom : **Smart Health** (confirmé, repris de l'énoncé).
- Mention du cours et de l'année uniquement ; **aucun crédit d'école ni nom d'équipe** à afficher.

## Evidence on Hand

- Énoncé du projet (PDF « Projet 3ème année ING GINF »).
- Contrats techniques dans `contracts/` (WSDL, OpenAPI, SDL, .proto) ; test de bout en bout `scripts/smoke.mjs`.
- Aucune donnée réelle de patient, aucun témoignage, aucune statistique d'usage : ne rien inventer de tel.

## Product Principles

1. **Montrer le protocole, pas seulement le résultat** : chaque échange inter-services doit pouvoir être inspecté.
2. **L'urgence d'abord** : une alerte critique prime visuellement sur tout le reste, et le parcours de prise en charge ne bloque jamais sur un service annexe.
3. **Lisible à distance comme de près** : une démonstration projetée doit rester compréhensible sans zoom.
4. **Honnêteté des données** : tout ce qui est simulé (tarifs, IA en repli, capteurs) est présenté comme tel.

## Accessibility & Inclusion

- Lisibilité sur projecteur (contraste élevé, tailles généreuses pour les valeurs critiques).
- Les alarmes ne reposent jamais sur la couleur ou le son seuls (texte explicite), et respectent `prefers-reduced-motion`.
