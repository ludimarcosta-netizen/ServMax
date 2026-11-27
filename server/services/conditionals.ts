import { all, bad, conflict, get, nextNumber, notFound, now, run, tx, uid, type Row } from '../db';
import { audit } from '../audit';
import type { AuthUser } from '../http';
import { loadItems, replaceItems, type ItemRow } from './docs';
import { applyMovement } from './stock';
import { concludeSale, createSale, type PaymentInput } from './sales';
import { round3 } from '../../shared/util';

export interface ConditionalInput {
  customerId: string;
  sellerId?: string | null;
  dueDate: string;
  notes?: string | null;
  items: ItemRow[];
}

/** Condicional: cliente leva peças para experimentar; o estoque fica RESERVADO (não baixado). */
export function createConditional(i: ConditionalInput, user: AuthUser): string {
  return tx(() => {
    if (!get('SELECT 1 AS x FROM customers WHERE id = ? AND active = 1', i.customerId)) throw bad('Cliente inexistente ou inativo.');
    if (i.items.some((it) => !it.variant_id || it.kind === 'SERVICO')) throw bad('Condicional aceita apenas produtos do estoque.');
    const id = uid();
    const t = now();
    run(
      `INSERT INTO conditionals(id, number, customer_id, seller_id, status, due_date, notes, created_by, created_at, updated_at)
       VALUES (?,?,?,?, 'ABERTO', ?,?,?,?,?)`,
      id, nextNumber('CND'), i.customerId, i.sellerId ?? user.employeeId ?? null, i.dueDate, i.notes ?? null, user.id, t, t,
    );
    replaceItems('CONDITIONAL', id, i.items);
    for (const it of i.items) {
      applyMovement({ variantId: it.variant_id!, type: 'RESERVA', reserved: it.qty, refType: 'CONDITIONAL', refId: id, userId: user.id, note: 'Condicional' });
    }
    audit(user, 'create', 'conditionals', id);
    return id;
  });
}

export interface SettleLine { itemId: string; returned: number; kept: number }

/**
 * Acerto parcial ou total: devolvidos liberam a reserva; ficados viram uma venda concluída
 * (consumindo a reserva). Itens ainda pendentes mantêm o condicional em PARCIAL.
 */
export function settleConditional(
  id: string, lines: SettleLine[], payments: PaymentInput[], discountCents: number, user: AuthUser,
): { saleId: string | null; status: string } {
  return tx(() => {
    const c = get<Row>('SELECT * FROM conditionals WHERE id = ?', id);
    if (!c) throw notFound();
    if (!['ABERTO', 'PARCIAL'].includes(c.status)) throw conflict('Condicional já encerrado.');
    const items = loadItems('CONDITIONAL', id);
    const byId = new Map(items.map((it) => [it.id as string, it]));
    const keptItems: ItemRow[] = [];
    for (const l of lines) {
      const it = byId.get(l.itemId);
      if (!it) throw bad('Item não pertence ao condicional.');
      const returned = round3(l.returned || 0);
      const kept = round3(l.kept || 0);
      if (returned < 0 || kept < 0) throw bad('Quantidades não podem ser negativas.');
      const pending = round3(it.qty - it.qty_returned - it.qty_kept);
      if (returned + kept > pending + 0.0005) throw bad(`"${it.description}": quantidade acima do pendente (${pending}).`);
      if (returned > 0) {
        applyMovement({ variantId: it.variant_id, type: 'LIBERA_RESERVA', reserved: -returned, refType: 'CONDITIONAL', refId: id, userId: user.id, note: 'Devolução condicional' });
        run('UPDATE doc_items SET qty_returned = qty_returned + ? WHERE id = ?', returned, it.id);
      }
      if (kept > 0) {
        run('UPDATE doc_items SET qty_kept = qty_kept + ? WHERE id = ?', kept, it.id);
        keptItems.push({
          kind: it.kind, product_id: it.product_id, variant_id: it.variant_id, description: it.description, unit: it.unit, qty: kept,
          unit_price_cents: it.unit_price_cents, unit_cost_cents: it.unit_cost_cents, discount_cents: 0, total_cents: Math.round(kept * it.unit_price_cents),
        });
      }
    }
    let saleId: string | null = null;
    if (keptItems.length) {
      saleId = createSale(
        { customerId: c.customer_id, sellerId: c.seller_id, discountCents, items: keptItems, notes: `Condicional ${c.number}`, originType: 'CONDICIONAL', originId: id }, user);
      concludeSale(saleId, payments, user, { consumeReservation: true });
    } else if (discountCents || payments.length) {
      throw bad('Pagamento informado, mas nenhum item foi marcado como ficado.');
    }
    const left = loadItems('CONDITIONAL', id).reduce((s, it) => s + (it.qty - it.qty_returned - it.qty_kept), 0);
    const status = left > 0.0005 ? 'PARCIAL' : 'CONCLUIDO';
    run('UPDATE conditionals SET status = ?, updated_at = ? WHERE id = ?', status, now(), id);
    audit(user, 'settle', 'conditionals', id, status);
    return { saleId, status };
  });
}

export function cancelConditional(id: string, user: AuthUser): void {
  tx(() => {
    const c = get<Row>('SELECT * FROM conditionals WHERE id = ?', id);
    if (!c) throw notFound();
    if (c.status !== 'ABERTO') throw conflict('Só é possível cancelar condicional sem acerto; devolva os itens pendentes.');
    for (const it of loadItems('CONDITIONAL', id)) {
      applyMovement({ variantId: it.variant_id, type: 'LIBERA_RESERVA', reserved: -it.qty, refType: 'CONDITIONAL', refId: id, userId: user.id, note: 'Cancelamento' });
      run('UPDATE doc_items SET qty_returned = qty WHERE id = ?', it.id);
    }
    run("UPDATE conditionals SET status = 'CANCELADO', updated_at = ? WHERE id = ?", now(), id);
    audit(user, 'cancel', 'conditionals', id);
  });
}

export function conditionalDetail(id: string) {
  const c = get<Row>(
    `SELECT c.*, cu.name AS customer_name, cu.phone AS customer_phone, e.name AS seller_name FROM conditionals c
     JOIN customers cu ON cu.id = c.customer_id LEFT JOIN employees e ON e.id = c.seller_id WHERE c.id = ?`, id);
  if (!c) throw notFound();
  return {
    ...c,
    items: loadItems('CONDITIONAL', id),
    sales: all('SELECT id, number, total_cents, status FROM sales WHERE origin_type = ? AND origin_id = ?', 'CONDICIONAL', id),
  };
}
