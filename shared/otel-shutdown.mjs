// Chargé après l'instrumentation OpenTelemetry (NODE_OPTIONS). Celle-ci écoute SIGTERM pour vider ses traces,
// ce qui annule l'arrêt par défaut de Node : sans ce module, Kubernetes attendrait 30 s avant de tuer le pod.
// On laisse 1 s à l'export des dernières traces, puis on quitte.
process.once('SIGTERM', () => setTimeout(() => process.exit(0), 1000));
