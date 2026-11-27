import { Router } from 'express';
import { all, bad, conflict, get, nextNumber, notFound, now, run, today, tx, uid, type Row } from './db';
import { asObj, isoDate, likeParam, num, oneOf, page, qstr, requirePerm, str, wrap } from './http';
import { audit } from './audit';
import { createEntries } from './services/finance';
import { applyMovement, reverseByRef } from './services/stock';

export const projectsRouter = Router();
projectsRouter.use(requirePerm('projects', 'r'));

const STATUS = ['PLANEJAMENTO', 'EM_ANDAMENTO', 'PAUSADA', 'CONCLUIDA', 'CANCELADA'] as const;

function summary(id: string) {
  const p = get<Row>(
    `SELECT p.*, c.name AS customer_name, e.name AS manager_name FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN employees e ON e.id = p.manager_id WHERE p.id = ?`, id);
  if (!p) throw notFound();
  const stages = all<Row>(
    `SELECT s.*, COALESCE((SELECT SUM(total_cents) FROM project_costs WHERE stage_id = s.id),0) AS cost_cents FROM project_stages s WHERE s.project_id = ? ORDER BY s.position`, id);
  const costs = all<Row>(
    `SELECT pc.*, s.name AS stage_name, sp.name AS supplier_name FROM project_costs pc LEFT JOIN project_stages s ON s.id = pc.stage_id
     LEFT JOIN suppliers sp ON sp.id = pc.supplier_id WHERE pc.project_id = ? ORDER BY pc.date DESC, pc.created_at DESC`, id);
  const measurements = all<Row>('SELECT * FROM project_measurements WHERE project_id = ? ORDER BY number', id);
  const spent = costs.reduce((s, c) => s + c.total_cents, 0);
  const billed = measurements.filter((m) => m.status === 'FATURADA').reduce((s, m) => s + m.amount_cents, 0);
  const measured = measurements.reduce((s, m) => s + m.amount_cents, 0);
  const progress = stages.length ? stages.reduce((s, st) => s + st.progress_pct, 0) / stages.length : 0;
  return {
    ...p, stages, costs, measurements,
    totals: { spent_cents: spent, budget_cents: p.budget_cents, balance_cents: p.budget_cents - spent, billed_cents: billed, measured_cents: measured, margin_cents: p.contract_cents - spent, progress_pct: Math.round(progress * 10) / 10 },
  };
}

projectsRouter.get('/', wrap((req) => {
  const { page: pg, size, offset } = page(req);
  const where: string[] = [];
  const params: string[] = [];
  const q = qstr(req, 'search').trim();
  if (q) { where.push("(p.name LIKE ? ESCAPE '\\' OR p.number LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')"); params.push(likeParam(q), likeParam(q), likeParam(q)); }
  if (qstr(req, 'status')) { where.push('p.status = ?'); params.push(qstr(req, 'status')); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM projects p LEFT JOIN customers c ON c.id = p.customer_id ${w}`, ...params)!.n;
  const items = all(
    `SELECT p.id, p.number, p.name, p.status, p.budget_cents, p.contract_cents, p.start_date, p.end_date, c.name AS customer_name,
       COALESCE((SELECT SUM(total_cents) FROM project_costs WHERE project_id = p.id),0) AS spent_cents,
       COALESCE((SELECT AVG(progress_pct) FROM project_stages WHERE project_id = p.id),0) AS progress_pct
     FROM projects p LEFT JOIN customers c ON c.id = p.customer_id ${w} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`, ...params, size, offset);
  return { items, total, page: pg, pageSize: size };
}));

projectsRouter.get('/:id', wrap((req) => summary(String(req.params.id))));

function projectBody(b: Record<string, unknown>) {
  return {
    name: str(b, 'name', { required: true, max: 200 })!, customerId: str(b, 'customerId'), managerId: str(b, 'managerId'), address: str(b, 'address', { max: 300 }),
    status: oneOf(b, 'status', STATUS, 'PLANEJAMENTO'), budget: num(b, 'budgetCents', { int: true, min: 0 }), contract: num(b, 'contractCents', { int: true, min: 0 }),
    start: isoDate(b, 'startDate'), end: isoDate(b, 'endDate'), notes: str(b, 'notes', { max: 2000 }),
  };
}

projectsRouter.post('/', requirePerm('projects', 'w'), wrap((req, res) => {
  const p = projectBody(asObj(req.body));
  const id = uid();
  const t = now();
  run(`INSERT INTO projects(id, number, name, customer_id, manager_id, address, status, budget_cents, contract_cents, start_date, end_date, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, nextNumber('OBR'), p.name, p.customerId, p.managerId, p.address, p.status, p.budget, p.contract, p.start, p.end, p.notes, t, t);
  audit(req.user, 'create', 'projects', id, p.name);
  res.status(201);
  return summary(id);
}));

projectsRouter.put('/:id', requirePerm('projects', 'w'), wrap((req) => {
  const id = String(req.params.id);
  if (!get('SELECT 1 AS x FROM projects WHERE id = ?', id)) throw notFound();
  const p = projectBody(asObj(req.body));
  run(`UPDATE projects SET name=?, customer_id=?, manager_id=?, address=?, status=?, budget_cents=?, contract_cents=?, start_date=?, end_date=?, notes=?, updated_at=? WHERE id=?`,
    p.name, p.customerId, p.managerId, p.address, p.status, p.budget, p.contract, p.start, p.end, p.notes, now(), id);
  audit(req.user, 'update', 'projects', id);
  return summary(id);
}));

const assertOpen = (id: string) => {
  const p = get<Row>('SELECT status FROM projects WHERE id = ?', id);
  if (!p) throw notFound();
  if (['CONCLUIDA', 'CANCELADA'].includes(p.status)) throw conflict('Obra encerrada.');
};

// etapas
projectsRouter.post('/:id/stages', requirePerm('projects', 'w'), wrap((req) => {
  const id = String(req.params.id);
  assertOpen(id);
  const b = asObj(req.body);
  const pos = (get<{ m: number }>('SELECT COALESCE(MAX(position),0)+1 AS m FROM project_stages WHERE project_id = ?', id)!.m);
  run('INSERT INTO project_stages(id, project_id, name, position, start_date, end_date, progress_pct, status, budget_cents) VALUES (?,?,?,?,?,?,0,?,?)',
    uid(), id, str(b, 'name', { required: true, max: 150 })!, pos, isoDate(b, 'startDate'), isoDate(b, 'endDate'), 'PENDENTE', num(b, 'budgetCents', { int: true, min: 0 }));
  return summary(id);
}));
projectsRouter.patch('/:id/stages/:stageId', requirePerm('projects', 'w'), wrap((req) => {
  const id = String(req.params.id);
  const s = get<Row>('SELECT * FROM project_stages WHERE id = ? AND project_id = ?', String(req.params.stageId), id);
  if (!s) throw notFound();
  const b = asObj(req.body);
  const progress = b.progressPct === undefined ? s.progress_pct : num(b, 'progressPct', { min: 0, max: 100 });
  const status = progress >= 100 ? 'CONCLUIDA' : progress > 0 ? 'EM_ANDAMENTO' : 'PENDENTE';
  run('UPDATE project_stages SET name=?, start_date=?, end_date=?, progress_pct=?, status=?, budget_cents=? WHERE id=?',
    b.name === undefined ? s.name : str(b, 'name', { required: true, max: 150 })!, b.startDate === undefined ? s.start_date : isoDate(b, 'startDate'),
    b.endDate === undefined ? s.end_date : isoDate(b, 'endDate'), progress, status, b.budgetCents === undefined ? s.budget_cents : num(b, 'budgetCents', { int: true, min: 0 }), s.id);
  return summary(id);
}));
projectsRouter.delete('/:id/stages/:stageId', requirePerm('projects', 'w'), wrap((req) => {
  const id = String(req.params.id);
  if (get('SELECT 1 AS x FROM project_costs WHERE stage_id = ?', String(req.params.stageId))) throw conflict('Etapa com custos lançados.');
  run('DELETE FROM project_stages WHERE id = ? AND project_id = ?', String(req.params.stageId), id);
  return summary(id);
}));

// custos (material do estoque baixa saldo)
projectsRouter.post('/:id/costs', requirePerm('projects', 'w'), wrap((req) => {
  const id = String(req.params.id);
  assertOpen(id);
  const b = asObj(req.body);
  tx(() => {
    const kind = oneOf(b, 'kind', ['MATERIAL', 'MAO_DE_OBRA', 'TERCEIRIZADO', 'OUTRO'] as const);
    const qty = num(b, 'qty', { min: 0.001, def: 1 });
    const variantId = str(b, 'variantId');
    let unitCost = num(b, 'unitCostCents', { int: true, min: 0, def: -1 });
    let description = str(b, 'description', { max: 200 });
    const stageId = str(b, 'stageId');
    if (stageId && !get('SELECT 1 AS x FROM project_stages WHERE id = ? AND project_id = ?', stageId, id)) throw bad('Etapa inválida.');
    if (variantId) {
      const v = get<Row>('SELECT v.cost_cents, v.label, p.name FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?', variantId);
      if (!v) throw bad('Material inexistente.');
      if (unitCost < 0) unitCost = v.cost_cents;
      description = description || (v.label ? `${v.name} — ${v.label}` : v.name);
    }
    if (!description) throw bad('Informe a descrição.');
    if (unitCost < 0) throw bad('Informe o custo unitário.');
    const cid = uid();
    run('INSERT INTO project_costs(id, project_id, stage_id, kind, description, variant_id, qty, unit_cost_cents, total_cents, date, supplier_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      cid, id, stageId, kind, description, variantId, qty, unitCost, Math.round(qty * unitCost), isoDate(b, 'date') ?? today(), str(b, 'supplierId'), now());
    if (variantId) applyMovement({ variantId, type: 'SAIDA_OBRA', qty: -qty, unitCostCents: unitCost, refType: 'PROJECT_COST', refId: cid, userId: req.user!.id, note: String(id) });
    audit(req.user, 'cost', 'projects', id, description);
  });
  return summary(id);
}));
projectsRouter.delete('/:id/costs/:costId', requirePerm('projects', 'w'), wrap((req) => {
  const id = String(req.params.id);
  assertOpen(id);
  tx(() => {
    const c = get<Row>('SELECT * FROM project_costs WHERE id = ? AND project_id = ?', String(req.params.costId), id);
    if (!c) throw notFound();
    if (c.variant_id) reverseByRef('PROJECT_COST', c.id, req.user!.id, 'Custo removido da obra');
    run('DELETE FROM project_costs WHERE id = ?', c.id);
  });
  return summary(id);
}));

// medições
projectsRouter.post('/:id/measurements', requirePerm('projects', 'w'), wrap((req) => {
  const id = String(req.params.id);
  assertOpen(id);
  const b = asObj(req.body);
  const n = get<{ n: number }>('SELECT COALESCE(MAX(number),0)+1 AS n FROM project_measurements WHERE project_id = ?', id)!.n;
  run('INSERT INTO project_measurements(id, project_id, number, date, description, amount_cents, due_date, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    uid(), id, n, isoDate(b, 'date') ?? today(), str(b, 'description', { max: 300 }), num(b, 'amountCents', { required: true, int: true, min: 1 }), isoDate(b, 'dueDate'), 'ABERTA', now());
  return summary(id);
}));
projectsRouter.post('/:id/measurements/:mid/bill', requirePerm('projects', 'w'), wrap((req) => {
  const id = String(req.params.id);
  tx(() => {
    const m = get<Row>('SELECT * FROM project_measurements WHERE id = ? AND project_id = ?', String(req.params.mid), id);
    if (!m) throw notFound();
    if (m.status === 'FATURADA') throw conflict('Medição já faturada.');
    const p = get<Row>('SELECT * FROM projects WHERE id = ?', id)!;
    createEntries({ kind: 'RECEBER', description: `${p.number} — Medição ${m.number}`, category: 'Obras', customerId: p.customer_id, refType: 'MEASUREMENT', refId: m.id, totalCents: m.amount_cents, firstDue: m.due_date ?? today(), userId: req.user!.id });
    run("UPDATE project_measurements SET status='FATURADA' WHERE id=?", m.id);
    audit(req.user, 'bill', 'projects', id, `Medição ${m.number}`);
  });
  return summary(id);
}));
