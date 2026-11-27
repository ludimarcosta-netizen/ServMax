import { all, bad, conflict, get, notFound, now, nextNumber, run, today, tx, uid, type Row } from '../db';
import { audit } from '../audit';
import { getSettings } from '../settings';
import type { AuthUser } from '../http';
import { computeTotals, loadItems, replaceItems, stockable, type ItemRow } from './docs';
import { addDays, createEntries, customerExposure, voidEntriesByRef } from './finance';
import { applyMovement, reverseByRef } from './stock';
import { INSTANT_METHODS, PAYMENT_METHODS } from '../../shared/util';

export interface SaleInput {
  customerId?: string | null;
  sellerId?: string | null;
  discountCents: number;
  notes?: string | null;
  items: ItemRow[];
  originType?: string | null;
  originId?: string | null;
}

export interface PaymentInput {
  method: string;
  amountCents: number;
  installments?: number;
  firstDue?: string;
}

function checkDiscount(user: AuthUser | undefined, items: ItemRow[], docDiscount: number): void {
  if (!user || ['ADMIN', 'GERENTE'].includes(user.role)) return;
  const itemDisc = items.reduce((s, i) => s + i.discount_cents, 0);
  const gross = items.reduce((s, i) => s + i.total_cents + i.discount_cents, 0);
  const pct = gross > 0 ? ((itemDisc + docDiscount) / gross) * 100 : 0;
  const max = getSettings().config.maxDiscountPctSeller;
  if (pct > max + 0.0001) throw bad(`Desconto de ${pct.toFixed(1)}% excede o limite de ${max}% do seu perfil.`);
}

function assertParties(customerId?: string | null, sellerId?: string | null) {
  if (customerId && !get('SELECT 1 AS x FROM customers WHERE id = ? AND active = 1', customerId)) throw bad('Cliente inexistente ou inativo.');
  if (sellerId && !get('SELECT 1 AS x FROM employees WHERE id = ? AND active = 1', sellerId)) throw bad('Vendedor inexistente ou inativo.');
}

export function createSale(i: SaleInput, user: AuthUser): string {
  return tx(() => {
    assertParties(i.customerId, i.sellerId);
    checkDiscount(user, i.items, i.discountCents);
    const t = computeTotals(i.items, i.discountCents);
    const id = uid();
    const ts = now();
    run(
      `INSERT INTO sales(id, number, customer_id, seller_id, status, subtotal_cents, discount_cents, total_cents, cost_cents,
        origin_type, origin_id, notes, created_by, created_at, updated_at) VALUES (?,?,?,?, 'ABERTA', ?,?,?,?,?,?,?,?,?,?)`,
      id, nextNumber('VND'), i.customerId ?? null, i.sellerId ?? user.employeeId ?? null, t.subtotal, t.discount, t.total, t.cost,
      i.originType ?? null, i.originId ?? null, i.notes ?? null, user.id, ts, ts,
    );
    replaceItems('SALE', id, i.items);
    audit(user, 'create', 'sales', id);
    return id;
  });
}

export function updateSale(id: string, i: SaleInput, user: AuthUser): void {
  tx(() => {
    const s = get<Row>('SELECT * FROM sales WHERE id = ?', id);
    if (!s) throw notFound();
    if (s.status !== 'ABERTA') throw conflict('Só vendas abertas podem ser editadas.');
    assertParties(i.customerId, i.sellerId);
    checkDiscount(user, i.items, i.discountCents);
    const t = computeTotals(i.items, i.discountCents);
    run('UPDATE sales SET customer_id=?, seller_id=?, subtotal_cents=?, discount_cents=?, total_cents=?, cost_cents=?, notes=?, updated_at=? WHERE id=?',
      i.customerId ?? null, i.sellerId ?? null, t.subtotal, t.discount, t.total, t.cost, i.notes ?? null, now(), id);
    replaceItems('SALE', id, i.items);
    audit(user, 'update', 'sales', id);
  });
}

export function concludeSale(id: string, payments: PaymentInput[], user: AuthUser, opts: { consumeReservation?: boolean } = {}): void {
  tx(() => {
    const s = get<Row>('SELECT * FROM sales WHERE id = ?', id);
    if (!s) throw notFound();
    if (s.status !== 'ABERTA') throw conflict('Venda já finalizada ou cancelada.');
    const items = loadItems('SALE', id);
    if (!items.length) throw bad('Venda sem itens.');
    if (s.total_cents > 0 && !payments.length) throw bad('Informe a forma de pagamento.');
    const paidSum = payments.reduce((a, p) => a + p.amountCents, 0);
    if (paidSum !== s.total_cents) throw bad(`Pagamentos (${paidSum / 100}) não fecham com o total (${s.total_cents / 100}).`);
    for (const p of payments) {
      if (!PAYMENT_METHODS.some((m) => m.value === p.method)) throw bad('Forma de pagamento inválida.');
      if (!Number.isInteger(p.amountCents) || p.amountCents <= 0) throw bad('Valor de pagamento inválido.');
      if (p.installments !== undefined && (!Number.isInteger(p.installments) || p.installments < 1 || p.installments > 24)) throw bad('Parcelas inválidas.');
    }
    const crediario = payments.filter((p) => p.method === 'CREDIARIO').reduce((a, p) => a + p.amountCents, 0);
    if (crediario > 0) {
      if (!s.customer_id) throw bad('Crediário exige cliente identificado.');
      const c = get<Row>('SELECT credit_limit_cents FROM customers WHERE id = ?', s.customer_id)!;
      if (c.credit_limit_cents <= 0) throw conflict('Cliente sem limite de crediário cadastrado.');
      if (customerExposure(s.customer_id) + crediario > c.credit_limit_cents) throw conflict('Limite de crediário do cliente excedido.');
    }
    // 1) estoque
    for (const it of stockable(items)) {
      applyMovement({
        variantId: it.variant_id, type: 'SAIDA_VENDA', qty: -it.qty, reserved: opts.consumeReservation ? -it.qty : 0,
        unitCostCents: it.unit_cost_cents, refType: 'SALE', refId: id, userId: user.id, note: s.number,
      });
    }
    // 2) financeiro
    for (const p of payments) {
      const instant = INSTANT_METHODS.includes(p.method);
      createEntries({
        kind: 'RECEBER', description: `Venda ${s.number}`, category: 'Vendas', customerId: s.customer_id, refType: 'SALE', refId: id,
        totalCents: p.amountCents, installments: instant ? 1 : p.installments ?? 1, method: p.method, userId: user.id,
        firstDue: instant ? today() : p.firstDue ?? addDays(today(), 30), paidNow: instant,
      });
    }
    // 3) comissão
    if (s.seller_id) {
      const emp = get<Row>('SELECT commission_pct FROM employees WHERE id = ?', s.seller_id);
      if (emp && emp.commission_pct > 0) {
        const base = getSettings().config.commissionBase === 'LUCRO' ? Math.max(0, s.total_cents - s.cost_cents) : s.total_cents;
        run(`INSERT INTO commissions(id, employee_id, ref_type, ref_id, base_cents, pct, amount_cents, status, created_at) VALUES (?,?,?,?,?,?,?,'PENDENTE',?)`,
          uid(), s.seller_id, 'SALE', id, base, emp.commission_pct, Math.round((base * emp.commission_pct) / 100), now());
      }
    }
    run("UPDATE sales SET status='CONCLUIDA', concluded_at=?, updated_at=? WHERE id=?", now(), now(), id);
    run('DELETE FROM sale_payments WHERE sale_id = ?', id);
    for (const p of payments) {
      run('INSERT INTO sale_payments(id, sale_id, method, amount_cents, installments) VALUES (?,?,?,?,?)', uid(), id, p.method, p.amountCents, p.installments ?? 1);
    }
    audit(user, 'conclude', 'sales', id, `${s.number} ${s.total_cents / 100}`);
  });
}

export function cancelSale(id: string, reason: string, user: AuthUser): void {
  tx(() => {
    const s = get<Row>('SELECT * FROM sales WHERE id = ?', id);
    if (!s) throw notFound();
    if (s.status === 'CANCELADA') throw conflict('Venda já cancelada.');
    if (!reason.trim()) throw bad('Informe o motivo do cancelamento.');
    if (s.status === 'CONCLUIDA') {
      if (get("SELECT 1 AS x FROM commissions WHERE ref_type='SALE' AND ref_id=? AND status='PAGA'", id)) {
        throw conflict('A comissão desta venda já foi paga; estorne-a antes de cancelar.');
      }
      reverseByRef('SALE', id, user.id, `Cancelamento ${s.number}`, s.origin_type === 'CONDICIONAL');
      voidEntriesByRef('SALE', id, user.id);
      run("UPDATE commissions SET status='CANCELADA' WHERE ref_type='SALE' AND ref_id=?", id);
    }
    run("UPDATE sales SET status='CANCELADA', canceled_at=?, cancel_reason=?, updated_at=? WHERE id=?", now(), reason.trim(), now(), id);
    audit(user, 'cancel', 'sales', id, reason);
  });
}

export function saleDetail(id: string) {
  const s = get<Row>(
    `SELECT s.*, c.name AS customer_name, e.name AS seller_name FROM sales s
     LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN employees e ON e.id = s.seller_id WHERE s.id = ?`, id);
  if (!s) throw notFound();
  return {
    ...s,
    items: loadItems('SALE', id),
    payments: all('SELECT * FROM sale_payments WHERE sale_id = ?', id),
    entries: all('SELECT id, due_date, amount_cents, paid_cents, status, method, installment_no, installments FROM financial_entries WHERE ref_type=? AND ref_id=? ORDER BY due_date', 'SALE', id),
  };
}
