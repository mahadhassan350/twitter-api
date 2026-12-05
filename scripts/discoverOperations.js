import { discoverGraphQLOperationsFromProfiles } from '../src/browser/graphqlDiscovery.js';

const discovered = await discoverGraphQLOperationsFromProfiles();
console.log(JSON.stringify({
  discovered: discovered.length,
  operations: discovered.map((operation) => ({
    operationName: operation.operationName,
    queryId: operation.queryId,
    source: operation.source,
    discoveredAt: operation.discoveredAt
  }))
}, null, 2));
