// Garde-fous contre les requêtes abusives, vérifiés à la validation (avant toute exécution).
// Le schéma est cyclique (Patient.interventions -> Intervention.patient) : sans limite, une requête imbriquée
// grossit de façon exponentielle ; et chaque alias peut relancer un résolveur coûteux (aiBriefing appelle l'IA).
import { GraphQLError, Kind } from 'graphql';

export const MAX_DEPTH = 7;   // le client web descend à 4 niveaux ; marge pour explorer dans GraphiQL
export const MAX_ALIASES = 5;

// Profondeur d'un ensemble de sélections ; la profondeur de chaque fragment est mémorisée (coût linéaire).
function depthOf(selectionSet, context, fragments) {
  let max = 0;
  for (const sel of selectionSet?.selections ?? []) {
    if (sel.kind === Kind.FIELD) {
      max = Math.max(max, 1 + depthOf(sel.selectionSet, context, fragments));
    } else if (sel.kind === Kind.INLINE_FRAGMENT) {
      max = Math.max(max, depthOf(sel.selectionSet, context, fragments));
    } else {
      const name = sel.name.value;
      if (!fragments.has(name)) {
        fragments.set(name, 0); // fragments cycliques : déjà rejetés par graphql, on évite juste la boucle
        fragments.set(name, depthOf(context.getFragment(name)?.selectionSet, context, fragments));
      }
      max = Math.max(max, fragments.get(name));
    }
  }
  return max;
}

export function queryLimits(context) {
  let aliases = 0;
  return {
    Field(node) {
      if (node.alias && ++aliases === MAX_ALIASES + 1) {
        context.reportError(new GraphQLError(`Trop d'alias dans la requête (maximum ${MAX_ALIASES})`, { nodes: node }));
      }
    },
    OperationDefinition(node) {
      const depth = depthOf(node.selectionSet, context, new Map());
      if (depth > MAX_DEPTH) {
        context.reportError(new GraphQLError(`Requête trop profonde : ${depth} niveaux (maximum ${MAX_DEPTH})`, { nodes: node }));
      }
    },
  };
}
