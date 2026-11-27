import { Router } from 'express';
import { GoogleGenAI } from '@google/genai';
import { all, bad, get, today, type Row } from './db';
import { asObj, isoDate, num, qstr, requireAuth, requirePerm, str, wrap, page } from './http';
import { audit } from './audit';
import { getSettings, saveSettings } from './settings';
import { can } from '../shared/permissions';
import { segmentById } from '../shared/segments';
import { addDays } from './services/finance';

// ---------------- painel ----------------
export const dashboardRouter = Router();
dashboardRouter.get('/', requireAuth, wrap((req) => {
  const role = req.user!.role;
  const t = today();
  const month = t.slice(0, 7);
  const out: Record<string, unknown> = {};
  if (can(role, 'sales', 'r')) {
    const agg = (cond: string, ...p: string[]) => get<Row>(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents),0) AS total FROM sales WHERE status='CONCLUIDA' AND ${cond}`, ...p)!;
    out.salesToday = agg('substr(concluded_at,1,10) = ?', t);
    out.salesMonth = agg('substr(concluded_at,1,7) = ?', month);
    const since = addDays(t, -29);
    const rows = all<Row>("SELECT substr(concluded_at,1,10) AS d, SUM(total_cents) AS total FROM sales WHERE status='CONCLUIDA' AND substr(concluded_at,1,10) >= ? GROUP BY d", since);
    const map = new Map(rows.map((r) => [r.d, r.total]));
    out.salesSeries = Array.from({ length: 30 }, (_, i) => { const d = addDays(since, i); return { date: d, total: map.get(d) ?? 0 }; });
    out.topProducts = all(
      `SELECT i.description, SUM(i.qty) AS qty, SUM(i.total_cents) AS total FROM doc_items i JOIN sales s ON s.id = i.doc_id
       WHERE i.doc_type='SALE' AND s.status='CONCLUIDA' AND substr(s.concluded_at,1,10) >= ? GROUP BY i.description ORDER BY total DESC LIMIT 5`, addDays(t, -29));
  }
  if (can(role, 'finance', 'r')) {
    const open = (kind: string) => get<Row>(
      `SELECT COALESCE(SUM(amount_cents - paid_cents),0) AS open_total,
         COALESCE(SUM(CASE WHEN due_date < ? THEN amount_cents - paid_cents ELSE 0 END),0) AS overdue_total,
         COALESCE(SUM(CASE WHEN due_date = ? THEN amount_cents - paid_cents ELSE 0 END),0) AS due_today
       FROM financial_entries WHERE kind=? AND status IN ('ABERTO','PARCIAL')`, t, t, kind)!;
    out.receivable = open('RECEBER');
    out.payable = open('PAGAR');
  }
  if (can(role, 'stock', 'r')) {
    out.lowStock = get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM variants v JOIN products p ON p.id=v.product_id LEFT JOIN stock_levels l ON l.variant_id=v.id
       WHERE v.active=1 AND p.active=1 AND p.kind='PRODUTO' AND p.track_stock=1 AND v.min_stock>0 AND (COALESCE(l.on_hand,0)-COALESCE(l.reserved,0)) <= v.min_stock`)!.n;
  }
  if (can(role, 'workorders', 'r')) {
    out.workOrders = all("SELECT status, COUNT(*) AS n FROM work_orders WHERE status NOT IN ('ENTREGUE','CANCELADA') GROUP BY status");
    out.workOrdersLate = get<{ n: number }>("SELECT COUNT(*) AS n FROM work_orders WHERE status NOT IN ('ENTREGUE','CANCELADA','CONCLUIDA') AND promised_date IS NOT NULL AND promised_date < ?", t)!.n;
  }
  if (can(role, 'conditionals', 'r')) {
    out.conditionalsOpen = get<Row>("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN due_date < ? THEN 1 ELSE 0 END),0) AS overdue FROM conditionals WHERE status IN ('ABERTO','PARCIAL')", t)!;
  }
  if (can(role, 'quotes', 'r')) {
    out.quotesOpen = get<Row>("SELECT COUNT(*) AS n, COALESCE(SUM(total_cents),0) AS total FROM quotes WHERE status IN ('RASCUNHO','ENVIADO','APROVADO')")!;
  }
  if (can(role, 'projects', 'r')) {
    out.projectsActive = get<{ n: number }>("SELECT COUNT(*) AS n FROM projects WHERE status IN ('PLANEJAMENTO','EM_ANDAMENTO')")!.n;
  }
  if (can(role, 'agenda', 'r')) {
    out.agenda = all(
      `SELECT a.id, a.title, a.date, a.start_time, a.kind, e.name AS employee_name FROM appointments a LEFT JOIN employees e ON e.id = a.employee_id
       WHERE a.status='AGENDADO' AND a.date >= ? ORDER BY a.date, a.start_time LIMIT 6`, t);
  }
  return out;
}));

// ---------------- relatórios ----------------
export const reportsRouter = Router();
reportsRouter.use(requirePerm('reports', 'r'));

const range = (req: import('express').Request) => {
  const to = qstr(req, 'to') || today();
  const from = qstr(req, 'from') || to.slice(0, 8) + '01';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw bad('Período inválido.');
  return { from, to };
};

reportsRouter.get('/sales', wrap((req) => {
  const { from, to } = range(req);
  const by = qstr(req, 'by') || 'day';
  const base = "FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN employees e ON e.id=s.seller_id WHERE s.status='CONCLUIDA' AND substr(s.concluded_at,1,10) BETWEEN ? AND ?";
  const col = ({ day: 'substr(s.concluded_at,1,10)', seller: "COALESCE(e.name,'Sem vendedor')", customer: "COALESCE(c.name,'Consumidor')" } as Record<string, string>)[by];
  if (by === 'product') {
    return {
      from, to, by, rows: all(
        `SELECT i.description AS label, COUNT(DISTINCT s.id) AS count, SUM(i.qty) AS qty, SUM(i.total_cents) AS total, SUM(i.total_cents - ROUND(i.qty * i.unit_cost_cents)) AS profit
         FROM doc_items i JOIN sales s ON s.id=i.doc_id WHERE i.doc_type='SALE' AND s.status='CONCLUIDA' AND substr(s.concluded_at,1,10) BETWEEN ? AND ? GROUP BY i.description ORDER BY total DESC LIMIT 200`, from, to),
    };
  }
  if (!col) throw bad('Agrupamento inválido.');
  return { from, to, by, rows: all(`SELECT ${col} AS label, COUNT(*) AS count, SUM(s.total_cents) AS total, SUM(s.total_cents - s.cost_cents) AS profit ${base} GROUP BY label ORDER BY ${by === 'day' ? 'label' : 'total DESC'}`, from, to) };
}));

reportsRouter.get('/cashflow', wrap((req) => {
  const { from, to } = range(req);
  const rows = all(
    `SELECT substr(p.paid_at,1,10) AS day,
       SUM(CASE WHEN f.kind='RECEBER' THEN p.amount_cents ELSE 0 END) AS inflow,
       SUM(CASE WHEN f.kind='PAGAR' THEN p.amount_cents ELSE 0 END) AS outflow
     FROM entry_payments p JOIN financial_entries f ON f.id=p.entry_id WHERE p.reversed=0 AND substr(p.paid_at,1,10) BETWEEN ? AND ? GROUP BY day ORDER BY day`, from, to);
  const projected = all(
    `SELECT due_date AS day, SUM(CASE WHEN kind='RECEBER' THEN amount_cents-paid_cents ELSE 0 END) AS inflow, SUM(CASE WHEN kind='PAGAR' THEN amount_cents-paid_cents ELSE 0 END) AS outflow
     FROM financial_entries WHERE status IN ('ABERTO','PARCIAL') AND due_date BETWEEN ? AND ? GROUP BY due_date ORDER BY due_date`, today(), addDays(today(), 30));
  return { from, to, rows, projected };
}));

reportsRouter.get('/dre', wrap((req) => {
  const { from, to } = range(req);
  const sales = get<Row>("SELECT COALESCE(SUM(total_cents),0) AS revenue, COALESCE(SUM(cost_cents),0) AS cost FROM sales WHERE status='CONCLUIDA' AND substr(concluded_at,1,10) BETWEEN ? AND ?", from, to)!;
  const wo = get<Row>("SELECT COALESCE(SUM(total_cents),0) AS revenue, COALESCE(SUM(cost_cents),0) AS cost FROM work_orders WHERE status='ENTREGUE' AND substr(delivered_at,1,10) BETWEEN ? AND ?", from, to)!;
  const expenses = all(
    `SELECT COALESCE(f.category,'Sem categoria') AS category, SUM(p.amount_cents - p.interest_cents) AS total FROM entry_payments p JOIN financial_entries f ON f.id=p.entry_id
     WHERE f.kind='PAGAR' AND p.reversed=0 AND COALESCE(f.category,'') != 'Compras' AND substr(p.paid_at,1,10) BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`, from, to);
  const revenue = sales.revenue + wo.revenue;
  const cost = sales.cost + wo.cost;
  const exp = expenses.reduce((s, e) => s + e.total, 0);
  return { from, to, revenue, cost, grossProfit: revenue - cost, expenses, totalExpenses: exp, result: revenue - cost - exp, note: 'Receita por competência (vendas concluídas e OS entregues); despesas pelo regime de caixa, exceto compras de mercadoria.' };
}));

reportsRouter.get('/aging', wrap(() => {
  const t = today();
  const buckets = all<Row>(
    `SELECT CASE WHEN due_date >= ? THEN 'A vencer' WHEN julianday(?) - julianday(due_date) <= 30 THEN '1-30 dias' WHEN julianday(?) - julianday(due_date) <= 60 THEN '31-60 dias'
       WHEN julianday(?) - julianday(due_date) <= 90 THEN '61-90 dias' ELSE '> 90 dias' END AS bucket, SUM(amount_cents - paid_cents) AS total, COUNT(*) AS count
     FROM financial_entries WHERE kind='RECEBER' AND status IN ('ABERTO','PARCIAL') GROUP BY bucket`, t, t, t, t);
  const customers = all(
    `SELECT COALESCE(c.name,'Sem cliente') AS customer, SUM(f.amount_cents - f.paid_cents) AS total, MIN(f.due_date) AS oldest
     FROM financial_entries f LEFT JOIN customers c ON c.id=f.customer_id WHERE f.kind='RECEBER' AND f.status IN ('ABERTO','PARCIAL') AND f.due_date < ? GROUP BY f.customer_id ORDER BY total DESC LIMIT 30`, t);
  return { buckets, customers };
}));

reportsRouter.get('/stock', wrap(() => ({
  rows: all(
    `SELECT p.name, v.label, v.sku, COALESCE(l.on_hand,0) AS on_hand, v.cost_cents, v.price_cents, COALESCE(l.on_hand,0)*v.cost_cents AS cost_value
     FROM variants v JOIN products p ON p.id=v.product_id LEFT JOIN stock_levels l ON l.variant_id=v.id
     WHERE v.active=1 AND p.active=1 AND p.track_stock=1 AND p.kind='PRODUTO' AND COALESCE(l.on_hand,0) != 0 ORDER BY cost_value DESC LIMIT 500`),
})));

// ---------------- configurações / auditoria ----------------
export const settingsRouter = Router();
settingsRouter.get('/', requireAuth, wrap(() => getSettings()));
settingsRouter.put('/', requirePerm('settings', 'w'), wrap((req) => {
  const b = asObj(req.body);
  const s = getSettings();
  const co = asObj(b.company ?? {});
  for (const k of Object.keys(s.company) as (keyof typeof s.company)[]) if (co[k] !== undefined) s.company[k] = str(co, k, { max: 1000 }) ?? '';
  const cf = asObj(b.config ?? {});
  const n = (k: string, min: number, max: number) => (cf[k] === undefined ? undefined : num(cf, k, { min, max }));
  const set = <K extends keyof typeof s.config>(k: K, v: (typeof s.config)[K] | undefined) => { if (v !== undefined) s.config[k] = v; };
  set('allowNegativeStock', cf.allowNegativeStock === undefined ? undefined : !!cf.allowNegativeStock);
  set('requireCashSession', cf.requireCashSession === undefined ? undefined : !!cf.requireCashSession);
  set('interestPctMonthly', n('interestPctMonthly', 0, 30));
  set('lateFeePct', n('lateFeePct', 0, 30));
  set('defaultWarrantyDays', n('defaultWarrantyDays', 0, 3650));
  set('quoteValidityDays', n('quoteValidityDays', 1, 365));
  set('conditionalDays', n('conditionalDays', 1, 60));
  set('maxDiscountPctSeller', n('maxDiscountPctSeller', 0, 100));
  if (cf.commissionBase === 'FATURAMENTO' || cf.commissionBase === 'LUCRO') s.config.commissionBase = cf.commissionBase;
  if (typeof b.segment === 'string') s.segment = segmentById(b.segment).id;
  if (Array.isArray(b.modules)) s.modules = b.modules.map(String) as typeof s.modules;
  const saved = saveSettings(s);
  audit(req.user, 'update', 'settings', null);
  return saved;
}));

export const auditRouter = Router();
auditRouter.get('/', requirePerm('audit', 'r'), wrap((req) => {
  const { page: pg, size, offset } = page(req);
  const params: string[] = [];
  let w = '';
  if (qstr(req, 'entity')) { w = 'WHERE entity = ?'; params.push(qstr(req, 'entity')); }
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log ${w}`, ...params)!.n;
  return { items: all(`SELECT * FROM audit_log ${w} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, size, offset), total, page: pg, pageSize: size };
}));

// ---------------- IA (autenticada) ----------------
let ai: GoogleGenAI | null = null;
const getAI = () => (!ai && process.env.GEMINI_API_KEY ? (ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })) : ai);
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const aiHits = new Map<string, number[]>();
function aiThrottle(userId: string) {
  const t = Date.now();
  const hits = (aiHits.get(userId) ?? []).filter((x) => t - x < 60_000);
  if (hits.length >= 12) throw bad('Limite de uso da IA atingido. Aguarde um minuto.');
  aiHits.set(userId, [...hits, t]);
}

export const aiRouter = Router();
aiRouter.use(requireAuth);
aiRouter.post('/refine-text', wrap(async (req) => {
  aiThrottle(req.user!.id);
  const b = asObj(req.body);
  const text = str(b, 'text', { required: true, max: 3000 })!;
  const context = str(b, 'context', { max: 200 }) ?? 'descrição técnica';
  const client = getAI();
  if (!client) return { text: `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`, aiGenerated: false };
  const r = await client.models.generateContent({ model: MODEL, contents: `Reescreva em português do Brasil, de forma clara e profissional, sem inventar fatos nem acrescentar dados, para uso em: ${context}. Devolva apenas o texto.\n\nTexto: """${text}"""` });
  return { text: r.text?.trim() || text, aiGenerated: true };
}));
aiRouter.post('/suggest-items', wrap(async (req) => {
  aiThrottle(req.user!.id);
  const b = asObj(req.body);
  const description = str(b, 'description', { required: true, max: 2000 })!;
  const client = getAI();
  if (!client) return { items: [], notes: 'IA não configurada (GEMINI_API_KEY). Preencha os itens manualmente.', aiGenerated: false };
  const r = await client.models.generateContent({
    model: MODEL, config: { responseMimeType: 'application/json' },
    contents: `Sugira itens (serviços e materiais) para um orçamento no Brasil. Responda JSON: {"items":[{"description":string,"kind":"SERVICO"|"PRODUTO","estimatedPriceReais":number}],"notes":string}. Pedido: """${description}"""`,
  });
  try {
    const parsed = JSON.parse(r.text || '{}') as { items?: { description: string; kind: string; estimatedPriceReais: number }[]; notes?: string };
    return { items: (parsed.items ?? []).slice(0, 12).map((i) => ({ description: String(i.description).slice(0, 200), kind: i.kind === 'PRODUTO' ? 'PRODUTO' : 'SERVICO', unitPriceCents: Math.max(0, Math.round(Number(i.estimatedPriceReais) * 100) || 0) })), notes: parsed.notes ?? '', aiGenerated: true };
  } catch { return { items: [], notes: 'Não foi possível interpretar a resposta da IA.', aiGenerated: true }; }
}));
