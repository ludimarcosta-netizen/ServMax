import dotenv from 'dotenv';
import express from 'express';
import path from 'node:path';
import { createApp } from './server/app';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function main() {
  const app = createApp();

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const dist = path.join(process.cwd(), 'dist');
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.listen(PORT, '0.0.0.0', () => console.log(`SERVMAX em http://localhost:${PORT} (${isProd ? 'produção' : 'desenvolvimento'})`));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
