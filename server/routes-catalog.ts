import { Router } from 'express';
import { all, bad, conflict, get, notFound, now, run, tx, uid, type Row } from './db';
import { arr, asObj, likeParam, num, oneOf, page, qstr, requirePerm, str, wrap } from './http';
import { audit } from './audit';
import { adjustStock, applyMovement } from './services/stock';

const sku = (): string => {
  const row = get<{ value: number }>("SELECT value FROM sequences WHERE name = 'sku'");
  const v = (row?.value ?? 0) + 1;
  run("INSERT INTO sequences(name, value) VALUES ('sku', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", v);
  return `SKU${String(v).padStart(6, '0')}`;
};

const STOCK_SELECT = `
  v.id AS variant_id, v.sku, v.barcode, v.label, v.attributes, v.cost_cents, v.price_cents, v.min_stock, v.active AS variant_active,
  p.id AS product_id, p.name, p.kind, p.unit, p.brand, p.track_stock, p.category_id,
  COALESCE(l.on_hand, 0) AS on_hand, COALESCE(l.reserved, 0) AS reserved, COALESCE(l.on_hand, 0) - COALESCE(l.reserved, 0) AS available`;
const STOCK_FROM = `FROM variants v JOIN products p ON p.id = v.product_id LEFT JOIN stock_levels l ON l.variant_id = v.id`;

export const productsRouter = Router();

productsRouter.get('/lookup', requirePerm('products', 'r'), wrap((req) => {
  const q = qstr(req, 'q').trim();
  const kind = qstr(req, 'kind');
  const where = ['v.active = 1', 'p.active = 1'];
  const params: (string | number)[] = [];
  if (kind === 'PRODUTO' || kind === 'SERVICO') { where.push('p.kind = ?'); params.push(kind); }
  if (q) {
    where.push(`(p.name LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\' OR v.barcode = ? OR v.label LIKE ? ESCAPE '\\')`);
    params.push(likeParam(q), likeParam(q), q, likeParam(q));
  }
  return all(`SELECT ${STOCK_SELECT} ${STOCK_FROM} WHERE ${where.join(' AND ')} ORDER BY (v.barcode = ?) DESC, p.name, v.label LIMIT 30`, ...params, q);
}));

productsRouter.get('/', requirePerm('products', 'r'), wrap((req) => {
  const { page: pg, size, offset } = page(req);
  const where: string[] = [];
  const params: (string | number)[] = [];
  const q = qstr(req, 'search').trim();
  if (q) {
    where.push(`(p.name LIKE ? ESCAPE '\\' OR p.brand LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM variants x WHERE x.product_id = p.id AND (x.sku LIKE ? ESCAPE '\\' OR x.barcode = ?)))`);
    params.push(likeParam(q), likeParam(q), likeParam(q), q);
  }
  if (qstr(req, 'kind')) { where.push('p.kind = ?'); params.push(qstr(req, 'kind')); }
  if (qstr(req, 'category')) { where.push('p.category_id = ?'); params.push(qstr(req, 'category')); }
  if (qstr(req, 'inactive') !== '1') where.push('p.active = 1');
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM products p ${w}`, ...params)!.n;
  const items = all(
    `SELECT p.id, p.name, p.kind, p.brand, p.unit, p.active, p.has_variants, c.name AS category_name,
       (SELECT COUNT(*) FROM variants v WHERE v.product_id = p.id AND v.active = 1) AS variants_count,
       (SELECT MIN(price_cents) FROM variants v WHERE v.product_id = p.id AND v.active = 1) AS price_min,
       (SELECT MAX(price_cents) FROM variants v WHERE v.product_id = p.id AND v.active = 1) AS price_max,
       (SELECT COALESCE(SUM(l.on_hand), 0) FROM variants v JOIN stock_levels l ON l.variant_id = v.id WHERE v.product_id = p.id AND v.active = 1) AS on_hand,
       (SELECT COALESCE(SUM(l.reserved), 0) FROM variants v JOIN stock_levels l ON l.variant_id = v.id WHERE v.product_id = p.id AND v.active = 1) AS reserved
     FROM products p LEFT JOIN categories c ON c.id = p.category_id ${w} ORDER BY p.name LIMIT ? OFFSET ?`, ...params, size, offset);
  return { items, total, page: pg, pageSize: size };
}));

productsRouter.get('/:id', requirePerm('products', 'r'), wrap((req) => {
  const p = get<Row>('SELECT * FROM products WHERE id = ?', String(req.params.id));
  if (!p) throw notFound();
  const variants = all(`SELECT ${STOCK_SELECT} ${STOCK_FROM} WHERE v.product_id = ? AND v.active = 1 ORDER BY v.label`, p.id);
  return { ...p, variant_attributes: JSON.parse(p.variant_attributes), variants };
}));

function parseProduct(b: Record<string, unknown>) {
  const kind = oneOf(b, 'kind', ['PRODUTO', 'SERVICO'] as const, 'PRODUTO');
  const hasVariants = !!b.hasVariants && kind === 'PRODUTO';
  const attrs = (Array.isArray(b.variantAttributes) ? b.variantAttributes : []).map((a) => String(a).trim()).filter(Boolean).slice(0, 4);
  const variants = arr(b, 'variants').map((v) => {
    const attributes: Record<string, string> = {};
    if (v.attributes && typeof v.attributes === 'object') for (const [k, val] of Object.entries(v.attributes as Record<string, unknown>)) if (String(val).trim()) attributes[k] = String(val).trim();
    return {
      id: str(v, 'id', { max: 60 }),
      sku: str(v, 'sku', { max: 40 }),
      barcode: str(v, 'barcode', { max: 40 }),
      attributes,
      label: str(v, 'label', { max: 80 }) ?? Object.values(attributes).join(' / '),
      cost: num(v, 'costCents', { int: true, min: 0, max: 10_000_000_000 }),
      price: num(v, 'priceCents', { int: true, min: 0, max: 10_000_000_000 }),
      minStock: num(v, 'minStock', { min: 0 }),
      initialStock: num(v, 'initialStock', { min: 0, max: 1_000_000 }),
    };
  });
  if (!variants.length) throw bad('Informe preço e custo do item.');
  if (!hasVariants && variants.length > 1) throw bad('Produto sem grade aceita apenas um item.');
  if (hasVariants && variants.some((v) => !v.label)) throw bad('Preencha os atributos de cada variação.');
  return {
    name: str(b, 'name', { required: true, max: 200 })!, kind, categoryId: str(b, 'categoryId', { max: 60 }), brand: str(b, 'brand', { max: 80 }),
    unit: str(b, 'unit', { max: 10 }) ?? 'un', description: str(b, 'description', { max: 2000 }), warrantyDays: num(b, 'warrantyDays', { int: true, min: 0, max: 3650 }),
    trackStock: kind === 'PRODUTO' && b.trackStock !== false, hasVariants, attrs, variants,
  };
}

productsRouter.post('/', requirePerm('products', 'w'), wrap((req, res) => {
  const p = parseProduct(asObj(req.body));
  const id = tx(() => {
    const pid = uid();
    const t = now();
    run(`INSERT INTO products(id, name, kind, category_id, brand, unit, description, warranty_days, track_stock, has_variants, variant_attributes, active, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
      pid, p.name, p.kind, p.categoryId, p.brand, p.unit, p.description, p.warrantyDays, p.trackStock ? 1 : 0, p.hasVariants ? 1 : 0, JSON.stringify(p.attrs), t, t);
    for (const v of p.variants) {
      const vid = uid();
      run(`INSERT INTO variants(id, product_id, sku, barcode, label, attributes, cost_cents, price_cents, min_stock, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`,
        vid, pid, v.sku ?? sku(), v.barcode, v.label, JSON.stringify(v.attributes), v.cost, v.price, v.minStock, t, t);
      if (p.trackStock && v.initialStock > 0) {
        applyMovement({ variantId: vid, type: 'SALDO_INICIAL', qty: v.initialStock, unitCostCents: v.cost, userId: req.user!.id, note: 'Saldo inicial', refType: 'AJUSTE' });
      }
    }
    audit(req.user, 'create', 'products', pid, p.name);
    return pid;
  });
  res.status(201);
  return { id };
}));

productsRouter.patch('/:id', requirePerm('products', 'w'), wrap((req) => {
  const id = String(req.params.id);
  if (!get('SELECT 1 AS x FROM products WHERE id = ?', id)) throw notFound();
  const p = parseProduct(asObj(req.body));
  tx(() => {
    const t = now();
    run(`UPDATE products SET name=?, kind=?, category_id=?, brand=?, unit=?, description=?, warranty_days=?, track_stock=?, has_variants=?, variant_attributes=?, updated_at=? WHERE id=?`,
      p.name, p.kind, p.categoryId, p.brand, p.unit, p.description, p.warrantyDays, p.trackStock ? 1 : 0, p.hasVariants ? 1 : 0, JSON.stringify(p.attrs), t, id);
    const keep = new Set<string>();
    for (const v of p.variants) {
      if (v.id && get('SELECT 1 AS x FROM variants WHERE id = ? AND product_id = ?', v.id, id)) {
        keep.add(v.id);
        run(`UPDATE variants SET sku=COALESCE(?, sku), barcode=?, label=?, attributes=?, cost_cents=?, price_cents=?, min_stock=?, active=1, updated_at=? WHERE id=?`,
          v.sku, v.barcode, v.label, JSON.stringify(v.attributes), v.cost, v.price, v.minStock, t, v.id);
      } else {
        const vid = uid();
        keep.add(vid);
        run(`INSERT INTO variants(id, product_id, sku, barcode, label, attributes, cost_cents, price_cents, min_stock, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`,
          vid, id, v.sku ?? sku(), v.barcode, v.label, JSON.stringify(v.attributes), v.cost, v.price, v.minStock, t, t);
        if (p.trackStock && v.initialStock > 0) applyMovement({ variantId: vid, type: 'SALDO_INICIAL', qty: v.initialStock, unitCostCents: v.cost, userId: req.user!.id, note: 'Saldo inicial', refType: 'AJUSTE' });
      }
    }
    for (const old of all<Row>('SELECT v.id, v.label, COALESCE(l.on_hand,0) AS on_hand, COALESCE(l.reserved,0) AS reserved FROM variants v LEFT JOIN stock_levels l ON l.variant_id=v.id WHERE v.product_id=? AND v.active=1', id)) {
      if (keep.has(old.id)) continue;
      if (old.on_hand !== 0 || old.reserved !== 0) throw conflict(`A variação "${old.label || 'padrão'}" tem estoque; zere antes de remover.`);
      run('UPDATE variants SET active = 0, updated_at = ? WHERE id = ?', t, old.id);
    }
    audit(req.user, 'update', 'products', id, p.name);
  });
  return { id };
}));

productsRouter.delete('/:id', requirePerm('products', 'w'), wrap((req) => {
  const id = String(req.params.id);
  const stock = get<{ s: number }>('SELECT COALESCE(SUM(l.on_hand + l.reserved), 0) AS s FROM stock_levels l JOIN variants v ON v.id = l.variant_id WHERE v.product_id = ?', id)!.s;
  if (stock !== 0) throw conflict('Produto com estoque; zere o saldo antes de desativar.');
  tx(() => {
    run('UPDATE products SET active = 0, updated_at = ? WHERE id = ?', now(), id);
    run('UPDATE variants SET active = 0, updated_at = ? WHERE product_id = ?', now(), id);
  });
  audit(req.user, 'delete', 'products', id);
  return { ok: true };
}));

// ---------- estoque ----------
export const stockRouter = Router();
stockRouter.use(requirePerm('stock', 'r'));

stockRouter.get('/', wrap((req) => {
  const { page: pg, size, offset } = page(req);
  const where = ["p.kind = 'PRODUTO'", 'p.track_stock = 1', 'v.active = 1', 'p.active = 1'];
  const params: (string | number)[] = [];
  const q = qstr(req, 'search').trim();
  if (q) { where.push(`(p.name LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\' OR v.barcode = ? OR v.label LIKE ? ESCAPE '\\')`); params.push(likeParam(q), likeParam(q), q, likeParam(q)); }
  if (qstr(req, 'category')) { where.push('p.category_id = ?'); params.push(qstr(req, 'category')); }
  if (qstr(req, 'low') === '1') where.push('(COALESCE(l.on_hand,0) - COALESCE(l.reserved,0)) <= v.min_stock AND v.min_stock > 0');
  if (qstr(req, 'zero') === '1') where.push('COALESCE(l.on_hand,0) <= 0');
  const w = 'WHERE ' + where.join(' AND ');
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n ${STOCK_FROM} ${w}`, ...params)!.n;
  const items = all(`SELECT ${STOCK_SELECT} ${STOCK_FROM} ${w} ORDER BY p.name, v.label LIMIT ? OFFSET ?`, ...params, size, offset);
  const sum = get<Row>(
    `SELECT COALESCE(SUM(COALESCE(l.on_hand,0) * v.cost_cents),0) AS cost_value, COALESCE(SUM(COALESCE(l.on_hand,0) * v.price_cents),0) AS sale_value,
            COALESCE(SUM(CASE WHEN (COALESCE(l.on_hand,0)-COALESCE(l.reserved,0)) <= v.min_stock AND v.min_stock > 0 THEN 1 ELSE 0 END),0) AS low_count
     ${STOCK_FROM} WHERE p.kind='PRODUTO' AND p.track_stock=1 AND v.active=1 AND p.active=1`)!;
  return { items, total, page: pg, pageSize: size, summary: sum };
}));

stockRouter.get('/movements', wrap((req) => {
  const { page: pg, size, offset } = page(req);
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (qstr(req, 'variantId')) { where.push('m.variant_id = ?'); params.push(qstr(req, 'variantId')); }
  if (qstr(req, 'type')) { where.push('m.type = ?'); params.push(qstr(req, 'type')); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM stock_movements m ${w}`, ...params)!.n;
  const items = all(
    `SELECT m.*, p.name, v.label, v.sku, u.name AS user_name FROM stock_movements m JOIN variants v ON v.id = m.variant_id
     JOIN products p ON p.id = v.product_id LEFT JOIN users u ON u.id = m.user_id ${w} ORDER BY m.created_at DESC LIMIT ? OFFSET ?`, ...params, size, offset);
  return { items, total, page: pg, pageSize: size };
}));

stockRouter.post('/adjust', requirePerm('stock', 'w'), wrap((req) => {
  const b = asObj(req.body);
  const variantId = str(b, 'variantId', { required: true })!;
  tx(() => adjustStock(variantId, oneOf(b, 'mode', ['DELTA', 'CONTAGEM'] as const), num(b, 'value', { required: true, min: -1_000_000, max: 1_000_000 }), str(b, 'reason', { required: true, max: 200 })!, req.user!.id));
  audit(req.user, 'adjust', 'stock', variantId, String(b.reason));
  return { ok: true };
}));
