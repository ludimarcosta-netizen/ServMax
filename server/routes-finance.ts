import { Router } from 'express';
import { all, bad, get, notFound, now, run, today, tx, type Row } from './db';
import { arr, asObj, isoDate, likeParam, num, oneOf, page, qstr, requirePerm, str, wrap } from './http';
import { audit } from './audit';
import { addDays, cancelEntry, cashMovement, cashSummary, closeCash, createEntries, currentCashSession, lateCharges, openCash, registerPayment } from './services/finance';
import { PAYMENT_METHODS } from '../shared/util';

const METHODS = PAYMENT_METHODS.map((m) => m.value) as unknown as readonly string[];

export const financeRouter = Router();
financeRouter.use(requirePerm('finance', 'r'));

financeRouter.get('/entries', wrap((req) => {
  const { page: pg, size, offset } = page(req);
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (qstr(req, 'kind')) { where.push('f.kind = ?'); params.push(qstr(req, 'kind')); }
  const st = qstr(req, 'status');
  if (st === 'VENCIDO') { where.push("f.status IN ('ABERTO','PARCIAL') AND f.due_date < ?"); params.push(today()); }
  else if (st === 'ABERTO') where.push("f.status IN ('ABERTO','PARCIAL')");
  else if (st) { where.push('f.status = ?'); params.push(st); }
  if (qstr(req, 'from')) { where.push('f.due_date >= ?'); params.push(qstr(req, 'from')); }
  if (qstr(req, 'to')) { where.push('f.due_date <= ?'); params.push(qstr(req, 'to')); }
  if (qstr(req, 'customerId')) { where.push('f.customer_id = ?'); params.push(qstr(req, 'customerId')); }
  if (qstr(req, 'supplierId')) { where.push('f.supplier_id = ?'); params.push(qstr(req, 'supplierId')); }
  const q = qstr(req, 'search').trim();
  if (q) { where.push("(f.description LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')"); params.push(likeParam(q), likeParam(q), likeParam(q)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const from = 'FROM financial_entries f LEFT JOIN customers c ON c.id = f.customer_id LEFT JOIN suppliers s ON s.id = f.supplier_id LEFT JOIN employees e ON e.id = f.employee_id';
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n ${from} ${w}`, ...params)!.n;
  const sums = get<Row>(`SELECT COALESCE(SUM(f.amount_cents),0) AS amount, COALESCE(SUM(f.paid_cents),0) AS paid ${from} ${w}`, ...params)!;
  const rows = all(`SELECT f.*, c.name AS customer_name, s.name AS supplier_name, e.name AS employee_name ${from} ${w} ORDER BY f.due_date, f.created_at LIMIT ? OFFSET ?`, ...params, size, offset);
  const items = rows.map((r) => ({ ...r, late: ['ABERTO', 'PARCIAL'].includes(r.status) ? lateCharges(r as never) : null }));
  return { items, total, page: pg, pageSize: size, sums };
}));

financeRouter.get('/summary', wrap(() => {
  const t = today();
  const month = t.slice(0, 7);
  const open = (kind: string) => get<Row>(
    `SELECT COALESCE(SUM(amount_cents - paid_cents),0) AS open_total,
            COALESCE(SUM(CASE WHEN due_date < ? THEN amount_cents - paid_cents ELSE 0 END),0) AS overdue_total,
            COALESCE(SUM(CASE WHEN due_date = ? THEN amount_cents - paid_cents ELSE 0 END),0) AS due_today,
            COALESCE(SUM(CASE WHEN due_date > ? AND due_date <= ? THEN amount_cents - paid_cents ELSE 0 END),0) AS due_week
     FROM financial_entries WHERE kind = ? AND status IN ('ABERTO','PARCIAL')`, t, t, t, addDays(t, 7), kind)!;
  const moved = (kind: string) => get<{ s: number }>(
    `SELECT COALESCE(SUM(p.amount_cents),0) AS s FROM entry_payments p JOIN financial_entries f ON f.id = p.entry_id
     WHERE f.kind = ? AND p.reversed = 0 AND substr(p.paid_at,1,7) = ?`, kind, month)!.s;
  return { receivable: open('RECEBER'), payable: open('PAGAR'), receivedMonth: moved('RECEBER'), paidMonth: moved('PAGAR') };
}));

financeRouter.get('/entries/:id', wrap((req) => {
  const e = get<Row>('SELECT f.*, c.name AS customer_name, s.name AS supplier_name FROM financial_entries f LEFT JOIN customers c ON c.id=f.customer_id LEFT JOIN suppliers s ON s.id=f.supplier_id WHERE f.id = ?', String(req.params.id));
  if (!e) throw notFound();
  return { ...e, payments: all('SELECT * FROM entry_payments WHERE entry_id = ? ORDER BY paid_at', e.id), late: lateCharges(e as never) };
}));

financeRouter.post('/entries', requirePerm('finance', 'w'), wrap((req, res) => {
  const b = asObj(req.body);
  const kind = oneOf(b, 'kind', ['RECEBER', 'PAGAR'] as const);
  const ids = createEntries({
    kind, description: str(b, 'description', { required: true, max: 200 })!, category: str(b, 'category', { max: 80 }),
    customerId: kind === 'RECEBER' ? str(b, 'customerId') : null, supplierId: kind === 'PAGAR' ? str(b, 'supplierId') : null, employeeId: str(b, 'employeeId'),
    totalCents: num(b, 'amountCents', { required: true, int: true, min: 1, max: 10_000_000_000 }), installments: num(b, 'installments', { int: true, min: 1, max: 60, def: 1 }),
    firstDue: isoDate(b, 'firstDue', true)!, notes: str(b, 'notes', { max: 500 }), userId: req.user!.id,
  });
  audit(req.user, 'create', 'finance', ids[0], String(b.description));
  res.status(201);
  return { ids };
}));

financeRouter.post('/entries/:id/pay', requirePerm('finance', 'w'), wrap((req) => {
  const b = asObj(req.body);
  registerPayment(String(req.params.id), {
    amountCents: num(b, 'amountCents', { required: true, int: true, min: 1, max: 10_000_000_000 }), method: oneOf(b, 'method', METHODS), paidAt: isoDate(b, 'paidAt') ?? undefined,
    interestCents: num(b, 'interestCents', { int: true, min: 0 }), discountCents: num(b, 'discountCents', { int: true, min: 0 }), userId: req.user!.id, note: str(b, 'note', { max: 200 }) ?? undefined,
  });
  audit(req.user, 'pay', 'finance', String(req.params.id), String(b.amountCents));
  return { ok: true };
}));

financeRouter.post('/entries/:id/cancel', requirePerm('finance', 'w'), wrap((req) => { cancelEntry(String(req.params.id)); audit(req.user, 'cancel', 'finance', String(req.params.id)); return { ok: true }; }));

// ---------------- caixa ----------------
export const cashRouter = Router();
cashRouter.use(requirePerm('cash', 'r'));
cashRouter.get('/current', wrap(() => { const s = currentCashSession(); return s ? cashSummary(s.id) : { session: null }; }));
cashRouter.get('/sessions', wrap(() => all('SELECT s.*, u.name AS opened_by_name FROM cash_sessions s LEFT JOIN users u ON u.id = s.opened_by ORDER BY s.opened_at DESC LIMIT 60')));
cashRouter.get('/sessions/:id', wrap((req) => cashSummary(String(req.params.id))));
cashRouter.post('/open', requirePerm('cash', 'w'), wrap((req) => { const id = openCash(req.user!.id, num(asObj(req.body), 'openingCents', { int: true, min: 0 })); audit(req.user, 'open', 'cash', id); return cashSummary(id); }));
cashRouter.post('/movement', requirePerm('cash', 'w'), wrap((req) => {
  const b = asObj(req.body);
  cashMovement(req.user!.id, oneOf(b, 'type', ['SANGRIA', 'SUPRIMENTO'] as const), num(b, 'amountCents', { required: true, int: true, min: 1 }), str(b, 'note', { required: true, max: 200 })!);
  return cashSummary(currentCashSession()!.id);
}));
cashRouter.post('/close', requirePerm('cash', 'w'), wrap((req) => {
  const b = asObj(req.body);
  const r = closeCash(req.user!.id, num(b, 'countedCents', { required: true, int: true, min: 0 }), str(b, 'note', { max: 300 }) ?? undefined);
  audit(req.user, 'close', 'cash', null, `dif ${r.differenceCents}`);
  return r;
}));

// ---------------- comissões ----------------
export const commissionsRouter = Router();
commissionsRouter.use(requirePerm('employees', 'r'));
commissionsRouter.get('/', wrap((req) => {
  const where: string[] = [];
  const params: string[] = [];
  if (qstr(req, 'employeeId')) { where.push('c.employee_id = ?'); params.push(qstr(req, 'employeeId')); }
  if (qstr(req, 'status')) { where.push('c.status = ?'); params.push(qstr(req, 'status')); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const items = all(
    `SELECT c.*, e.name AS employee_name,
      CASE c.ref_type WHEN 'SALE' THEN (SELECT number FROM sales WHERE id = c.ref_id) ELSE (SELECT number FROM work_orders WHERE id = c.ref_id) END AS ref_number
     FROM commissions c JOIN employees e ON e.id = c.employee_id ${w} ORDER BY c.created_at DESC LIMIT 300`, ...params);
  const totals = all(`SELECT status, COALESCE(SUM(amount_cents),0) AS total FROM commissions c ${w} GROUP BY status`, ...params);
  return { items, totals };
}));
commissionsRouter.post('/pay', requirePerm('employees', 'w'), wrap((req) => {
  const ids = arr(asObj(req.body), 'ids', true).map((o) => String(o.id ?? '')).filter(Boolean);
  const rows = ids.map((id) => get<Row>("SELECT * FROM commissions WHERE id = ? AND status = 'PENDENTE'", id)).filter((r): r is Row => !!r);
  if (!rows.length) throw bad('Nenhuma comissão pendente selecionada.');
  tx(() => {
    const byEmp = new Map<string, Row[]>();
    rows.forEach((r) => byEmp.set(r.employee_id, [...(byEmp.get(r.employee_id) ?? []), r]));
    for (const [emp, list] of byEmp) {
      const total = list.reduce((s, r) => s + r.amount_cents, 0);
      if (total <= 0) continue;
      const [entryId] = createEntries({ kind: 'PAGAR', description: 'Comissões', category: 'Comissões', employeeId: emp, totalCents: total, firstDue: today(), userId: req.user!.id });
      for (const r of list) run("UPDATE commissions SET status='PAGA', paid_at=?, entry_id=? WHERE id=?", now(), entryId, r.id);
    }
    audit(req.user, 'pay', 'commissions', null, `${rows.length} comissões`);
  });
  return { ok: true, count: rows.length };
}));
