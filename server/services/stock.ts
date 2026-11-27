import { all, bad, conflict, get, now, run, uid, type Row } from '../db';
import { getSettings } from '../settings';
import { round3 } from '../../shared/util';

export type MovementType =
  | 'ENTRADA_COMPRA' | 'SAIDA_VENDA' | 'SAIDA_OS' | 'SAIDA_OBRA' | 'AJUSTE' | 'INVENTARIO'
  | 'RESERVA' | 'LIBERA_RESERVA' | 'ESTORNO' | 'SALDO_INICIAL';

export interface MovementInput {
  variantId: string;
  type: MovementType;
  /** variação do saldo físico (positivo entra, negativo sai) */
  qty?: number;
  /** variação da reserva (positivo reserva, negativo libera) */
  reserved?: number;
  unitCostCents?: number;
  refType?: string;
  refId?: string;
  note?: string;
  userId?: string | null;
  allowNegative?: boolean;
}

/**
 * Único ponto que altera estoque. Mantém o razão (stock_movements) e o saldo (stock_levels)
 * na mesma transação do chamador. Disponível = on_hand - reserved.
 */
export function applyMovement(m: MovementInput): void {
  const qty = round3(m.qty ?? 0);
  const rsv = round3(m.reserved ?? 0);
  if (qty === 0 && rsv === 0) return;
  const v = get<{ id: string; track_stock: number; kind: string }>(
    'SELECT v.id, p.track_stock, p.kind FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?', m.variantId);
  if (!v) throw bad('Item de estoque inexistente.');
  if (!v.track_stock || v.kind === 'SERVICO') return; // serviço não movimenta estoque
  run('INSERT OR IGNORE INTO stock_levels(variant_id, on_hand, reserved) VALUES (?, 0, 0)', m.variantId);
  const lvl = get<{ on_hand: number; reserved: number }>('SELECT on_hand, reserved FROM stock_levels WHERE variant_id = ?', m.variantId)!;
  const onHand = round3(lvl.on_hand + qty);
  const reserved = round3(lvl.reserved + rsv);
  const allowNeg = m.allowNegative ?? getSettings().config.allowNegativeStock;
  if (reserved < -0.0005) throw conflict('Reserva de estoque inconsistente.');
  if (!allowNeg) {
    if (onHand < -0.0005) throw conflict(`Estoque insuficiente (saldo ${lvl.on_hand}).`);
    // só valida o disponível quando a operação consome disponibilidade (saída ou nova reserva)
    if ((qty < 0 || rsv > 0) && onHand - reserved < -0.0005 && !(qty < 0 && rsv < 0)) {
      throw conflict(`Estoque disponível insuficiente (disponível ${round3(lvl.on_hand - lvl.reserved)}).`);
    }
  }
  run('UPDATE stock_levels SET on_hand = ?, reserved = ? WHERE variant_id = ?', onHand, reserved, m.variantId);
  run(
    `INSERT INTO stock_movements(id, variant_id, type, qty, reserved_delta, unit_cost_cents, ref_type, ref_id, note, user_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    uid(), m.variantId, m.type, qty, rsv, m.unitCostCents ?? 0, m.refType ?? null, m.refId ?? null, m.note ?? null, m.userId ?? null, now(),
  );
}

export function levelOf(variantId: string): { on_hand: number; reserved: number; available: number } {
  const l = get<{ on_hand: number; reserved: number }>('SELECT on_hand, reserved FROM stock_levels WHERE variant_id = ?', variantId) ?? { on_hand: 0, reserved: 0 };
  return { ...l, available: round3(l.on_hand - l.reserved) };
}

/** Entrada com custo médio ponderado. */
export function receiveWithAverageCost(variantId: string, qty: number, unitCostCents: number, refType: string, refId: string, userId?: string | null, note?: string): void {
  const lvl = levelOf(variantId);
  const cur = get<{ cost_cents: number }>('SELECT cost_cents FROM variants WHERE id = ?', variantId)!;
  const base = Math.max(lvl.on_hand, 0);
  const avg = base + qty > 0 ? Math.round((base * cur.cost_cents + qty * unitCostCents) / (base + qty)) : unitCostCents;
  applyMovement({ variantId, type: 'ENTRADA_COMPRA', qty, unitCostCents, refType, refId, userId, note });
  run('UPDATE variants SET cost_cents = ?, updated_at = ? WHERE id = ?', avg, now(), variantId);
}

/** Desfaz os movimentos de uma origem (ex.: cancelar venda): gera movimentos inversos. */
export function reverseByRef(refType: string, refId: string, userId?: string | null, note = 'Estorno', ignoreReserved = false): void {
  const rows = all<Row>(
    `SELECT variant_id, SUM(qty) AS qty, SUM(reserved_delta) AS rsv FROM stock_movements
     WHERE ref_type = ? AND ref_id = ? GROUP BY variant_id`, refType, refId);
  for (const r of rows) {
    if (Math.abs(r.qty) < 0.0005 && (ignoreReserved || Math.abs(r.rsv) < 0.0005)) continue;
    applyMovement({ variantId: r.variant_id, type: 'ESTORNO', qty: -r.qty, reserved: ignoreReserved ? 0 : -r.rsv, refType, refId, userId, note, allowNegative: true });
  }
}

export function adjustStock(variantId: string, mode: 'DELTA' | 'CONTAGEM', value: number, reason: string, userId: string): void {
  if (!reason.trim()) throw bad('Informe o motivo do ajuste.');
  const lvl = levelOf(variantId);
  const delta = mode === 'CONTAGEM' ? round3(value - lvl.on_hand) : value;
  if (mode === 'CONTAGEM' && value < 0) throw bad('Contagem não pode ser negativa.');
  applyMovement({ variantId, type: mode === 'CONTAGEM' ? 'INVENTARIO' : 'AJUSTE', qty: delta, note: reason, userId, refType: 'AJUSTE' });
}
