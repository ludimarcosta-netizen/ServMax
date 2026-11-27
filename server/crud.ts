import { Router } from 'express';
import { all, bad, get, notFound, now, run, uid, conflict } from './db';
import { asObj, likeParam, page, qstr, requirePerm, wrap } from './http';
import { audit } from './audit';
import { ENTITIES, entityByKey, type EntityDef, type FieldDef } from '../shared/entities';

/** Converte e valida um campo conforme a definição compartilhada (única fonte de verdade). */
function coerce(f: FieldDef, raw: unknown): string | number | null {
  if (raw === undefined || raw === null || raw === '') {
    if (f.required) throw bad(`Campo obrigatório: ${f.label}.`);
    if (f.type === 'bool') return 0;
    if (f.type === 'money' || f.type === 'int' || f.type === 'number') return (f.default as number) ?? 0;
    return null;
  }
  switch (f.type) {
    case 'bool':
      return raw === true || raw === 1 || raw === '1' || raw === 'true' ? 1 : 0;
    case 'int':
    case 'money':
    case 'number': {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw bad(`Número inválido: ${f.label}.`);
      if ((f.type === 'int' || f.type === 'money') && !Number.isInteger(n)) throw bad(`${f.label} deve ser inteiro.`);
      if (f.min !== undefined && n < f.min) throw bad(`${f.label} deve ser ≥ ${f.min}.`);
      if (f.max !== undefined && n > f.max) throw bad(`${f.label} deve ser ≤ ${f.max}.`);
      return n;
    }
    case 'enum': {
      const v = String(raw);
      if (!f.options?.some((o) => o.value === v)) throw bad(`Valor inválido: ${f.label}.`);
      return v;
    }
    case 'date': {
      const v = String(raw);
      if (!/^\d{4}-\d{2}-\d{2}/.test(v)) throw bad(`Data inválida: ${f.label}.`);
      return v.slice(0, 10);
    }
    case 'time': {
      const v = String(raw);
      if (!/^\d{2}:\d{2}/.test(v)) throw bad(`Hora inválida: ${f.label}.`);
      return v.slice(0, 5);
    }
    case 'email': {
      const v = String(raw).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw bad(`E-mail inválido: ${f.label}.`);
      return v;
    }
    case 'ref': {
      const target = entityByKey(f.ref!);
      const v = String(raw);
      if (target && !get(`SELECT 1 AS x FROM ${target.table} WHERE id = ?`, v)) throw bad(`Registro inexistente: ${f.label}.`);
      return v;
    }
    default: {
      const v = String(raw).trim();
      const max = f.max ?? (f.type === 'longtext' ? 4000 : 200);
      if (v.length > max) throw bad(`Texto muito longo: ${f.label}.`);
      return v || (f.required ? (() => { throw bad(`Campo obrigatório: ${f.label}.`); })() : null);
    }
  }
}

function refSelects(def: EntityDef): string {
  return def.fields
    .filter((f) => f.type === 'ref')
    .map((f) => {
      const t = entityByKey(f.ref!)!;
      return `, (SELECT ${t.titleField} FROM ${t.table} WHERE id = t.${f.name}) AS ${f.name}__label`;
    })
    .join('');
}

export function crudRouter(def: EntityDef): Router {
  const r = Router();
  const fieldNames = new Set(def.fields.map((f) => f.name));

  r.get('/', requirePerm(def.resource, 'r'), wrap((req) => {
    const { page: p, size, offset } = page(req);
    const where: string[] = [];
    const params: (string | number)[] = [];
    const q = qstr(req, 'search').trim();
    if (q && def.search.length) {
      where.push('(' + def.search.map((c) => `t.${c} LIKE ? ESCAPE '\\'`).join(' OR ') + ')');
      def.search.forEach(() => params.push(likeParam(q)));
    }
    for (const f of def.filters ?? []) {
      const v = qstr(req, f);
      if (v) { where.push(`t.${f} = ?`); params.push(v); }
    }
    if (def.softDelete && qstr(req, 'inactive') !== '1') where.push('t.active = 1');
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${def.table} t ${w}`, ...params)!.n;
    const items = all(`SELECT t.*${refSelects(def)} FROM ${def.table} t ${w} ORDER BY ${def.orderBy} LIMIT ? OFFSET ?`, ...params, size, offset);
    return { items, total, page: p, pageSize: size };
  }));

  r.get('/:id', requirePerm(def.resource, 'r'), wrap((req) => {
    const row = get(`SELECT t.*${refSelects(def)} FROM ${def.table} t WHERE t.id = ?`, String(req.params.id));
    if (!row) throw notFound();
    return row;
  }));

  r.post('/', requirePerm(def.resource, 'w'), wrap((req, res) => {
    const b = asObj(req.body);
    const data: Record<string, string | number | null> = {};
    for (const f of def.fields) data[f.name] = coerce(f, b[f.name] ?? f.default);
    const id = uid();
    const t = now();
    const cols = Object.keys(data);
    const hasTs = !['project_stages'].includes(def.table);
    run(
      `INSERT INTO ${def.table}(id, ${cols.join(', ')}${hasTs ? ', created_at, updated_at' : ''}) VALUES (?, ${cols.map(() => '?').join(', ')}${hasTs ? ', ?, ?' : ''})`,
      id, ...cols.map((c) => data[c]), ...(hasTs ? [t, t] : []),
    );
    audit(req.user, 'create', def.key, id, String(data[def.titleField] ?? ''));
    res.status(201);
    return get(`SELECT t.*${refSelects(def)} FROM ${def.table} t WHERE t.id = ?`, id);
  }));

  r.patch('/:id', requirePerm(def.resource, 'w'), wrap((req) => {
    const id = String(req.params.id);
    if (!get(`SELECT 1 AS x FROM ${def.table} WHERE id = ?`, id)) throw notFound();
    const b = asObj(req.body);
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    for (const f of def.fields) {
      if (b[f.name] === undefined || !fieldNames.has(f.name)) continue;
      sets.push(`${f.name} = ?`);
      vals.push(coerce(f, b[f.name]));
    }
    if (def.softDelete && b.active !== undefined) { sets.push('active = ?'); vals.push(b.active ? 1 : 0); }
    if (!sets.length) throw bad('Nada para atualizar.');
    run(`UPDATE ${def.table} SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...vals, now(), id);
    audit(req.user, 'update', def.key, id);
    return get(`SELECT t.*${refSelects(def)} FROM ${def.table} t WHERE t.id = ?`, id);
  }));

  r.delete('/:id', requirePerm(def.resource, 'w'), wrap((req) => {
    const id = String(req.params.id);
    if (!get(`SELECT 1 AS x FROM ${def.table} WHERE id = ?`, id)) throw notFound();
    if (def.softDelete) {
      run(`UPDATE ${def.table} SET active = 0, updated_at = ? WHERE id = ?`, now(), id);
    } else {
      try { run(`DELETE FROM ${def.table} WHERE id = ?`, id); } catch { throw conflict('Registro vinculado a outros dados; não pode ser excluído.'); }
    }
    audit(req.user, 'delete', def.key, id);
    return { ok: true };
  }));

  return r;
}

export const crudRouters = ENTITIES.map((e) => ({ path: `/${e.key}`, router: crudRouter(e) }));
