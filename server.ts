import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

// Check for dist or build directory
let staticDir = path.resolve(__dirname, 'dist');
if (!fs.existsSync(staticDir) && fs.existsSync(path.resolve(__dirname, 'build'))) {
  staticDir = path.resolve(__dirname, 'build');
}

app.use(express.static(staticDir));

// Health check endpoint
app.get('/healthz', (req, res) => {
  res.status(200).send('OK');
});

// Fallback for React SPA client-side routing
app.get('*', (req, res) => {
  const indexPath = path.join(staticDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send('Not Found');
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`✓ Production server listening on http://0.0.0.0:${PORT}`);
});
