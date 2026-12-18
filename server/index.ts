import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { createLicenseSignerHandler } from './license-signer';

const port = Number(process.env.PORT || 8787);
const host = '0.0.0.0';
const dataDir = (process.env.LICENSE_DATA_DIR || path.resolve(process.cwd(), 'data')).trim();

const handler = createLicenseSignerHandler({ dataDir });
const server = http.createServer((req, res) => {
  void handler(req, res).catch((err) => {
    console.error('[alsadiq-license-server] Unhandled error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  });
});

server.listen(port, host, () => {
  const hasKey = Boolean((process.env.LICENSE_ED25519_PRIVATE_KEY || '').trim());
  const hasAdmin = Boolean((process.env.ACTIVATOR_ADMIN_TOKEN || '').trim());
  console.log(`[alsadiq-license-server] Listening on http://${host}:${port}`);
  console.log(`[alsadiq-license-server] Data directory: ${dataDir}`);
  console.log(`[alsadiq-license-server] Configured -> privateKey=${hasKey}, adminToken=${hasAdmin}`);
});

const shutdown = () => {
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
