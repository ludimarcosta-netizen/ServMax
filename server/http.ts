import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { HttpError, bad } from './db';
import { can, type Resource, type Role } from '../shared/permissions';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  employeeId: string | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

/** Handler async com repasse de erros ao middleware central. */
export const wrap =
  (fn: (req: Request, res: Response) => unknown | Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .then((out) => {
        if (out !== undefined && !res.headersSent) res.json(out);
      })
      .catch(next);
  };

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
  next();
};

export const requirePerm =
  (res: Resource, action: 'r' | 'w'): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
    if (!can(req.user.role, res, action)) return next(new HttpError(403, 'Seu perfil não tem permissão para esta ação.'));
    next();
  };

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/UNIQUE constraint failed/.test(msg)) return res.status(409).json({ error: 'Já existe um registro com esse valor único.' });
  if (/FOREIGN KEY constraint failed/.test(msg)) return res.status(409).json({ error: 'Registro vinculado a outros dados; operação não permitida.' });
  if (/CHECK constraint failed/.test(msg)) return res.status(400).json({ error: 'Valor inválido para o campo.' });
  if ((err as { type?: string })?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
  console.error('[erro]', err);
  res.status(500).json({ error: 'Erro interno. Tente novamente.' });
}

// ---------- validação de entrada ----------
type Obj = Record<string, unknown>;
export const asObj = (v: unknown): Obj => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad('Corpo da requisição inválido.');
  return v as Obj;
};

export function str(o: Obj, k: string, opts: { required?: boolean; max?: number } = {}): string | null {
  const v = o[k];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw bad(`Campo obrigatório: ${k}.`);
    return null;
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw bad(`Campo inválido: ${k}.`);
  const s = String(v).trim();
  if (opts.required && !s) throw bad(`Campo obrigatório: ${k}.`);
  if (s.length > (opts.max ?? 2000)) throw bad(`Campo muito longo: ${k}.`);
  return s || null;
}

export function num(o: Obj, k: string, opts: { required?: boolean; min?: number; max?: number; int?: boolean; def?: number } = {}): number {
  const v = o[k];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw bad(`Campo obrigatório: ${k}.`);
    return opts.def ?? 0;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw bad(`Número inválido: ${k}.`);
  if (opts.int && !Number.isInteger(n)) throw bad(`${k} deve ser inteiro.`);
  if (opts.min !== undefined && n < opts.min) throw bad(`${k} deve ser ≥ ${opts.min}.`);
  if (opts.max !== undefined && n > opts.max) throw bad(`${k} deve ser ≤ ${opts.max}.`);
  return n;
}

export function oneOf<T extends string>(o: Obj, k: string, values: readonly T[], def?: T): T {
  const v = o[k];
  if (v === undefined || v === null || v === '') {
    if (def !== undefined) return def;
    throw bad(`Campo obrigatório: ${k}.`);
  }
  if (!values.includes(v as T)) throw bad(`Valor inválido para ${k}.`);
  return v as T;
}

export const isoDate = (o: Obj, k: string, required = false): string | null => {
  const s = str(o, k, { required, max: 30 });
  if (s && !/^\d{4}-\d{2}-\d{2}/.test(s)) throw bad(`Data inválida: ${k}.`);
  return s ? s.slice(0, 10) : null;
};

export const arr = (o: Obj, k: string, required = false): Obj[] => {
  const v = o[k];
  if (v === undefined || v === null) {
    if (required) throw bad(`Campo obrigatório: ${k}.`);
    return [];
  }
  if (!Array.isArray(v)) throw bad(`Lista inválida: ${k}.`);
  return v.map(asObj);
};

export const page = (req: Request) => {
  const p = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const size = Math.min(200, Math.max(1, parseInt(String(req.query.pageSize ?? '25'), 10) || 25));
  return { page: p, size, offset: (p - 1) * size };
};

export const qstr = (req: Request, k: string): string => (typeof req.query[k] === 'string' ? (req.query[k] as string) : '');
export const likeParam = (s: string): string => `%${s.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
