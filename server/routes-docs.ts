import { Router, type Request } from 'express';
import { all, bad, get, today, tx, type Row } from './db';
import { arr, asObj, isoDate, likeParam, num, oneOf, page, qstr, requirePerm, str, wrap } from './http';
import { normalizeItems } from './services/docs';
import { cancelSale, concludeSale, createSale, saleDetail, updateSale, type PaymentInput } from './services/sales';
import { cancelConditional, conditionalDetail, createConditional, settleConditional } from './services/conditionals';
import { convertQuote, createQuote, publicQuote, publicQuoteRespond, quoteDetail, transitionQuote, updateQuote } from './services/quotes';
import { cancelWorkOrder, createWorkOrder, deliverWorkOrder, transitionWorkOrder, updateWorkOrder, workOrderDetail } from './services/workorders';
import { cancelPurchase, createPurchase, purchaseDetail, receivePurchase, updatePurchase } from './services/purchases';
import { WORK_ORDER_FLOW } from '../shared/util';

function parsePayments(b: Record<string, unknown>): PaymentInput[] {
  return arr(b, 'payments').map((p) => ({
    method: str(p, 'method', { required: true, max: 20 })!,
    amountCents: num(p, 'amountCents', { required: true, int: true, min: 1, max: 10_000_000_000 }),
    installments: num(p, 'installments', { int: true, min: 1, max: 24, def: 1 }),
    firstDue: isoDate(p, 'firstDue') ?? undefined,
  }));
}

interface ListCfg { table: string; alias: string; join: string; select: string; searchCols: string[]; dateCol?: string; order?: string }
function list(req: Request, c: ListCfg, extraWhere: string[] = [], extraParams: (string | number)[] = []) {
  const { page: pg, size, offset } = page(req);
  const where = [...extraWhere];
  const params = [...extraParams];
  const q = qstr(req, 'search').trim();
  if (q) { where.push('(' + c.searchCols.map((x) => `${x} LIKE ? ESCAPE '\\'`).join(' OR ') + ')'); c.searchCols.forEach(() => params.push(likeParam(q))); }
  if (qstr(req, 'status')) { where.push(`${c.alias}.status = ?`); params.push(qstr(req, 'status')); }
  if (qstr(req, 'customerId')) { where.push(`${c.alias}.customer_id = ?`); params.push(qstr(req, 'customerId')); }
  const col = c.dateCol ?? `${c.alias}.created_at`;
  if (qstr(req, 'from')) { where.push(`${col} >= ?`); params.push(qstr(req, 'from')); }
  if (qstr(req, 'to')) { where.push(`${col} < ?`); params.push(qstr(req, 'to') + 'T99'); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${c.table} ${c.alias} ${c.join} ${w}`, ...params)!.n;
  const items = all(`SELECT ${c.select} FROM ${c.table} ${c.alias} ${c.join} ${w} ORDER BY ${c.order ?? `${c.alias}.created_at DESC`} LIMIT ? OFFSET ?`, ...params, size, offset);
  return { items, total, page: pg, pageSize: size };
}

// ---------------- vendas ----------------
export const salesRouter = Router();
salesRouter.use(requirePerm('sales', 'r'));
salesRouter.get('/', wrap((req) => list(req, {
  table: 'sales', alias: 's', join: 'LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN employees e ON e.id = s.seller_id',
  select: 's.id, s.number, s.status, s.total_cents, s.discount_cents, s.created_at, s.concluded_at, c.name AS customer_name, e.name AS seller_name',
  searchCols: ['s.number', 'c.name'],
}, qstr(req, 'sellerId') ? ['s.seller_id = ?'] : [], qstr(req, 'sellerId') ? [qstr(req, 'sellerId')] : [])));
salesRouter.get('/:id', wrap((req) => saleDetail(String(req.params.id))));

function saleInput(b: Record<string, unknown>) {
  const items = normalizeItems(b);
  return {
    customerId: str(b, 'customerId', { max: 60 }), sellerId: str(b, 'sellerId', { max: 60 }), discountCents: num(b, 'discountCents', { int: true, min: 0 }),
    notes: str(b, 'notes', { max: 1000 }), items,
  };
}
salesRouter.post('/', requirePerm('sales', 'w'), wrap((req, res) => {
  const b = asObj(req.body);
  const input = saleInput(b);
  // PDV: cria e conclui numa única transação (falha na conclusão desfaz tudo, sem rascunho órfão)
  const id = tx(() => {
    const sid = createSale(input, req.user!);
    if (Array.isArray(b.payments) && b.payments.length) concludeSale(sid, parsePayments(b), req.user!);
    return sid;
  });
  res.status(201);
  return saleDetail(id);
}));
salesRouter.put('/:id', requirePerm('sales', 'w'), wrap((req) => { updateSale(String(req.params.id), saleInput(asObj(req.body)), req.user!); return saleDetail(String(req.params.id)); }));
salesRouter.post('/:id/conclude', requirePerm('sales', 'w'), wrap((req) => { concludeSale(String(req.params.id), parsePayments(asObj(req.body)), req.user!); return saleDetail(String(req.params.id)); }));
salesRouter.post('/:id/cancel', requirePerm('sales', 'w'), wrap((req) => { cancelSale(String(req.params.id), str(asObj(req.body), 'reason', { required: true, max: 300 })!, req.user!); return saleDetail(String(req.params.id)); }));

// ---------------- orçamentos ----------------
export const quotesRouter = Router();
quotesRouter.use(requirePerm('quotes', 'r'));
quotesRouter.get('/', wrap((req) => list(req, {
  table: 'quotes', alias: 'q', join: 'LEFT JOIN customers c ON c.id = q.customer_id',
  select: 'q.id, q.number, q.kind, q.status, q.title, q.total_cents, q.valid_until, q.created_at, c.name AS customer_name',
  searchCols: ['q.number', 'c.name', 'q.title'],
})));
quotesRouter.get('/:id', wrap((req) => quoteDetail(String(req.params.id))));
function quoteInput(b: Record<string, unknown>) {
  return {
    kind: oneOf(b, 'kind', ['VENDA', 'SERVICO', 'OBRA'] as const, 'VENDA'), customerId: str(b, 'customerId', { max: 60 }), sellerId: str(b, 'sellerId', { max: 60 }),
    title: str(b, 'title', { max: 200 }), description: str(b, 'description', { max: 3000 }), validUntil: isoDate(b, 'validUntil'),
    discountCents: num(b, 'discountCents', { int: true, min: 0 }), notes: str(b, 'notes', { max: 2000 }), terms: str(b, 'terms', { max: 3000 }), items: normalizeItems(b),
  };
}
quotesRouter.post('/', requirePerm('quotes', 'w'), wrap((req, res) => { const id = createQuote(quoteInput(asObj(req.body)), req.user!); res.status(201); return quoteDetail(id); }));
quotesRouter.put('/:id', requirePerm('quotes', 'w'), wrap((req) => { updateQuote(String(req.params.id), quoteInput(asObj(req.body)), req.user!); return quoteDetail(String(req.params.id)); }));
quotesRouter.post('/:id/status', requirePerm('quotes', 'w'), wrap((req) => {
  const b = asObj(req.body);
  transitionQuote(String(req.params.id), oneOf(b, 'to', ['RASCUNHO', 'ENVIADO', 'APROVADO', 'RECUSADO', 'EXPIRADO'] as const), req.user!, str(b, 'reason', { max: 500 }) ?? undefined);
  return quoteDetail(String(req.params.id));
}));
quotesRouter.post('/:id/convert', requirePerm('quotes', 'w'), wrap((req) => convertQuote(String(req.params.id), oneOf(asObj(req.body), 'to', ['SALE', 'WORKORDER', 'PROJECT'] as const), req.user!)));

/** Rotas públicas (sem login) do link de aprovação; acesso por token imprevisível. */
export const publicRouter = Router();
const respondHits = new Map<string, { n: number; t: number }>();
publicRouter.get('/quotes/:token', wrap((req) => publicQuote(String(req.params.token))));
publicRouter.post('/quotes/:token/respond', wrap((req) => {
  const k = String(req.ip);
  const h = respondHits.get(k);
  if (h && Date.now() - h.t < 60_000 && h.n >= 10) throw bad('Muitas tentativas. Aguarde um minuto.');
  respondHits.set(k, h && Date.now() - h.t < 60_000 ? { n: h.n + 1, t: h.t } : { n: 1, t: Date.now() });
  const b = asObj(req.body);
  publicQuoteRespond(String(req.params.token), !!b.approve, str(b, 'name', { required: true, max: 120 })!, str(b, 'reason', { max: 500 }) ?? undefined);
  return { ok: true };
}));

// ---------------- condicional ----------------
export const conditionalsRouter = Router();
conditionalsRouter.use(requirePerm('conditionals', 'r'));
conditionalsRouter.get('/', wrap((req) => {
  const r = list(req, {
    table: 'conditionals', alias: 'c', join: 'JOIN customers cu ON cu.id = c.customer_id',
    select: `c.id, c.number, c.status, c.due_date, c.created_at, cu.name AS customer_name, cu.phone AS customer_phone,
      (SELECT COALESCE(SUM(qty - qty_returned - qty_kept),0) FROM doc_items WHERE doc_type='CONDITIONAL' AND doc_id=c.id) AS pending_qty,
      (SELECT COALESCE(SUM((qty - qty_returned - qty_kept) * unit_price_cents),0) FROM doc_items WHERE doc_type='CONDITIONAL' AND doc_id=c.id) AS pending_cents`,
    searchCols: ['c.number', 'cu.name'],
  }, qstr(req, 'overdue') === '1' ? ["c.status IN ('ABERTO','PARCIAL')", 'c.due_date < ?'] : [], qstr(req, 'overdue') === '1' ? [today()] : []);
  return { ...r, items: r.items.map((c: Row) => ({ ...c, overdue: ['ABERTO', 'PARCIAL'].includes(c.status) && c.due_date < today() })) };
}));
conditionalsRouter.get('/:id', wrap((req) => conditionalDetail(String(req.params.id))));
conditionalsRouter.post('/', requirePerm('conditionals', 'w'), wrap((req, res) => {
  const b = asObj(req.body);
  const id = createConditional({
    customerId: str(b, 'customerId', { required: true })!, sellerId: str(b, 'sellerId'), dueDate: isoDate(b, 'dueDate', true)!, notes: str(b, 'notes', { max: 1000 }), items: normalizeItems(b, 'items', { allowedKinds: ['PRODUTO'] }),
  }, req.user!);
  res.status(201);
  return conditionalDetail(id);
}));
conditionalsRouter.post('/:id/settle', requirePerm('conditionals', 'w'), wrap((req) => {
  const b = asObj(req.body);
  const lines = arr(b, 'lines', true).map((l) => ({ itemId: str(l, 'itemId', { required: true })!, returned: num(l, 'returned', { min: 0 }), kept: num(l, 'kept', { min: 0 }) }));
  const out = settleConditional(String(req.params.id), lines, parsePayments(b), num(b, 'discountCents', { int: true, min: 0 }), req.user!);
  return { ...out, conditional: conditionalDetail(String(req.params.id)) };
}));
conditionalsRouter.post('/:id/cancel', requirePerm('conditionals', 'w'), wrap((req) => { cancelConditional(String(req.params.id), req.user!); return conditionalDetail(String(req.params.id)); }));

// ---------------- ordens de serviço ----------------
export const workOrdersRouter = Router();
workOrdersRouter.use(requirePerm('workorders', 'r'));
workOrdersRouter.get('/', wrap((req) => list(req, {
  table: 'work_orders', alias: 'w', join: 'JOIN customers c ON c.id = w.customer_id LEFT JOIN employees e ON e.id = w.technician_id',
  select: 'w.id, w.number, w.status, w.priority, w.equipment, w.total_cents, w.promised_date, w.created_at, c.name AS customer_name, e.name AS technician_name',
  searchCols: ['w.number', 'c.name', 'w.equipment', 'w.serial', 'w.problem'],
}, qstr(req, 'technicianId') ? ['w.technician_id = ?'] : [], qstr(req, 'technicianId') ? [qstr(req, 'technicianId')] : [])));
workOrdersRouter.get('/flow', wrap(() => WORK_ORDER_FLOW));
workOrdersRouter.get('/:id', wrap((req) => workOrderDetail(String(req.params.id))));
function woInput(b: Record<string, unknown>) {
  return {
    customerId: str(b, 'customerId', { required: true })!, technicianId: str(b, 'technicianId'), priority: oneOf(b, 'priority', ['BAIXA', 'NORMAL', 'ALTA', 'URGENTE'] as const, 'NORMAL'),
    equipment: str(b, 'equipment', { max: 150 }), brand: str(b, 'brand', { max: 80 }), model: str(b, 'model', { max: 80 }), serial: str(b, 'serial', { max: 80 }),
    accessories: str(b, 'accessories', { max: 300 }), problem: str(b, 'problem', { required: true, max: 3000 })!, diagnosis: str(b, 'diagnosis', { max: 3000 }),
    solution: str(b, 'solution', { max: 3000 }), promisedDate: isoDate(b, 'promisedDate'), warrantyDays: b.warrantyDays === undefined ? undefined : num(b, 'warrantyDays', { int: true, min: 0, max: 3650 }),
    discountCents: num(b, 'discountCents', { int: true, min: 0 }), notes: str(b, 'notes', { max: 2000 }), items: normalizeItems(b, 'items', { min: 0 }),
  };
}
workOrdersRouter.post('/', requirePerm('workorders', 'w'), wrap((req, res) => { const id = createWorkOrder(woInput(asObj(req.body)), req.user!); res.status(201); return workOrderDetail(id); }));
workOrdersRouter.put('/:id', requirePerm('workorders', 'w'), wrap((req) => { updateWorkOrder(String(req.params.id), woInput(asObj(req.body)), req.user!); return workOrderDetail(String(req.params.id)); }));
workOrdersRouter.post('/:id/status', requirePerm('workorders', 'w'), wrap((req) => {
  const to = oneOf(asObj(req.body), 'to', ['ABERTA', 'EM_ANALISE', 'AGUARDANDO_APROVACAO', 'AGUARDANDO_PECA', 'EM_EXECUCAO', 'CONCLUIDA', 'CANCELADA'] as const);
  if (to === 'CANCELADA') cancelWorkOrder(String(req.params.id), req.user!); else transitionWorkOrder(String(req.params.id), to, req.user!);
  return workOrderDetail(String(req.params.id));
}));
workOrdersRouter.post('/:id/deliver', requirePerm('workorders', 'w'), wrap((req) => { deliverWorkOrder(String(req.params.id), parsePayments(asObj(req.body)), req.user!); return workOrderDetail(String(req.params.id)); }));

// ---------------- compras ----------------
export const purchasesRouter = Router();
purchasesRouter.use(requirePerm('purchases', 'r'));
purchasesRouter.get('/', wrap((req) => list(req, {
  table: 'purchases', alias: 'p', join: 'JOIN suppliers s ON s.id = p.supplier_id',
  select: 'p.id, p.number, p.status, p.invoice_number, p.total_cents, p.issue_date, p.created_at, s.name AS supplier_name', searchCols: ['p.number', 's.name', 'p.invoice_number'],
})));
purchasesRouter.get('/:id', wrap((req) => purchaseDetail(String(req.params.id))));
function purchaseInput(b: Record<string, unknown>) {
  return {
    supplierId: str(b, 'supplierId', { required: true })!, invoiceNumber: str(b, 'invoiceNumber', { max: 40 }), issueDate: isoDate(b, 'issueDate'),
    freightCents: num(b, 'freightCents', { int: true, min: 0 }), discountCents: num(b, 'discountCents', { int: true, min: 0 }), notes: str(b, 'notes', { max: 1000 }),
    items: normalizeItems(b, 'items', { purchase: true, allowedKinds: ['PRODUTO', 'MATERIAL', 'PECA', 'SERVICO', 'AVULSO'] }),
  };
}
purchasesRouter.post('/', requirePerm('purchases', 'w'), wrap((req, res) => { const id = createPurchase(purchaseInput(asObj(req.body)), req.user!); res.status(201); return purchaseDetail(id); }));
purchasesRouter.put('/:id', requirePerm('purchases', 'w'), wrap((req) => { updatePurchase(String(req.params.id), purchaseInput(asObj(req.body)), req.user!); return purchaseDetail(String(req.params.id)); }));
purchasesRouter.post('/:id/receive', requirePerm('purchases', 'w'), wrap((req) => {
  const b = asObj(req.body);
  receivePurchase(String(req.params.id), { installments: num(b, 'installments', { int: true, min: 1, max: 24, def: 1 }), firstDue: isoDate(b, 'firstDue') ?? undefined, paidNow: !!b.paidNow, method: str(b, 'method', { max: 20 }) ?? undefined }, req.user!);
  return purchaseDetail(String(req.params.id));
}));
purchasesRouter.post('/:id/cancel', requirePerm('purchases', 'w'), wrap((req) => { cancelPurchase(String(req.params.id), req.user!); return purchaseDetail(String(req.params.id)); }));
