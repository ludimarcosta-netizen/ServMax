import { all, bad, conflict, get, notFound, now, run, today, tx, uid, type Row } from '../db';
import { getSettings } from '../settings';
import { INSTANT_METHODS } from '../../shared/util';

export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export const addDays = (iso: string, n: number): string => {
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function splitInstallments(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const rem = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rem ? 1 : 0));
}

export interface EntryInput {
  kind: 'RECEBER' | 'PAGAR';
  description: string;
  category?: string | null;
  customerId?: string | null;
  supplierId?: string | null;
  employeeId?: string | null;
  refType?: string | null;
  refId?: string | null;
  totalCents: number;
  installments?: number;
  firstDue?: string;
  method?: string | null;
  notes?: string | null;
  userId?: string | null;
  /** quita à vista (recebimento imediato) */
  paidNow?: boolean;
}

export function createEntries(i: EntryInput): string[] {
  const n = Math.max(1, Math.min(60, i.installments ?? 1));
  if (i.totalCents <= 0) throw bad('Valor deve ser maior que zero.');
  const first = i.firstDue ?? today();
  const ids: string[] = [];
  splitInstallments(i.totalCents, n).forEach((amount, idx) => {
    const id = uid();
    const t = now();
    run(
      `INSERT INTO financial_entries(id, kind, description, category, customer_id, supplier_id, employee_id, ref_type, ref_id,
        installment_no, installments, due_date, amount_cents, paid_cents, status, method, notes, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,'ABERTO',?,?,?,?,?)`,
      id, i.kind, n > 1 ? `${i.description} (${idx + 1}/${n})` : i.description, i.category ?? null, i.customerId ?? null,
      i.supplierId ?? null, i.employeeId ?? null, i.refType ?? null, i.refId ?? null, idx + 1, n,
      addMonths(first, idx), amount, i.method ?? null, i.notes ?? null, i.userId ?? null, t, t,
    );
    ids.push(id);
    if (i.paidNow) registerPayment(id, { amountCents: amount, method: i.method ?? 'DINHEIRO', userId: i.userId });
  });
  return ids;
}

export function lateCharges(e: { due_date: string; amount_cents: number; paid_cents: number }, asOf = today()) {
  const remaining = e.amount_cents - e.paid_cents;
  const days = Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(e.due_date.slice(0, 10))) / 864e5));
  if (days === 0 || remaining <= 0) return { days: 0, fee: 0, interest: 0, remaining };
  const cfg = getSettings().config;
  const fee = Math.round((remaining * cfg.lateFeePct) / 100);
  const interest = Math.round((remaining * (cfg.interestPctMonthly / 30) * days) / 100);
  return { days, fee, interest, remaining };
}

export function currentCashSession(): Row | undefined {
  return get('SELECT * FROM cash_sessions WHERE closed_at IS NULL ORDER BY opened_at DESC LIMIT 1');
}

export interface PayInput {
  amountCents: number;
  method: string;
  paidAt?: string;
  interestCents?: number;
  discountCents?: number;
  userId?: string | null;
  note?: string;
}

/**
 * Baixa (total ou parcial) de um título. `amountCents` é o dinheiro que efetivamente se move
 * (inclui juros); o principal baixado = valor - juros + desconto.
 */
export function registerPayment(entryId: string, p: PayInput): void {
  tx(() => {
    const e = get<Row>('SELECT * FROM financial_entries WHERE id = ?', entryId);
    if (!e) throw notFound('Título não encontrado.');
    if (e.status === 'CANCELADO') throw conflict('Título cancelado.');
    if (e.status === 'PAGO') throw conflict('Título já quitado.');
    const interest = p.interestCents ?? 0;
    const discount = p.discountCents ?? 0;
    if (p.amountCents < 0 || interest < 0 || discount < 0) throw bad('Valores inválidos.');
    const principal = p.amountCents - interest + discount;
    if (principal <= 0) throw bad('Valor da baixa deve ser maior que zero.');
    const remaining = e.amount_cents - e.paid_cents;
    if (principal > remaining) throw bad(`Valor excede o saldo do título (${remaining / 100}).`);
    const session = currentCashSession();
    if (!session && getSettings().config.requireCashSession && p.method === 'DINHEIRO' && p.amountCents > 0) {
      throw conflict('Abra o caixa antes de movimentar dinheiro.');
    }
    const t = now();
    const paidAt = p.paidAt ?? t;
    run(
      `INSERT INTO entry_payments(id, entry_id, amount_cents, interest_cents, discount_cents, method, paid_at, cash_session_id, user_id, note)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      uid(), entryId, p.amountCents, interest, discount, p.method, paidAt, session?.id ?? null, p.userId ?? null, p.note ?? null,
    );
    const paid = e.paid_cents + principal;
    run('UPDATE financial_entries SET paid_cents = ?, status = ?, method = ?, paid_at = ?, updated_at = ? WHERE id = ?',
      paid, paid >= e.amount_cents ? 'PAGO' : 'PARCIAL', p.method, paidAt, t, entryId);
    if (session && p.amountCents > 0) {
      const receiving = e.kind === 'RECEBER';
      run(
        `INSERT INTO cash_movements(id, session_id, type, method, amount_cents, ref_type, ref_id, note, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        uid(), session.id, receiving ? 'RECEBIMENTO' : 'PAGAMENTO', p.method, receiving ? p.amountCents : -p.amountCents, 'ENTRY', entryId, e.description, p.userId ?? null, t,
      );
    }
  });
}

/** Cancela títulos de uma origem estornando baixas (usado ao cancelar venda/compra). */
export function voidEntriesByRef(refType: string, refId: string, userId?: string | null): void {
  tx(() => {
    const entries = all<Row>("SELECT * FROM financial_entries WHERE ref_type = ? AND ref_id = ? AND status != 'CANCELADO'", refType, refId);
    const session = currentCashSession();
    for (const e of entries) {
      for (const p of all<Row>('SELECT * FROM entry_payments WHERE entry_id = ? AND reversed = 0', e.id)) {
        run('UPDATE entry_payments SET reversed = 1 WHERE id = ?', p.id);
        if (session && p.amount_cents > 0) {
          const receiving = e.kind === 'RECEBER';
          run(
            `INSERT INTO cash_movements(id, session_id, type, method, amount_cents, ref_type, ref_id, note, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
            uid(), session.id, 'ESTORNO', p.method, receiving ? -p.amount_cents : p.amount_cents, 'ENTRY', e.id, `Estorno: ${e.description}`, userId ?? null, now(),
          );
        }
      }
      run("UPDATE financial_entries SET status = 'CANCELADO', updated_at = ? WHERE id = ?", now(), e.id);
    }
  });
}

export function cancelEntry(id: string): void {
  const e = get<Row>('SELECT * FROM financial_entries WHERE id = ?', id);
  if (!e) throw notFound();
  if (e.paid_cents > 0) throw conflict('Título com baixas; estorne os pagamentos antes de cancelar.');
  if (e.ref_type && e.status !== 'CANCELADO' && ['SALE', 'PURCHASE', 'WORKORDER'].includes(e.ref_type)) {
    throw conflict('Título gerado por documento; cancele o documento de origem.');
  }
  run("UPDATE financial_entries SET status = 'CANCELADO', updated_at = ? WHERE id = ?", now(), id);
}

/** Total em aberto do cliente (exposição de crediário). */
export function customerExposure(customerId: string): number {
  return get<{ s: number }>(
    `SELECT COALESCE(SUM(amount_cents - paid_cents), 0) AS s FROM financial_entries
     WHERE kind = 'RECEBER' AND customer_id = ? AND status IN ('ABERTO','PARCIAL') AND method = 'CREDIARIO'`, customerId)!.s;
}

// ---------- caixa ----------
export function openCash(userId: string, openingCents: number): string {
  return tx(() => {
    if (currentCashSession()) throw conflict('Já existe um caixa aberto.');
    if (openingCents < 0) throw bad('Valor inicial inválido.');
    const id = uid();
    run('INSERT INTO cash_sessions(id, opened_by, opened_at, opening_cents) VALUES (?,?,?,?)', id, userId, now(), openingCents);
    return id;
  });
}

export function cashSummary(sessionId: string) {
  const s = get<Row>('SELECT * FROM cash_sessions WHERE id = ?', sessionId);
  if (!s) throw notFound();
  const byMethod = all<Row>('SELECT method, SUM(amount_cents) AS total FROM cash_movements WHERE session_id = ? GROUP BY method', sessionId);
  const cashIn = byMethod.find((m) => m.method === 'DINHEIRO')?.total ?? 0;
  return { session: s, byMethod, expectedCents: s.opening_cents + cashIn, movements: all<Row>('SELECT * FROM cash_movements WHERE session_id = ? ORDER BY created_at DESC', sessionId) };
}

export function cashMovement(userId: string, type: 'SANGRIA' | 'SUPRIMENTO', amountCents: number, note: string): void {
  const s = currentCashSession();
  if (!s) throw conflict('Caixa fechado.');
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw bad('Valor inválido.');
  if (!note.trim()) throw bad('Informe o motivo.');
  const sum = cashSummary(s.id);
  if (type === 'SANGRIA' && amountCents > sum.expectedCents) throw conflict('Sangria maior que o saldo em dinheiro do caixa.');
  run(
    `INSERT INTO cash_movements(id, session_id, type, method, amount_cents, note, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)`,
    uid(), s.id, type, 'DINHEIRO', type === 'SANGRIA' ? -amountCents : amountCents, note, userId, now(),
  );
}

export function closeCash(userId: string, countedCents: number, note?: string) {
  return tx(() => {
    const s = currentCashSession();
    if (!s) throw conflict('Nenhum caixa aberto.');
    const { expectedCents } = cashSummary(s.id);
    run('UPDATE cash_sessions SET closed_at = ?, closed_by = ?, counted_cents = ?, expected_cents = ?, note = ? WHERE id = ?', now(), userId, countedCents, expectedCents, note ?? null, s.id);
    return { expectedCents, countedCents, differenceCents: countedCents - expectedCents };
  });
}

export const isInstant = (method: string) => INSTANT_METHODS.includes(method);
