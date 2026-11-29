// Service 3 — Tableau de bord médical & consolidation de santé (GraphQL, souscriptions SSE).
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { createSchema, createYoga } from 'graphql-yoga';
import { createContext, resolvers } from './resolvers.js';
import { migrate } from './db.js';
import { queryLimits } from './limits.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const PORT = Number(process.env.PORT ?? 8003);

const DEFAULT_QUERY = `# Une seule requête : dossier (local) + constantes & alertes (gRPC) + RDV (REST)
query PatientsARisque {
  patients(filter: { riskLevels: [HIGH, MEDIUM, LOW_MEDIUM] }) {
    fullName
    department
    risk { news2 level }
    vitals { heartRate spo2 respiratoryRate temperature }
    alerts(limit: 3) { severity message at }
    treatment { name dosage }
    appointments { start doctorName reason }
  }
}
`;

const yoga = createYoga({
  schema: createSchema({
    typeDefs: fs.readFileSync(path.join(ROOT, 'contracts/dashboard.graphql'), 'utf8'),
    resolvers,
  }),
  graphqlEndpoint: '/graphql',
  context: createContext,
  // Profondeur et alias bornés avant l'exécution (src/limits.js).
  plugins: [{ onValidate: ({ addValidationRule }) => addValidationRule(queryLimits) }],
  // Appelé uniquement par la gateway, en même origine : aucun en-tête CORS ne doit être renvoyé au navigateur.
  cors: false,
  graphiql: {
    title: 'Smart Healthcare — GraphQL',
    defaultQuery: DEFAULT_QUERY,
    // GraphiQL est servi derrière la gateway : il doit appeler l'URL publique.
    endpoint: process.env.GRAPHIQL_ENDPOINT ?? '/graphql',
  },
});

await migrate();
createServer(yoga).listen(PORT, () => {
  console.log(`Tableau de bord GraphQL : http://localhost:${PORT}/graphql`);
});
