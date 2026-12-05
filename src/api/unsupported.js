export function unsupportedEndpoint(name, details = {}) {
  return async (req, reply) => reply.code(501).send({
    error: {
      code: 'endpoint_not_implemented',
      message: `${name} is documented but not implemented yet.`,
      status: 'planned',
      target: 'third_party_public_data',
      needs: details.needs || 'X operation discovery, variable mapping, normalization, and tests.',
      params: details.params || []
    }
  });
}
