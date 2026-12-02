/**
 * Network protocol version. Bump on any breaking change to the wire format.
 * Sent in the handshake together with the content hash (§7.3 step 6).
 */
export const PROTOCOL_VERSION = 2;

/** Response shape of the server's GET /health endpoint. */
export interface HealthResponse {
  ok: true;
  service: 'nearshore-server';
  environment: string;
  protocolVersion: number;
  contentHash: string;
  time: number;
}
