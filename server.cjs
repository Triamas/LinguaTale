const express = require('express');
const path = require('path');
const { execFile } = require('child_process');

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const { registerApiRoutes } = await import('./server/api.ts');
  const app = express();

  registerApiRoutes(app);

  // Serve the static files from the Vite build output
  app.use(express.static(path.join(__dirname, 'dist')));

  // Fallback for SPA routing (Express 5 compatible wildcard)
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(__dirname, 'dist', 'index.html'));
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LinguaTale is running on http://localhost:${PORT}`);

    // Open the default browser only on local Windows runs
    if (process.platform === 'win32' && !process.env.CI) {
      execFile('cmd', ['/c', 'start', '', `http://localhost:${PORT}`], () => {});
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
