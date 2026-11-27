import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { migrations } from './migrations';

export type Row = Record<string, any>;
export type Param = SQLInputValue;

let db: DatabaseSync | null = null;

export function openDb(file = process.env.DATABASE_PATH || 'database/servmax.db'): DatabaseSync {
  if (db) return db;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function closeDb(): void {
  db?.close();
  db = null;
}

function migrate(d: DatabaseSync): void {
  d.exec('CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set((d.prepare('SELECT id FROM _migrations').all() as Row[]).map((r) => r.id));
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    d.exec('BEGIN');
    try {
      d.exec(m.sql);
      d.prepare('INSERT INTO _migrations(id, applied_at) VALUES (?, ?)').run(m.id, now());
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  }
}

function conn(): DatabaseSync {
  return db ?? openDb();
}

export const all = <T = Row>(sql: string, ...p: Param[]): T[] => conn().prepare(sql).all(...p) as T[];
export const get = <T = Row>(sql: string, ...p: Param[]): T | undefined =>
  conn().prepare(sql).get(...p) as T | undefined;
export const run = (sql: string, ...p: Param[]) => conn().prepare(sql).run(...p);

let depth = 0;
/** Transação atômica; aninhamento reaproveita a transação externa. */
export function tx<T>(fn: () => T): T {
  const d = conn();
  if (depth > 0) return fn();
  d.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

export const uid = (): string => crypto.randomUUID();
const TZ = process.env.APP_TZ || 'America/Sao_Paulo';
const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** Instante atual como ISO no fuso da empresa (ex.: 2026-11-26T23:52:10.123-03:00); substr(1,10) dá a data local. */
export function now(): string {
  const d = new Date();
  const [date, time] = fmt.format(d).split(' ');
  const asUtc = Date.parse(`${date}T${time}Z`);
  const offMin = Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  const sign = offMin < 0 ? '-' : '+';
  const a = Math.abs(offMin);
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${date}T${time}.${ms}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
export const today = (): string => now().slice(0, 10);

/** Numeração sequencial por ano: VND-2026-0001. */
export function nextNumber(prefix: string): string {
  const year = new Date().getFullYear();
  const name = `${prefix}-${year}`;
  const row = get<{ value: number }>('SELECT value FROM sequences WHERE name = ?', name);
  const value = (row?.value ?? 0) + 1;
  run('INSERT INTO sequences(name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value', name, value);
  return `${prefix}-${year}-${String(value).padStart(4, '0')}`;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export const bad = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const notFound = (msg = 'Registro não encontrado.') => new HttpError(404, msg);
export const conflict = (msg: string) => new HttpError(409, msg);
export const forbidden = (msg = 'Sem permissão.') => new HttpError(403, msg);
