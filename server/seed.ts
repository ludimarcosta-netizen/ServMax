import { Router } from 'express';
import { conflict, get, now, run, today, tx, uid, type Row } from './db';
import { requirePerm, wrap } from './http';
import type { AuthUser } from './http';
import { audit } from './audit';
import { normalizeItems } from './services/docs';
import { addDays } from './services/finance';
import { createPurchase, receivePurchase } from './services/purchases';
import { concludeSale, createSale } from './services/sales';
import { createConditional } from './services/conditionals';
import { createQuote, transitionQuote } from './services/quotes';
import { createWorkOrder, transitionWorkOrder } from './services/workorders';

const ins = (table: string, row: Record<string, string | number | null>): string => {
  const id = uid();
  const t = now();
  const data = { id, ...row, created_at: t, updated_at: t };
  run(`INSERT INTO ${table}(${Object.keys(data).join(',')}) VALUES (${Object.keys(data).map(() => '?').join(',')})`, ...Object.values(data));
  return id;
};

interface P { name: string; kind?: string; cat: string; brand?: string; unit?: string; variants: { label?: string; attrs?: Record<string, string>; cost: number; price: number; min?: number; stock?: number }[]; attrs?: string[] }

const PRODUCTS: P[] = [
  { name: 'Camiseta Básica Algodão', cat: 'Moda', brand: 'Urban', attrs: ['Tamanho', 'Cor'], variants: ['P', 'M', 'G'].flatMap((t) => ['Preta', 'Branca'].map((c) => ({ attrs: { Tamanho: t, Cor: c }, cost: 2200, price: 5990, min: 3, stock: 8 }))) },
  { name: 'Calça Jeans Slim', cat: 'Moda', brand: 'Denim Co', attrs: ['Tamanho', 'Cor'], variants: ['38', '40', '42'].map((t) => ({ attrs: { Tamanho: t, Cor: 'Azul' }, cost: 6500, price: 17990, min: 2, stock: 5 })) },
  { name: 'Vestido Midi Floral', cat: 'Moda', brand: 'Flor & Cia', attrs: ['Tamanho', 'Cor'], variants: ['P', 'M'].map((t) => ({ attrs: { Tamanho: t, Cor: 'Floral' }, cost: 5800, price: 15990, min: 2, stock: 4 })) },
  { name: 'Tela LCD Smartphone', cat: 'Peças', brand: 'Genérica', variants: [{ cost: 12000, price: 22000, min: 2, stock: 6 }] },
  { name: 'Bateria Notebook', cat: 'Peças', brand: 'Genérica', variants: [{ cost: 9000, price: 17000, min: 2, stock: 4 }] },
  { name: 'Cabo de Cobre 2,5mm (m)', cat: 'Materiais', unit: 'm', variants: [{ cost: 220, price: 450, min: 100, stock: 500 }] },
  { name: 'Cimento CP-II 50kg', cat: 'Materiais', unit: 'sc', variants: [{ cost: 3400, price: 4900, min: 20, stock: 120 }] },
  { name: 'Tijolo Cerâmico 8 furos', cat: 'Materiais', unit: 'un', variants: [{ cost: 75, price: 130, min: 500, stock: 4000 }] },
  { name: 'Mão de obra — hora técnica', kind: 'SERVICO', cat: 'Serviços', unit: 'h', variants: [{ cost: 0, price: 9000 }] },
  { name: 'Diagnóstico e orçamento', kind: 'SERVICO', cat: 'Serviços', unit: 'un', variants: [{ cost: 0, price: 6000 }] },
];

export function seedDemo(user: AuthUser): void {
  tx(() => {
    if (get('SELECT 1 AS x FROM products LIMIT 1') || get('SELECT 1 AS x FROM customers LIMIT 1')) throw conflict('O sistema já tem dados; a carga de demonstração só roda em base vazia.');
    const cats = new Map<string, string>();
    for (const c of ['Moda', 'Peças', 'Materiais', 'Serviços']) cats.set(c, ins('categories', { name: c, active: 1 }));
    const sup = ins('suppliers', { name: 'Distribuidora Central Ltda', trade_name: 'Central', document: '12.345.678/0001-90', contact_name: 'Marcos', phone: '(62) 3333-0000', city: 'Goiânia', state: 'GO', active: 1 });
    const seller = ins('employees', { name: 'Ana Souza', job_title: 'Vendedora', department: 'Comercial', salary_cents: 220000, commission_pct: 3, is_seller: 1, is_technician: 0, hire_date: '2024-03-01', active: 1 });
    const tech = ins('employees', { name: 'Carlos Lima', job_title: 'Técnico', department: 'Oficina', salary_cents: 280000, commission_pct: 5, is_seller: 0, is_technician: 1, hire_date: '2023-08-15', active: 1 });
    ins('employees', { name: 'Marta Rocha', job_title: 'Gerente', department: 'Administração', salary_cents: 450000, commission_pct: 0, is_seller: 1, is_technician: 0, hire_date: '2022-01-10', active: 1 });
    const custs = [
      ['Maria Oliveira', 'PF', '111.222.333-44', '(62) 99999-1111', 100000], ['João Pereira', 'PF', '222.333.444-55', '(62) 99999-2222', 0],
      ['Construtora Horizonte Ltda', 'PJ', '98.765.432/0001-10', '(62) 3222-3333', 500000], ['Padaria Pão Quente ME', 'PJ', '11.222.333/0001-44', '(62) 3555-6666', 0],
    ].map(([name, kind, doc, phone, credit]) => ins('customers', { kind: kind as string, name: name as string, document: doc as string, phone: phone as string, whatsapp: phone as string, city: 'Goiânia', state: 'GO', credit_limit_cents: credit as number, active: 1 }));

    const variantIds = new Map<string, string[]>();
    for (const p of PRODUCTS) {
      const pid = ins('products', {
        name: p.name, kind: p.kind ?? 'PRODUTO', category_id: cats.get(p.cat)!, brand: p.brand ?? null, unit: p.unit ?? 'un', warranty_days: p.kind === 'SERVICO' ? 90 : 0,
        track_stock: p.kind === 'SERVICO' ? 0 : 1, has_variants: p.attrs ? 1 : 0, variant_attributes: JSON.stringify(p.attrs ?? []), active: 1,
      });
      const ids: string[] = [];
      p.variants.forEach((v, i) => {
        const label = v.attrs ? Object.values(v.attrs).join(' / ') : '';
        ids.push(ins('variants', {
          product_id: pid, sku: `DEMO-${p.name.slice(0, 3).toUpperCase()}-${i + 1}-${Math.floor(Math.random() * 9000 + 1000)}`, barcode: null, label, attributes: JSON.stringify(v.attrs ?? {}),
          cost_cents: v.cost, price_cents: v.price, min_stock: v.min ?? 0, active: 1,
        }));
      });
      variantIds.set(p.name, ids);
    }
    const v0 = (name: string, i = 0) => variantIds.get(name)![i];

    // estoque inicial via compra recebida (gera contas a pagar e custo médio reais)
    const items = PRODUCTS.filter((p) => p.kind !== 'SERVICO').flatMap((p) => p.variants.map((v, i) => ({ variantId: variantIds.get(p.name)![i], qty: v.stock ?? 0, unitPriceCents: v.cost })));
    const purchase = createPurchase({ supplierId: sup, invoiceNumber: '1001', freightCents: 0, discountCents: 0, items: normalizeItems({ items }, 'items', { purchase: true }) }, user);
    receivePurchase(purchase, { installments: 2, firstDue: addDays(today(), 15) }, user);

    // venda concluída
    const s1 = createSale({ customerId: custs[0], sellerId: seller, discountCents: 0, items: normalizeItems({ items: [{ variantId: v0('Camiseta Básica Algodão', 1), qty: 2 }, { variantId: v0('Vestido Midi Floral'), qty: 1 }] }) }, user);
    concludeSale(s1, [{ method: 'PIX', amountCents: get<Row>('SELECT total_cents FROM sales WHERE id=?', s1)!.total_cents }], user);
    // condicional
    createConditional({ customerId: custs[1], sellerId: seller, dueDate: addDays(today(), 3), items: normalizeItems({ items: [{ variantId: v0('Calça Jeans Slim', 1), qty: 1 }, { variantId: v0('Calça Jeans Slim', 2), qty: 1 }] }) }, user);
    // orçamento enviado
    const q = createQuote({ kind: 'OBRA', customerId: custs[2], title: 'Reforma de fachada', description: 'Reboco, pintura e instalação elétrica', discountCents: 0, items: normalizeItems({ items: [{ variantId: v0('Cimento CP-II 50kg'), qty: 30 }, { variantId: v0('Mão de obra — hora técnica'), qty: 80 }] }) }, user);
    transitionQuote(q, 'ENVIADO', user);
    // OS em execução
    const wo = createWorkOrder({
      customerId: custs[3], technicianId: tech, priority: 'ALTA', equipment: 'Notebook', brand: 'Dell', model: 'Inspiron 15', problem: 'Não liga; bateria não carrega.', discountCents: 0,
      promisedDate: addDays(today(), 2), items: normalizeItems({ items: [{ variantId: v0('Bateria Notebook'), qty: 1, kind: 'PECA' }, { variantId: v0('Mão de obra — hora técnica'), qty: 1 }] }),
    }, user);
    transitionWorkOrder(wo, 'EM_ANALISE', user);
    ins('appointments', { title: 'Entrega de notebook', kind: 'ENTREGA', date: addDays(today(), 2), start_time: '10:00', employee_id: tech, customer_id: custs[3], status: 'AGENDADO' });
    audit(user, 'seed', 'system', null, 'Carga de demonstração');
  });
}

export const seedRouter = Router();
seedRouter.post('/seed-demo', requirePerm('settings', 'w'), wrap((req) => { seedDemo(req.user!); return { ok: true }; }));
