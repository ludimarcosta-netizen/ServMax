import { all, bad, conflict, get, nextNumber, notFound, now, run, today, tx, uid, type Row } from '../db';
import { audit } from '../audit';
import { getSettings } from '../settings';
import type { AuthUser } from '../http';
import { computeTotals, loadItems, replaceItems, stockable, type ItemRow } from './docs';
import { addDays, createEntries } from './finance';
import { applyMovement, reverseByRef } from './stock';
import { WORK_ORDER_FLOW, INSTANT_METHODS, PAYMENT_METHODS } from '../../shared/util';
import type { PaymentInput } from './sales';

export interface WorkOrderInput {
  customerId: string;
  technicianId?: string | null;
  priority: string;
  equipment?: string | null;
  brand?: string | null;
  model?: string | null;
  serial?: string | null;
  accessories?: string | null;
  problem: string;
  diagnosis?: string | null;
  solution?: string | null;
  promisedDate?: string | null;
  warrantyDays?: number;
  discountCents: number;
  notes?: string | null;
  quoteId?: string | null;
  items: ItemRow[];
}

const LOCKED = ['ENTREGUE', 'CANCELADA'];

export function createWorkOrder(i: WorkOrderInput, user: AuthUser): string {
  return tx(() => {
    if (!get('SELECT 1 AS x FROM customers WHERE id = ? AND active = 1', i.customerId)) throw bad('Cliente inexistente ou inativo.');
    const t = computeTotals(i.items, i.discountCents);
    const id = uid();
    const ts = now();
    run(
      `INSERT INTO work_orders(id, number, customer_id, status, priority, technician_id, equipment, brand, model, serial, accessories,
        problem, diagnosis, solution, promised_date, warranty_days, quote_id, subtotal_cents, discount_cents, total_cents, cost_cents,
        notes, created_by, created_at, updated_at) VALUES (?,?,?, 'ABERTA', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, nextNumber('OS'), i.customerId, i.priority, i.technicianId ?? null, i.equipment ?? null, i.brand ?? null, i.model ?? null, i.serial ?? null,
      i.accessories ?? null, i.problem, i.diagnosis ?? null, i.solution ?? null, i.promisedDate ?? null,
      i.warrantyDays ?? getSettings().config.defaultWarrantyDays, i.quoteId ?? null, t.subtotal, t.discount, t.total, t.cost, i.notes ?? null, user.id, ts, ts,
    );
    replaceItems('WORKORDER', id, i.items);
    audit(user, 'create', 'workorders', id);
    return id;
  });
}

export function updateWorkOrder(id: string, i: WorkOrderInput, user: AuthUser): void {
  tx(() => {
    const w = get<Row>('SELECT * FROM work_orders WHERE id = ?', id);
    if (!w) throw notFound();
    if (LOCKED.includes(w.status)) throw conflict('OS encerrada não pode ser editada.');
    if (w.status === 'CONCLUIDA') throw conflict('OS concluída: reabra para editar.');
    const t = computeTotals(i.items, i.discountCents);
    run(
      `UPDATE work_orders SET technician_id=?, priority=?, equipment=?, brand=?, model=?, serial=?, accessories=?, problem=?, diagnosis=?, solution=?,
        promised_date=?, warranty_days=?, subtotal_cents=?, discount_cents=?, total_cents=?, cost_cents=?, notes=?, updated_at=? WHERE id=?`,
      i.technicianId ?? null, i.priority, i.equipment ?? null, i.brand ?? null, i.model ?? null, i.serial ?? null, i.accessories ?? null, i.problem,
      i.diagnosis ?? null, i.solution ?? null, i.promisedDate ?? null, i.warrantyDays ?? w.warranty_days, t.subtotal, t.discount, t.total, t.cost,
      i.notes ?? null, now(), id,
    );
    replaceItems('WORKORDER', id, i.items);
    audit(user, 'update', 'workorders', id);
  });
}

export function transitionWorkOrder(id: string, to: string, user: AuthUser): void {
  tx(() => {
    const w = get<Row>('SELECT * FROM work_orders WHERE id = ?', id);
    if (!w) throw notFound();
    if (!(WORK_ORDER_FLOW[w.status] ?? []).includes(to)) throw conflict(`Transição inválida: ${w.status} → ${to}.`);
    if (to === 'ENTREGUE') throw bad('Use a entrega com pagamento.');
    const ts = now();
    if (to === 'CONCLUIDA') {
      for (const it of stockable(loadItems('WORKORDER', id))) {
        applyMovement({ variantId: it.variant_id, type: 'SAIDA_OS', qty: -it.qty, unitCostCents: it.unit_cost_cents, refType: 'WORKORDER', refId: id, userId: user.id, note: w.number });
      }
      run('UPDATE work_orders SET concluded_at = ? WHERE id = ?', ts, id);
    }
    if (w.status === 'CONCLUIDA' && to === 'EM_EXECUCAO') {
      reverseByRef('WORKORDER', id, user.id, `Reabertura ${w.number}`);
      run('UPDATE work_orders SET concluded_at = NULL WHERE id = ?', id);
    }
    run('UPDATE work_orders SET status = ?, updated_at = ? WHERE id = ?', to, ts, id);
    audit(user, 'status', 'workorders', id, to);
  });
}

export function cancelWorkOrder(id: string, user: AuthUser): void {
  transitionWorkOrder(id, 'CANCELADA', user);
}

/** Entrega: registra pagamento, define garantia e comissão do técnico. */
export function deliverWorkOrder(id: string, payments: PaymentInput[], user: AuthUser): void {
  tx(() => {
    const w = get<Row>('SELECT * FROM work_orders WHERE id = ?', id);
    if (!w) throw notFound();
    if (w.status !== 'CONCLUIDA') throw conflict('Só é possível entregar OS concluída.');
    const sum = payments.reduce((a, p) => a + p.amountCents, 0);
    if (sum !== w.total_cents) throw bad(`Pagamentos (${sum / 100}) não fecham com o total (${w.total_cents / 100}).`);
    for (const p of payments) {
      if (!PAYMENT_METHODS.some((m) => m.value === p.method) || p.amountCents <= 0) throw bad('Pagamento inválido.');
      if (p.method === 'CREDIARIO' && !w.customer_id) throw bad('Crediário exige cliente.');
      const instant = INSTANT_METHODS.includes(p.method);
      createEntries({
        kind: 'RECEBER', description: `${w.number}`, category: 'Serviços', customerId: w.customer_id, refType: 'WORKORDER', refId: id,
        totalCents: p.amountCents, installments: instant ? 1 : p.installments ?? 1, method: p.method, userId: user.id,
        firstDue: instant ? today() : p.firstDue ?? addDays(today(), 30), paidNow: instant,
      });
    }
    const delivered = today();
    run('UPDATE work_orders SET status = ?, delivered_at = ?, warranty_until = ?, updated_at = ? WHERE id = ?',
      'ENTREGUE', now(), w.warranty_days > 0 ? addDays(delivered, w.warranty_days) : null, now(), id);
    if (w.technician_id) {
      const emp = get<Row>('SELECT commission_pct FROM employees WHERE id = ?', w.technician_id);
      if (emp && emp.commission_pct > 0) {
        const base = getSettings().config.commissionBase === 'LUCRO' ? Math.max(0, w.total_cents - w.cost_cents) : w.total_cents;
        run(`INSERT INTO commissions(id, employee_id, ref_type, ref_id, base_cents, pct, amount_cents, status, created_at) VALUES (?,?,?,?,?,?,?,'PENDENTE',?)`,
          uid(), w.technician_id, 'WORKORDER', id, base, emp.commission_pct, Math.round((base * emp.commission_pct) / 100), now());
      }
    }
    audit(user, 'deliver', 'workorders', id);
  });
}

export function workOrderDetail(id: string) {
  const w = get<Row>(
    `SELECT w.*, c.name AS customer_name, c.phone AS customer_phone, e.name AS technician_name FROM work_orders w
     JOIN customers c ON c.id = w.customer_id LEFT JOIN employees e ON e.id = w.technician_id WHERE w.id = ?`, id);
  if (!w) throw notFound();
  return {
    ...w,
    items: loadItems('WORKORDER', id),
    entries: all('SELECT id, due_date, amount_cents, paid_cents, status, method FROM financial_entries WHERE ref_type=? AND ref_id=? ORDER BY due_date', 'WORKORDER', id),
  };
}
