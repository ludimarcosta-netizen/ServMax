import express, { type Express } from 'express';
import { authRouter, jsonOnlyWrites, loadUser, usersRouter } from './auth';
import { crudRouters } from './crud';
import { errorHandler, requireAuth } from './http';
import { productsRouter, stockRouter } from './routes-catalog';
import { conditionalsRouter, publicRouter, purchasesRouter, quotesRouter, salesRouter, workOrdersRouter } from './routes-docs';
import { cashRouter, commissionsRouter, financeRouter } from './routes-finance';
import { aiRouter, auditRouter, dashboardRouter, reportsRouter, settingsRouter } from './routes-misc';
import { projectsRouter } from './routes-projects';
import { seedRouter } from './seed';
import { openDb } from './db';

/** Monta a API (sem servir front); reutilizado por server.ts e pelos testes. */
export function createApp(): Express {
  openDb();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY === 'true');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  const api = express.Router();
  api.use(jsonOnlyWrites);
  api.get('/health', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
  api.use('/public', publicRouter);
  api.use(loadUser);
  api.use('/auth', authRouter);
  api.use(requireAuth);
  api.use('/users', usersRouter);
  for (const c of crudRouters) api.use(c.path, c.router);
  api.use('/products', productsRouter);
  api.use('/stock', stockRouter);
  api.use('/sales', salesRouter);
  api.use('/quotes', quotesRouter);
  api.use('/conditionals', conditionalsRouter);
  api.use('/workorders', workOrdersRouter);
  api.use('/purchases', purchasesRouter);
  api.use('/finance', financeRouter);
  api.use('/cash', cashRouter);
  api.use('/commissions', commissionsRouter);
  api.use('/projects', projectsRouter);
  api.use('/dashboard', dashboardRouter);
  api.use('/reports', reportsRouter);
  api.use('/settings', settingsRouter);
  api.use('/audit', auditRouter);
  api.use('/ai', aiRouter);
  api.use('/admin', seedRouter);
  api.use((_req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));
  api.use(errorHandler);
  app.use('/api', api);
  return app;
}
