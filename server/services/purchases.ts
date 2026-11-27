import { all, bad, conflict, get, nextNumber, notFound, now, run, today, tx, uid, type Row } from '../db';
import { audit } from '../audit';
import type { AuthUser } from '../http';
import { computeTotals, loadItems, replaceItems, stockable, type ItemRow } from './docs';
import { addDays, createEntries, voidEntriesByRef } from './finance';
import { levelOf, receiveWithAverageCost, reverseByRef } from './stock';

export interface PurchaseInput {
  supplierId: string;
  invoiceNumber?: string | null;
  issueDate?: string | null;
  freightCents: number;
  discountCents: number;
  notes?: string | null;
  items: ItemRow[];
}

export function createPurchase(i: PurchaseInput, user: AuthUser): string {
  return tx(() => {
    if (!get('SELECT 1 AS x FROM suppliers WHERE id = ? AND active = 1', i.supplierId)) throw bad('Fornecedor inexistente ou inativo.');
    const t = computeTotals(i.items, i.discountCents, i.freightCents);
    const id = uid();
    const ts = now();
    run(
      `INSERT INTO purchases(id, number, supplier_id, status, invoice_number, issue_date, subtotal_cents, discount_cents, freight_cents, total_cents,
        notes, created_by, created_at, updated_at) VALUES (?,?,?, 'RASCUNHO', ?,?,?,?,?,?,?,?,?,?)`,
      id, nextNumber('CMP'), i.supplierId, i.invoiceNumber ?? null, i.issueDate ?? today(), t.subtotal, t.discount, i.freightCents, t.total, i.notes ?? null, user.id, ts, ts,
    );
    replaceItems('PURCHASE', id, i.items);
    audit(user, 'create', 'purchases', id);
    return id;
  });
}

export function updatePurchase(id: string, i: PurchaseInput, user: AuthUser): void {
  tx(() => {
    const p = get<Row>('SELECT * FROM purchases WHERE id = ?', id);
    if (!p) throw notFound();
    if (p.status !== 'RASCUNHO') throw conflict('Compra já recebida ou cancelada.');
    const t = computeTotals(i.items, i.discountCents, i.freightCents);
    run('UPDATE purchases SET supplier_id=?, invoice_number=?, issue_date=?, subtotal_cents=?, discount_cents=?, freight_cents=?, total_cents=?, notes=?, updated_at=? WHERE id=?',
      i.supplierId, i.invoiceNumber ?? null, i.issueDate ?? p.issue_date, t.subtotal, t.discount, i.freightCents, t.total, i.notes ?? null, now(), id);
    replaceItems('PURCHASE', id, i.items);
    audit(user, 'update', 'purchases', id);
  });
}

/** Recebimento: entra no estoque com custo médio e gera contas a pagar. */
export function receivePurchase(id: string, opts: { installments: number; firstDue?: string; paidNow?: boolean; method?: string }, user: AuthUser): void {
  tx(() => {
    const p = get<Row>('SELECT * FROM purchases WHERE id = ?', id);
    if (!p) throw notFound();
    if (p.status !== 'RASCUNHO') throw conflict('Compra já recebida ou cancelada.');
    const items = loadItems('PURCHASE', id);
    if (!items.length) throw bad('Compra sem itens.');
    // rateio proporcional de frete/desconto no custo unitário
    const factor = p.subtotal_cents > 0 ? (p.subtotal_cents - p.discount_cents + p.freight_cents) / p.subtotal_cents : 1;
    for (const it of stockable(items)) {
      const unitCost = Math.round((it.unit_price_cents - it.discount_cents / it.qty) * factor);
      receiveWithAverageCost(it.variant_id, it.qty, unitCost, 'PURCHASE', id, user.id, p.number);
    }
    createEntries({
      kind: 'PAGAR', description: `Compra ${p.number}${p.invoice_number ? ` NF ${p.invoice_number}` : ''}`, category: 'Compras', supplierId: p.supplier_id,
      refType: 'PURCHASE', refId: id, totalCents: p.total_cents, installments: opts.installments, firstDue: opts.firstDue ?? addDays(today(), 30),
      method: opts.method ?? null, userId: user.id, paidNow: opts.paidNow,
    });
    run("UPDATE purchases SET status='RECEBIDA', received_at=?, updated_at=? WHERE id=?", now(), now(), id);
    audit(user, 'receive', 'purchases', id);
  });
}

export function cancelPurchase(id: string, user: AuthUser): void {
  tx(() => {
    const p = get<Row>('SELECT * FROM purchases WHERE id = ?', id);
    if (!p) throw notFound();
    if (p.status === 'CANCELADA') throw conflict('Compra já cancelada.');
    if (p.status === 'RECEBIDA') {
      for (const it of stockable(loadItems('PURCHASE', id))) {
        if (levelOf(it.variant_id).available < it.qty - 0.0005) throw conflict(`Não é possível cancelar: "${it.description}" já foi consumido/reservado.`);
      }
      reverseByRef('PURCHASE', id, user.id, `Cancelamento ${p.number}`);
      voidEntriesByRef('PURCHASE', id, user.id);
    }
    run("UPDATE purchases SET status='CANCELADA', updated_at=? WHERE id=?", now(), id);
    audit(user, 'cancel', 'purchases', id);
  });
}

export function purchaseDetail(id: string) {
  const p = get<Row>('SELECT p.*, s.name AS supplier_name FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?', id);
  if (!p) throw notFound();
  return {
    ...p,
    items: loadItems('PURCHASE', id),
    entries: all('SELECT id, due_date, amount_cents, paid_cents, status FROM financial_entries WHERE ref_type=? AND ref_id=? ORDER BY due_date', 'PURCHASE', id),
  };
}
