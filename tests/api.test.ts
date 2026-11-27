import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { closeDb } from '../server/db';
import { createApp } from '../server/app';
import { resetThrottle } from '../server/auth';

let server: Server;
let base = '';

class Client {
  cookie = '';
  async call(method: string, path: string, body?: unknown) {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: { 'content-type': 'application/json', ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    const text = await res.text();
    let data: any = null;
    try { data = JSON.parse(text); } catch { /* vazio */ }
    return { status: res.status, data };
  }
}

const admin = new Client();

beforeAll(async () => {
  process.env.DATABASE_PATH = ':memory:';
  closeDb();
  const app = createApp();
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); closeDb(); });

describe('autenticação', () => {
  it('bloqueia rotas sem sessão e expõe só status/saúde', async () => {
    expect((await new Client().call('GET', '/customers')).status).toBe(401);
    expect((await new Client().call('GET', '/health')).status).toBe(200);
    expect((await new Client().call('GET', '/auth/status')).data.hasUsers).toBe(false);
  });
  it('setup cria o admin uma única vez, exige senha forte e abre sessão', async () => {
    expect((await admin.call('POST', '/auth/setup', { name: 'Dono', email: 'dono@x.com', password: '123' })).status).toBe(400);
    const r = await admin.call('POST', '/auth/setup', { name: 'Dono', email: 'dono@x.com', password: 'senha-forte-1', segment: 'LOJA_ROUPAS', companyName: 'Loja Teste' });
    expect(r.status).toBe(200);
    expect(r.data.user.role).toBe('ADMIN');
    expect(r.data.settings.segment).toBe('LOJA_ROUPAS');
    expect((await new Client().call('POST', '/auth/setup', { name: 'X', email: 'x@x.com', password: 'senha-forte-2' })).status).toBe(409);
    expect((await admin.call('GET', '/auth/me')).data.user.email).toBe('dono@x.com');
  });
  it('login rejeita senha errada e limita tentativas', async () => {
    resetThrottle();
    const c = new Client();
    expect((await c.call('POST', '/auth/login', { email: 'dono@x.com', password: 'errada-errada' })).status).toBe(401);
    for (let i = 0; i < 12; i++) await c.call('POST', '/auth/login', { email: 'dono@x.com', password: 'errada-errada' });
    expect((await c.call('POST', '/auth/login', { email: 'dono@x.com', password: 'senha-forte-1' })).status).toBe(429);
    resetThrottle();
    expect((await c.call('POST', '/auth/login', { email: 'dono@x.com', password: 'senha-forte-1' })).status).toBe(200);
  });
});

describe('permissões por perfil', () => {
  const vend = new Client();
  it('vendedor opera vendas mas não acessa financeiro, usuários nem configurações', async () => {
    const u = await admin.call('POST', '/users', { name: 'Vend', email: 'vend@x.com', password: 'vendedor-123', role: 'VENDEDOR' });
    expect(u.status).toBe(200);
    expect((await vend.call('POST', '/auth/login', { email: 'vend@x.com', password: 'vendedor-123' })).status).toBe(200);
    expect((await vend.call('GET', '/finance/entries')).status).toBe(403);
    expect((await vend.call('GET', '/users')).status).toBe(403);
    expect((await vend.call('PUT', '/settings', { segment: 'COMPLETO' })).status).toBe(403);
    expect((await vend.call('GET', '/reports/dre')).status).toBe(403);
    expect((await vend.call('GET', '/sales')).status).toBe(200);
    expect((await vend.call('POST', '/employees', { name: 'Fulano' })).status).toBe(403);
  });
  it('não remove o último administrador', async () => {
    const me = (await admin.call('GET', '/auth/me')).data.user;
    expect((await admin.call('PATCH', `/users/${me.id}`, { active: false })).status).toBe(409);
  });
});

describe('cadastros genéricos', () => {
  it('valida campos obrigatórios, tipos e ignora campos não permitidos', async () => {
    expect((await admin.call('POST', '/customers', {})).status).toBe(400);
    expect((await admin.call('POST', '/customers', { name: 'A', email: 'invalido' })).status).toBe(400);
    const r = await admin.call('POST', '/customers', { name: 'Cliente API', kind: 'PF', phone: '(62) 90000-0000', credit_limit_cents: 10000, id: 'forjado', active: 0 });
    expect(r.status).toBe(201);
    expect(r.data.id).not.toBe('forjado');
    expect(r.data.active).toBe(1);
    const list = await admin.call('GET', '/customers?search=API');
    expect(list.data.total).toBe(1);
    expect((await admin.call('GET', "/customers?search=%25' OR 1=1 --")).data.total).toBe(0);
    expect((await admin.call('DELETE', `/customers/${r.data.id}`)).status).toBe(200);
    expect((await admin.call('GET', '/customers')).data.total).toBe(0);
  });
});

describe('fluxo completo via API', () => {
  let variantId = '';
  let customerId = '';
  it('cria produto com grade, dá entrada, vende no PDV e confere estoque e financeiro', async () => {
    customerId = (await admin.call('POST', '/customers', { name: 'Maria', kind: 'PF' })).data.id;
    const p = await admin.call('POST', '/products', {
      name: 'Camisa', kind: 'PRODUTO', hasVariants: true, variantAttributes: ['Tamanho', 'Cor'],
      variants: [
        { attributes: { Tamanho: 'M', Cor: 'Azul' }, costCents: 3000, priceCents: 8000, initialStock: 5 },
        { attributes: { Tamanho: 'G', Cor: 'Azul' }, costCents: 3000, priceCents: 8500, initialStock: 2 },
      ],
    });
    expect(p.status).toBe(201);
    const det = (await admin.call('GET', `/products/${p.data.id}`)).data;
    expect(det.variants).toHaveLength(2);
    expect(det.variants.map((v: any) => v.label).sort()).toEqual(['G / Azul', 'M / Azul']);
    variantId = det.variants.find((v: any) => v.label.startsWith('M')).variant_id;
    const lookup = await admin.call('GET', '/products/lookup?q=Camisa');
    expect(lookup.data.length).toBe(2);
    const sale = await admin.call('POST', '/sales', { customerId, items: [{ variantId, qty: 2, unitPriceCents: 1 }], payments: [{ method: 'PIX', amountCents: 2 }] });
    expect(sale.status).toBe(201);
    expect(sale.data.total_cents).toBe(2);
    const bad = await admin.call('POST', '/sales', { items: [{ variantId, qty: 99 }], payments: [{ method: 'PIX', amountCents: 99 * 8000 }] });
    expect(bad.status).toBe(409);
    const stock = await admin.call('GET', '/stock?search=Camisa');
    expect(stock.data.items.find((i: any) => i.variant_id === variantId).on_hand).toBe(3);
    expect((await admin.call('GET', '/sales')).data.items.filter((s: any) => s.status === 'ABERTA')).toHaveLength(0);
  });
  it('orçamento público: link aprova só se enviado e não vencido', async () => {
    const q = await admin.call('POST', '/quotes', { kind: 'VENDA', customerId, items: [{ variantId, qty: 1 }] });
    expect(q.status).toBe(201);
    const token = q.data.public_token;
    expect((await new Client().call('GET', `/public/quotes/${token}`)).status).toBe(404); // rascunho
    await admin.call('POST', `/quotes/${q.data.id}/status`, { to: 'ENVIADO' });
    const pub = await new Client().call('GET', `/public/quotes/${token}`);
    expect(pub.status).toBe(200);
    expect(pub.data.id).toBeUndefined();
    expect(pub.data.items).toHaveLength(1);
    expect((await new Client().call('POST', `/public/quotes/${token}/respond`, { approve: true, name: 'Maria' })).status).toBe(200);
    expect((await new Client().call('POST', `/public/quotes/${token}/respond`, { approve: false, name: 'Maria' })).status).toBe(409);
    const conv = await admin.call('POST', `/quotes/${q.data.id}/convert`, { to: 'SALE' });
    expect(conv.status).toBe(200);
  });
  it('obra: etapas, custo com baixa de estoque, medição faturada gera a receber', async () => {
    const pr = await admin.call('POST', '/projects', { name: 'Casa 1', customerId, budgetCents: 100000, contractCents: 150000 });
    expect(pr.status).toBe(201);
    const id = pr.data.id;
    await admin.call('POST', `/projects/${id}/stages`, { name: 'Fundação', budgetCents: 40000 });
    const s = (await admin.call('GET', `/projects/${id}`)).data;
    await admin.call('PATCH', `/projects/${id}/stages/${s.stages[0].id}`, { progressPct: 50 });
    const c = await admin.call('POST', `/projects/${id}/costs`, { kind: 'MATERIAL', variantId, qty: 1, stageId: s.stages[0].id });
    expect(c.data.totals.spent_cents).toBe(3000);
    const m = await admin.call('POST', `/projects/${id}/measurements`, { amountCents: 50000, description: 'Medição 1' });
    const bill = await admin.call('POST', `/projects/${id}/measurements/${m.data.measurements[0].id}/bill`, {});
    expect(bill.data.measurements[0].status).toBe('FATURADA');
    expect((await admin.call('POST', `/projects/${id}/measurements/${m.data.measurements[0].id}/bill`, {})).status).toBe(409);
    expect((await admin.call('GET', '/finance/entries?kind=RECEBER&search=Medi')).data.total).toBe(1);
    const stock = await admin.call('GET', '/stock?search=Camisa');
    expect(stock.data.items.find((i: any) => i.variant_id === variantId).on_hand).toBe(2); // 5 - 2 (venda PDV) - 1 (obra); a venda gerada do orçamento segue aberta e não baixa
  });
  it('caixa, financeiro, relatórios e painel respondem', async () => {
    expect((await admin.call('POST', '/cash/open', { openingCents: 5000 })).status).toBe(200);
    expect((await admin.call('POST', '/cash/open', { openingCents: 5000 })).status).toBe(409);
    expect((await admin.call('POST', '/cash/movement', { type: 'SANGRIA', amountCents: 999999, note: 'x' })).status).toBe(409);
    expect((await admin.call('GET', '/cash/current')).data.expectedCents).toBe(5000);
    expect((await admin.call('POST', '/cash/close', { countedCents: 5000 })).data.differenceCents).toBe(0);
    for (const p of ['/finance/summary', '/reports/sales?by=product', '/reports/sales?by=seller', '/reports/sales?by=day', '/reports/cashflow', '/reports/dre', '/reports/aging', '/reports/stock', '/dashboard', '/audit', '/commissions', '/conditionals', '/workorders', '/purchases', '/stock/movements', '/appointments', '/attendance']) {
      const r = await admin.call('GET', p);
      expect(r.status, p).toBe(200);
    }
    expect((await admin.call('GET', '/reports/sales?by=hack')).status).toBe(400);
  });
  it('filtro Em aberto do financeiro é aplicado no servidor (inclui parciais, exclui pagos)', async () => {
    const mk = (d: string) => admin.call('POST', '/finance/entries', { kind: 'PAGAR', description: d, amountCents: 10000, firstDue: '2030-01-01' });
    const [a1, a2] = [await mk('Conta aberta'), await mk('Conta paga')];
    await admin.call('POST', `/finance/entries/${a2.data.ids[0]}/pay`, { amountCents: 10000, method: 'PIX' });
    await admin.call('POST', `/finance/entries/${a1.data.ids[0]}/pay`, { amountCents: 2000, method: 'PIX' });
    const open = await admin.call('GET', '/finance/entries?kind=PAGAR&status=ABERTO&search=Conta');
    expect(open.data.items.map((i: any) => i.description)).toEqual(['Conta aberta']);
    expect(open.data.total).toBe(1);
    expect((await admin.call('GET', '/finance/entries?kind=PAGAR&status=PAGO&search=Conta')).data.total).toBe(1);
  });
  it('demo só carrega em base vazia', async () => {
    expect((await admin.call('POST', '/admin/seed-demo', {})).status).toBe(409);
  });
});
