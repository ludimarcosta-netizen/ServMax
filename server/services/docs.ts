import { all, bad, get, run, uid, type Row } from '../db';
import { arr, num, str } from '../http';
import { round3 } from '../../shared/util';

export type DocType = 'SALE' | 'QUOTE' | 'CONDITIONAL' | 'WORKORDER' | 'PURCHASE';

export interface ItemRow {
  kind: string;
  product_id: string | null;
  variant_id: string | null;
  description: string;
  unit: string;
  qty: number;
  unit_price_cents: number;
  unit_cost_cents: number;
  discount_cents: number;
  total_cents: number;
}

interface NormalizeOpts {
  /** PURCHASE: o valor informado é custo; os demais: preço de venda. */
  purchase?: boolean;
  allowedKinds?: string[];
  min?: number;
}

/** Normaliza itens vindos do cliente: custo/descrição/unidade vêm sempre do cadastro, nunca do cliente. */
export function normalizeItems(body: Record<string, unknown>, key = 'items', opts: NormalizeOpts = {}): ItemRow[] {
  const raw = arr(body, key);
  if (raw.length < (opts.min ?? 1)) throw bad('Inclua ao menos um item.');
  if (raw.length > 300) throw bad('Itens demais no documento.');
  return raw.map((it, i) => {
    const variantId = str(it, 'variantId', { max: 60 });
    const qty = round3(num(it, 'qty', { required: true, min: 0.001, max: 1_000_000 }));
    let description = str(it, 'description', { max: 300 });
    let unit = str(it, 'unit', { max: 10 }) ?? 'un';
    let kind = str(it, 'kind', { max: 20 }) ?? 'PRODUTO';
    let productId: string | null = null;
    let cost = 0;
    let price = num(it, 'unitPriceCents', { int: true, min: 0, max: 10_000_000_000, def: -1 });
    if (variantId) {
      const v = get<Row>(
        `SELECT v.id, v.product_id, v.label, v.price_cents, v.cost_cents, p.name, p.unit, p.kind, p.active AS p_active, v.active
         FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?`, variantId);
      if (!v || !v.active || !v.p_active) throw bad(`Item ${i + 1}: produto inexistente ou inativo.`);
      productId = v.product_id;
      description = description || (v.label ? `${v.name} — ${v.label}` : v.name);
      unit = v.unit;
      kind = v.kind === 'SERVICO' ? 'SERVICO' : kind === 'PECA' ? 'PECA' : kind === 'MATERIAL' ? 'MATERIAL' : 'PRODUTO';
      cost = v.cost_cents;
      if (price < 0) price = opts.purchase ? v.cost_cents : v.price_cents;
    }
    if (!description) throw bad(`Item ${i + 1}: informe a descrição.`);
    if (price < 0) throw bad(`Item ${i + 1}: informe o valor unitário.`);
    if (opts.allowedKinds && !opts.allowedKinds.includes(kind)) throw bad(`Item ${i + 1}: tipo inválido.`);
    if (!variantId && !['SERVICO', 'AVULSO', 'PRODUTO', 'PECA', 'MATERIAL'].includes(kind)) throw bad(`Item ${i + 1}: tipo inválido.`);
    if (opts.purchase) cost = price;
    const gross = Math.round(qty * price);
    const discount = num(it, 'discountCents', { int: true, min: 0, max: gross });
    return {
      kind, product_id: productId, variant_id: variantId, description, unit, qty,
      unit_price_cents: price, unit_cost_cents: cost, discount_cents: discount, total_cents: gross - discount,
    };
  });
}

export interface Totals { subtotal: number; discount: number; total: number; cost: number }

export function computeTotals(items: ItemRow[], docDiscountCents: number, extra = 0): Totals {
  const subtotal = items.reduce((s, i) => s + i.total_cents, 0);
  if (docDiscountCents < 0 || docDiscountCents > subtotal) throw bad('Desconto inválido.');
  const cost = items.reduce((s, i) => s + Math.round(i.qty * i.unit_cost_cents), 0);
  return { subtotal, discount: docDiscountCents, total: subtotal - docDiscountCents + extra, cost };
}

export function replaceItems(type: DocType, docId: string, items: ItemRow[]): void {
  run('DELETE FROM doc_items WHERE doc_type = ? AND doc_id = ?', type, docId);
  items.forEach((it, idx) => {
    run(
      `INSERT INTO doc_items(id, doc_type, doc_id, position, kind, product_id, variant_id, description, unit, qty,
        unit_price_cents, unit_cost_cents, discount_cents, total_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      uid(), type, docId, idx, it.kind, it.product_id, it.variant_id, it.description, it.unit, it.qty,
      it.unit_price_cents, it.unit_cost_cents, it.discount_cents, it.total_cents,
    );
  });
}

export const loadItems = (type: DocType, docId: string): Row[] =>
  all('SELECT * FROM doc_items WHERE doc_type = ? AND doc_id = ? ORDER BY position', type, docId);

export const stockable = <T extends Row>(items: T[]): T[] =>
  items.filter((i) => i.variant_id && i.kind !== 'SERVICO' && i.kind !== 'AVULSO');
