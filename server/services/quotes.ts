import crypto from 'node:crypto';
import { all, bad, conflict, get, nextNumber, notFound, now, run, today, tx, uid, type Row } from '../db';
import { audit } from '../audit';
import { getSettings } from '../settings';
import type { AuthUser } from '../http';
import { computeTotals, loadItems, replaceItems, type ItemRow } from './docs';
import { addDays } from './finance';
import { createSale } from './sales';
import { createWorkOrder } from './workorders';
import { QUOTE_FLOW } from '../../shared/util';

export interface QuoteInput {
  kind: 'VENDA' | 'SERVICO' | 'OBRA';
  customerId?: string | null;
  sellerId?: string | null;
  title?: string | null;
  description?: string | null;
  validUntil?: string | null;
  discountCents: number;
  notes?: string | null;
  terms?: string | null;
  items: ItemRow[];
}

export function createQuote(i: QuoteInput, user: AuthUser): string {
  return tx(() => {
    const t = computeTotals(i.items, i.discountCents);
    const id = uid();
    const ts = now();
    run(
      `INSERT INTO quotes(id, number, kind, customer_id, seller_id, status, title, description, valid_until, subtotal_cents, discount_cents,
        total_cents, cost_cents, public_token, notes, terms, created_by, created_at, updated_at) VALUES (?,?,?,?,?, 'RASCUNHO', ?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, nextNumber('ORC'), i.kind, i.customerId ?? null, i.sellerId ?? user.employeeId ?? null, i.title ?? null, i.description ?? null,
      i.validUntil ?? addDays(today(), getSettings().config.quoteValidityDays), t.subtotal, t.discount, t.total, t.cost,
      crypto.randomBytes(18).toString('hex'), i.notes ?? null, i.terms ?? getSettings().company.terms ?? null, user.id, ts, ts,
    );
    replaceItems('QUOTE', id, i.items);
    audit(user, 'create', 'quotes', id);
    return id;
  });
}

export function updateQuote(id: string, i: QuoteInput, user: AuthUser): void {
  tx(() => {
    const q = get<Row>('SELECT * FROM quotes WHERE id = ?', id);
    if (!q) throw notFound();
    if (!['RASCUNHO', 'ENVIADO'].includes(q.status)) throw conflict('Orçamento não pode mais ser editado.');
    const t = computeTotals(i.items, i.discountCents);
    run(
      `UPDATE quotes SET kind=?, customer_id=?, seller_id=?, title=?, description=?, valid_until=?, subtotal_cents=?, discount_cents=?, total_cents=?,
        cost_cents=?, notes=?, terms=?, updated_at=? WHERE id=?`,
      i.kind, i.customerId ?? null, i.sellerId ?? null, i.title ?? null, i.description ?? null, i.validUntil ?? q.valid_until, t.subtotal, t.discount,
      t.total, t.cost, i.notes ?? null, i.terms ?? null, now(), id,
    );
    replaceItems('QUOTE', id, i.items);
    audit(user, 'update', 'quotes', id);
  });
}

export function transitionQuote(id: string, to: string, user: AuthUser, reason?: string): void {
  tx(() => {
    const q = get<Row>('SELECT * FROM quotes WHERE id = ?', id);
    if (!q) throw notFound();
    if (!(QUOTE_FLOW[q.status] ?? []).includes(to)) throw conflict(`Transição inválida: ${q.status} → ${to}.`);
    run('UPDATE quotes SET status=?, approved_at=?, rejection_reason=?, updated_at=? WHERE id=?', to, to === 'APROVADO' ? now() : null, to === 'RECUSADO' ? reason ?? null : null, now(), id);
    audit(user, 'status', 'quotes', id, to);
  });
}

/** Orçamento aprovado vira venda, ordem de serviço ou obra. */
export function convertQuote(id: string, to: 'SALE' | 'WORKORDER' | 'PROJECT', user: AuthUser): { type: string; id: string } {
  return tx(() => {
    const q = get<Row>('SELECT * FROM quotes WHERE id = ?', id);
    if (!q) throw notFound();
    if (q.status !== 'APROVADO') throw conflict('Só orçamentos aprovados podem ser convertidos.');
    const items = loadItems('QUOTE', id);
    const asItems = (): ItemRow[] => items.map((r) => ({
      kind: r.kind, product_id: r.product_id, variant_id: r.variant_id, description: r.description, unit: r.unit, qty: r.qty,
      unit_price_cents: r.unit_price_cents, unit_cost_cents: r.unit_cost_cents, discount_cents: r.discount_cents, total_cents: r.total_cents,
    }));
    let newId: string;
    if (to === 'SALE') {
      newId = createSale({ customerId: q.customer_id, sellerId: q.seller_id, discountCents: q.discount_cents, items: asItems(), notes: `Orçamento ${q.number}`, originType: 'ORCAMENTO', originId: id }, user);
    } else if (to === 'WORKORDER') {
      if (!q.customer_id) throw bad('Informe o cliente no orçamento antes de gerar a OS.');
      newId = createWorkOrder({
        customerId: q.customer_id, priority: 'NORMAL', problem: q.title || q.description || `Orçamento ${q.number}`, discountCents: q.discount_cents,
        items: asItems(), quoteId: id, notes: `Origem: ${q.number}`,
      }, user);
    } else {
      newId = uid();
      const ts = now();
      run(
        `INSERT INTO projects(id, number, name, customer_id, manager_id, status, budget_cents, contract_cents, quote_id, notes, created_at, updated_at)
         VALUES (?,?,?,?,?, 'PLANEJAMENTO', ?,?,?,?,?,?)`,
        newId, nextNumber('OBR'), q.title || `Obra ${q.number}`, q.customer_id, q.seller_id, q.cost_cents, q.total_cents, id, q.description ?? null, ts, ts,
      );
    }
    run("UPDATE quotes SET status='CONVERTIDO', converted_type=?, converted_id=?, updated_at=? WHERE id=?", to, newId, now(), id);
    audit(user, 'convert', 'quotes', id, `${to}:${newId}`);
    return { type: to, id: newId };
  });
}

// ---------- link público de aprovação ----------
export function publicQuote(token: string) {
  const q = get<Row>(
    `SELECT q.id, q.number, q.kind, q.status, q.title, q.description, q.valid_until, q.subtotal_cents, q.discount_cents, q.total_cents, q.terms,
            q.approved_at, c.name AS customer_name FROM quotes q LEFT JOIN customers c ON c.id = q.customer_id WHERE q.public_token = ?`, token);
  if (!q || q.status === 'RASCUNHO') throw notFound('Orçamento não encontrado.');
  const company = getSettings().company;
  const items = all<Row>('SELECT description, unit, qty, unit_price_cents, discount_cents, total_cents FROM doc_items WHERE doc_type=? AND doc_id=? ORDER BY position', 'QUOTE', q.id);
  const { id: _omit, ...pub } = q;
  return { ...pub, expired: q.valid_until < today() && q.status === 'ENVIADO', items, company: { name: company.tradeName || company.name, phone: company.phone, email: company.email } };
}

export function publicQuoteRespond(token: string, approve: boolean, name: string, reason?: string): void {
  tx(() => {
    const q = get<Row>('SELECT * FROM quotes WHERE public_token = ?', token);
    if (!q || q.status === 'RASCUNHO') throw notFound('Orçamento não encontrado.');
    if (q.status !== 'ENVIADO') throw conflict('Este orçamento não está aguardando resposta.');
    if (q.valid_until < today()) throw conflict('Orçamento vencido. Solicite uma nova proposta.');
    if (!name.trim()) throw bad('Informe seu nome.');
    run('UPDATE quotes SET status=?, approved_at=?, approved_by_name=?, rejection_reason=?, updated_at=? WHERE id=?',
      approve ? 'APROVADO' : 'RECUSADO', approve ? now() : null, name.trim().slice(0, 120), approve ? null : (reason ?? '').slice(0, 500), now(), q.id);
    audit(undefined, approve ? 'public-approve' : 'public-reject', 'quotes', q.id, name.trim().slice(0, 60));
  });
}

export function quoteDetail(id: string) {
  const q = get<Row>(
    `SELECT q.*, c.name AS customer_name, c.phone AS customer_phone, e.name AS seller_name FROM quotes q
     LEFT JOIN customers c ON c.id = q.customer_id LEFT JOIN employees e ON e.id = q.seller_id WHERE q.id = ?`, id);
  if (!q) throw notFound();
  return { ...q, items: loadItems('QUOTE', id) };
}
