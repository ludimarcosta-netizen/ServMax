import { beforeAll, describe, expect, it } from 'vitest';
import { all, get, openDb, run, today, uid, now, type Row } from '../server/db';
import type { AuthUser } from '../server/http';
import { normalizeItems } from '../server/services/docs';
import { adjustStock, applyMovement, levelOf } from '../server/services/stock';
import { cancelSale, concludeSale, createSale } from '../server/services/sales';
import { createConditional, settleConditional, cancelConditional } from '../server/services/conditionals';
import { createPurchase, receivePurchase, cancelPurchase } from '../server/services/purchases';
import { createWorkOrder, deliverWorkOrder, transitionWorkOrder } from '../server/services/workorders';
import { convertQuote, createQuote, transitionQuote } from '../server/services/quotes';
import { cashSummary, closeCash, createEntries, currentCashSession, lateCharges, openCash, registerPayment, splitInstallments, addMonths } from '../server/services/finance';

const user: AuthUser = { id: 'u1', name: 'Teste', email: 't@t.com', role: 'ADMIN', employeeId: null };
const t = () => now();
let customer = '';
let seller = '';

function product(name: string, price: number, cost: number, stock = 0, kind = 'PRODUTO'): string {
  const pid = uid();
  run(`INSERT INTO products(id,name,kind,unit,track_stock,has_variants,variant_attributes,active,created_at,updated_at) VALUES (?,?,?,'un',?,0,'[]',1,?,?)`, pid, name, kind, kind === 'SERVICO' ? 0 : 1, t(), t());
  const vid = uid();
  run(`INSERT INTO variants(id,product_id,sku,label,attributes,cost_cents,price_cents,min_stock,active,created_at,updated_at) VALUES (?,?,?,'','{}',?,?,0,1,?,?)`, vid, pid, `S-${vid.slice(0, 8)}`, cost, price, t(), t());
  if (stock) applyMovement({ variantId: vid, type: 'SALDO_INICIAL', qty: stock });
  return vid;
}
const lines = (...l: { variantId: string; qty: number; unitPriceCents?: number }[]) => normalizeItems({ items: l });

beforeAll(() => {
  openDb(':memory:');
  customer = uid();
  run(`INSERT INTO customers(id,kind,name,credit_limit_cents,active,created_at,updated_at) VALUES (?,'PF','Cliente Teste',50000,1,?,?)`, customer, t(), t());
  seller = uid();
  run(`INSERT INTO employees(id,name,commission_pct,is_seller,active,created_at,updated_at) VALUES (?,'Vendedora',10,1,1,?,?)`, seller, t(), t());
});

describe('estoque', () => {
  it('não permite saldo negativo por padrão', () => {
    const v = product('Item A', 1000, 500, 2);
    expect(() => applyMovement({ variantId: v, type: 'SAIDA_VENDA', qty: -3 })).toThrow(/insuficiente/);
    expect(levelOf(v).on_hand).toBe(2);
  });
  it('reserva reduz o disponível e impede venda do reservado', () => {
    const v = product('Item B', 1000, 500, 5);
    applyMovement({ variantId: v, type: 'RESERVA', reserved: 4 });
    expect(levelOf(v).available).toBe(1);
    expect(() => applyMovement({ variantId: v, type: 'SAIDA_VENDA', qty: -2 })).toThrow(/disponível/);
    expect(() => applyMovement({ variantId: v, type: 'RESERVA', reserved: 2 })).toThrow(/disponível/);
  });
  it('serviço não movimenta estoque', () => {
    const v = product('Serviço X', 5000, 0, 0, 'SERVICO');
    applyMovement({ variantId: v, type: 'SAIDA_VENDA', qty: -10 });
    expect(get('SELECT 1 AS x FROM stock_movements WHERE variant_id = ?', v)).toBeUndefined();
  });
  it('contagem de inventário ajusta ao valor contado e exige motivo', () => {
    const v = product('Item C', 100, 50, 10);
    adjustStock(v, 'CONTAGEM', 7, 'Inventário', 'u1');
    expect(levelOf(v).on_hand).toBe(7);
    expect(() => adjustStock(v, 'DELTA', -1, ' ', 'u1')).toThrow(/motivo/);
  });
});

describe('itens e totais', () => {
  it('recalcula custo/preço/descrição pelo cadastro, ignorando valores do cliente', () => {
    const v = product('Item D', 2500, 1200, 5);
    const [it] = normalizeItems({ items: [{ variantId: v, qty: 2, description: 'x', unitCostCents: 1 }] });
    expect(it.unit_cost_cents).toBe(1200);
    expect(it.unit_price_cents).toBe(2500);
    expect(it.total_cents).toBe(5000);
  });
  it('rejeita desconto maior que o subtotal e itens vazios', () => {
    const v = product('Item E', 1000, 500, 5);
    expect(() => createSale({ discountCents: 99999, items: lines({ variantId: v, qty: 1 }) }, user)).toThrow(/Desconto/);
    expect(() => normalizeItems({ items: [] })).toThrow();
  });
});

describe('venda', () => {
  it('conclui: baixa estoque, gera recebimento no caixa e comissão; cancela e estorna tudo', () => {
    const v = product('Item F', 10000, 4000, 5);
    openCash('u1', 0);
    const id = createSale({ customerId: customer, sellerId: seller, discountCents: 1000, items: lines({ variantId: v, qty: 2 }) }, user);
    expect(get<Row>('SELECT total_cents FROM sales WHERE id=?', id)!.total_cents).toBe(19000);
    expect(() => concludeSale(id, [{ method: 'PIX', amountCents: 18000 }], user)).toThrow(/não fecham/);
    concludeSale(id, [{ method: 'DINHEIRO', amountCents: 10000 }, { method: 'PIX', amountCents: 9000 }], user);
    expect(levelOf(v).on_hand).toBe(3);
    const com = get<Row>('SELECT * FROM commissions WHERE ref_id=?', id)!;
    expect(com.amount_cents).toBe(1900);
    expect(all("SELECT * FROM financial_entries WHERE ref_id=? AND status='PAGO'", id)).toHaveLength(2);
    const sum = cashSummary(currentCashSession()!.id);
    expect(sum.expectedCents).toBe(10000);
    expect(() => concludeSale(id, [{ method: 'PIX', amountCents: 19000 }], user)).toThrow(/já finalizada/);
    cancelSale(id, 'Desistência', user);
    expect(levelOf(v).on_hand).toBe(5);
    expect(get<Row>('SELECT status FROM commissions WHERE ref_id=?', id)!.status).toBe('CANCELADA');
    expect(all("SELECT * FROM financial_entries WHERE ref_id=? AND status!='CANCELADO'", id)).toHaveLength(0);
    expect(cashSummary(currentCashSession()!.id).expectedCents).toBe(0);
    expect(() => cancelSale(id, 'de novo', user)).toThrow(/já cancelada/);
    const r = closeCash('u1', 0);
    expect(r.differenceCents).toBe(0);
  });
  it('crediário exige limite e cliente', () => {
    const v = product('Item G', 30000, 100, 5);
    const sem = createSale({ discountCents: 0, items: lines({ variantId: v, qty: 1 }) }, user);
    expect(() => concludeSale(sem, [{ method: 'CREDIARIO', amountCents: 30000 }], user)).toThrow(/cliente/i);
    const a = createSale({ customerId: customer, discountCents: 0, items: lines({ variantId: v, qty: 1 }) }, user);
    concludeSale(a, [{ method: 'CREDIARIO', amountCents: 30000, installments: 3 }], user);
    expect(all('SELECT * FROM financial_entries WHERE ref_id=?', a)).toHaveLength(3);
    const b = createSale({ customerId: customer, discountCents: 0, items: lines({ variantId: v, qty: 1 }) }, user);
    expect(() => concludeSale(b, [{ method: 'CREDIARIO', amountCents: 30000 }], user)).toThrow(/Limite/);
    expect(levelOf(v).on_hand).toBe(4); // a venda recusada não baixou estoque (rollback)
  });
  it('vendedor não excede o desconto máximo do perfil', () => {
    const v = product('Item H', 10000, 100, 5);
    const vend: AuthUser = { ...user, role: 'VENDEDOR' };
    expect(() => createSale({ discountCents: 5000, items: lines({ variantId: v, qty: 1 }) }, vend)).toThrow(/limite/);
  });
});

describe('condicional', () => {
  it('reserva, devolve parcialmente, converte o ficado em venda e fecha', () => {
    const a = product('Cond A', 10000, 4000, 3);
    const b = product('Cond B', 20000, 8000, 3);
    const id = createConditional({ customerId: customer, dueDate: today(), items: lines({ variantId: a, qty: 2 }, { variantId: b, qty: 1 }) }, user);
    expect(levelOf(a)).toMatchObject({ on_hand: 3, reserved: 2, available: 1 });
    const items = all<Row>('SELECT * FROM doc_items WHERE doc_id=? ORDER BY position', id);
    const r1 = settleConditional(id, [{ itemId: items[0].id, returned: 1, kept: 1 }], [{ method: 'PIX', amountCents: 10000 }], 0, user);
    expect(r1.status).toBe('PARCIAL');
    expect(levelOf(a)).toMatchObject({ on_hand: 2, reserved: 0 });
    expect(levelOf(b)).toMatchObject({ on_hand: 3, reserved: 1 });
    expect(() => settleConditional(id, [{ itemId: items[0].id, returned: 1, kept: 0 }], [], 0, user)).toThrow(/pendente/);
    const r2 = settleConditional(id, [{ itemId: items[1].id, returned: 1, kept: 0 }], [], 0, user);
    expect(r2.status).toBe('CONCLUIDO');
    expect(levelOf(b)).toMatchObject({ on_hand: 3, reserved: 0 });
    // cancelar a venda do ficado devolve o físico sem recriar reserva
    cancelSale(r1.saleId!, 'Troca', user);
    expect(levelOf(a)).toMatchObject({ on_hand: 3, reserved: 0 });
  });
  it('cancelar sem acerto libera toda a reserva; condicional só aceita produto de estoque', () => {
    const a = product('Cond C', 10000, 4000, 2);
    const id = createConditional({ customerId: customer, dueDate: today(), items: lines({ variantId: a, qty: 2 }) }, user);
    cancelConditional(id, user);
    expect(levelOf(a).reserved).toBe(0);
    const s = product('Serv Cond', 100, 0, 0, 'SERVICO');
    expect(() => createConditional({ customerId: customer, dueDate: today(), items: lines({ variantId: s, qty: 1 }) }, user)).toThrow(/estoque/);
  });
  it('acerto com pagamento sem item ficado é rejeitado', () => {
    const a = product('Cond D', 10000, 4000, 2);
    const id = createConditional({ customerId: customer, dueDate: today(), items: lines({ variantId: a, qty: 1 }) }, user);
    const it = get<Row>('SELECT id FROM doc_items WHERE doc_id=?', id)!;
    expect(() => settleConditional(id, [{ itemId: it.id, returned: 1, kept: 0 }], [{ method: 'PIX', amountCents: 1 }], 0, user)).toThrow(/ficado/);
  });
});

describe('compras', () => {
  it('recebe com custo médio ponderado, gera contas a pagar e cancela com segurança', () => {
    const v = product('Compra A', 5000, 1000, 10);
    const sup = uid();
    run(`INSERT INTO suppliers(id,name,active,created_at,updated_at) VALUES (?,'Forn',1,?,?)`, sup, t(), t());
    const id = createPurchase({ supplierId: sup, freightCents: 0, discountCents: 0, items: normalizeItems({ items: [{ variantId: v, qty: 10, unitPriceCents: 2000 }] }, 'items', { purchase: true }) }, user);
    receivePurchase(id, { installments: 2, firstDue: today() }, user);
    expect(levelOf(v).on_hand).toBe(20);
    expect(get<Row>('SELECT cost_cents FROM variants WHERE id=?', v)!.cost_cents).toBe(1500);
    expect(all("SELECT * FROM financial_entries WHERE ref_id=? AND kind='PAGAR'", id)).toHaveLength(2);
    applyMovement({ variantId: v, type: 'SAIDA_VENDA', qty: -15 });
    expect(() => cancelPurchase(id, user)).toThrow(/consumido/);
    applyMovement({ variantId: v, type: 'ENTRADA_COMPRA', qty: 15 });
    cancelPurchase(id, user);
    expect(levelOf(v).on_hand).toBe(10);
  });
});

describe('ordem de serviço', () => {
  it('segue o fluxo, baixa peças ao concluir, reverte ao reabrir e entrega com garantia e comissão', () => {
    const peca = product('Peça OS', 8000, 3000, 3);
    const mo = product('Mão de obra OS', 12000, 0, 0, 'SERVICO');
    const id = createWorkOrder({
      customerId: customer, technicianId: seller, priority: 'NORMAL', problem: 'Não liga', warrantyDays: 30, discountCents: 0,
      items: normalizeItems({ items: [{ variantId: peca, qty: 1, kind: 'PECA' }, { variantId: mo, qty: 1 }] }),
    }, user);
    expect(() => transitionWorkOrder(id, 'CONCLUIDA', user)).toThrow(/inválida/);
    transitionWorkOrder(id, 'EM_EXECUCAO', user);
    transitionWorkOrder(id, 'CONCLUIDA', user);
    expect(levelOf(peca).on_hand).toBe(2);
    transitionWorkOrder(id, 'EM_EXECUCAO', user);
    expect(levelOf(peca).on_hand).toBe(3);
    transitionWorkOrder(id, 'CONCLUIDA', user);
    expect(() => deliverWorkOrder(id, [{ method: 'PIX', amountCents: 1 }], user)).toThrow(/não fecham/);
    deliverWorkOrder(id, [{ method: 'PIX', amountCents: 20000 }], user);
    const w = get<Row>('SELECT * FROM work_orders WHERE id=?', id)!;
    expect(w.status).toBe('ENTREGUE');
    expect(w.warranty_until).toBeTruthy();
    expect(get<Row>('SELECT amount_cents FROM commissions WHERE ref_id=?', id)!.amount_cents).toBe(2000);
    expect(() => transitionWorkOrder(id, 'EM_EXECUCAO', user)).toThrow(/inválida/);
  });
});

describe('orçamento', () => {
  it('só converte aprovado e vincula o documento gerado', () => {
    const v = product('Orc A', 5000, 1000, 5);
    const q = createQuote({ kind: 'VENDA', customerId: customer, discountCents: 0, items: lines({ variantId: v, qty: 2 }) }, user);
    expect(() => convertQuote(q, 'SALE', user)).toThrow(/aprovados/);
    transitionQuote(q, 'ENVIADO', user);
    transitionQuote(q, 'APROVADO', user);
    const r = convertQuote(q, 'SALE', user);
    expect(get<Row>('SELECT total_cents FROM sales WHERE id=?', r.id)!.total_cents).toBe(10000);
    expect(get<Row>('SELECT status FROM quotes WHERE id=?', q)!.status).toBe('CONVERTIDO');
    expect(() => transitionQuote(q, 'RECUSADO', user)).toThrow(/inválida/);
  });
});

describe('datas no fuso da empresa', () => {
  it('now() carrega o deslocamento e today() é a data local, não a UTC', () => {
    expect(now()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/);
    expect(today()).toBe(now().slice(0, 10));
    const local = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    expect(today()).toBe(local);
  });
});

describe('financeiro', () => {
  it('divide parcelas sem perder centavos e respeita fim de mês', () => {
    expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });
  it('baixa parcial, quitação, juros e bloqueio de excesso', () => {
    const [id] = createEntries({ kind: 'RECEBER', description: 'Teste', totalCents: 10000, firstDue: '2020-01-10' });
    const late = lateCharges(get<Row>('SELECT * FROM financial_entries WHERE id=?', id) as never);
    expect(late.days).toBeGreaterThan(30);
    expect(late.fee).toBe(200);
    expect(late.interest).toBeGreaterThan(0);
    registerPayment(id, { amountCents: 4000, method: 'PIX' });
    expect(get<Row>('SELECT status, paid_cents FROM financial_entries WHERE id=?', id)).toMatchObject({ status: 'PARCIAL', paid_cents: 4000 });
    expect(() => registerPayment(id, { amountCents: 7000, method: 'PIX' })).toThrow(/excede/);
    registerPayment(id, { amountCents: 6500, interestCents: 500, method: 'PIX' });
    expect(get<Row>('SELECT status FROM financial_entries WHERE id=?', id)!.status).toBe('PAGO');
    expect(() => registerPayment(id, { amountCents: 1, method: 'PIX' })).toThrow(/quitado/);
  });
});
