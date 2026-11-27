import { useEffect, useState } from 'react';
import { Plus, Trash2, Wand2 } from 'lucide-react';
import { DEL, GET, POST, api, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { brl, fmtQty } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, NumInput, PageHead, Pager, SearchInput, StatusBadge, useConfirm, type Col } from '../ui/kit';
import { newKey } from '../ui/forms';

interface VRow { id?: string; key: string; attributes: Record<string, string>; label: string; sku: string; barcode: string; costCents: number; priceCents: number; minStock: number; initialStock: number }
const blankV = (): VRow => ({ key: newKey(), attributes: {}, label: '', sku: '', barcode: '', costCents: 0, priceCents: 0, minStock: 0, initialStock: 0 });
const labelOf = (a: Record<string, string>) => Object.values(a).filter(Boolean).join(' / ');

export default function Products() {
  const { can } = useApp();
  const canWrite = can('products', 'w');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, kind, category]);
  const { data, error, loading, reload } = useFetch<Paged>(`/products${qs({ search: q, kind, category, page, pageSize: 25 })}`);
  const { data: cats, reload: reloadCats } = useFetch<Paged>('/categories?pageSize=200');

  const cols: Col<Row>[] = [
    { key: 'name', header: 'Produto / serviço', render: (r) => <div><strong>{r.name}</strong>{r.brand ? <span className="hint"> · {r.brand}</span> : null}{r.has_variants ? <div className="hint">{r.variants_count} variações</div> : null}</div> },
    { key: 'category_name', header: 'Categoria', render: (r) => r.category_name ?? '—' },
    { key: 'kind', header: 'Tipo', render: (r) => <span className="badge">{r.kind === 'SERVICO' ? 'Serviço' : 'Produto'}</span> },
    { key: 'price', header: 'Preço', align: 'r', render: (r) => (r.price_min === r.price_max ? brl(r.price_min) : `${brl(r.price_min)} – ${brl(r.price_max)}`) },
    { key: 'stock', header: 'Estoque', align: 'r', render: (r) => (r.kind === 'SERVICO' ? '—' : <span>{fmtQty(r.on_hand)} {r.unit}{r.reserved > 0 ? <span className="hint"> ({fmtQty(r.reserved)} reserv.)</span> : null}</span>) },
    { key: 'active', header: '', render: (r) => (r.active ? null : <StatusBadge status="CANCELADO" label="Inativo" />) },
  ];

  return (
    <div>
      <PageHead title="Produtos e serviços" sub="Catálogo com variações (tamanho, cor…), preços e custos.">
        {canWrite && <Btn variant="primary" onClick={() => setEditing('new')}><Plus size={15} /> Novo item</Btn>}
      </PageHead>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por nome, marca, SKU ou código de barras…" />
        <select className="select" style={{ width: 'auto' }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tipo"><option value="">Tipo: todos</option><option value="PRODUTO">Produtos</option><option value="SERVICO">Serviços</option></select>
        <select className="select" style={{ width: 'auto' }} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria"><option value="">Categoria: todas</option>{cats?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={data?.items ?? []} onRowClick={(r) => setEditing(r.id)} empty="Nenhum produto cadastrado." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
      {editing && <ProductForm id={editing === 'new' ? null : editing} cats={cats?.items ?? []} canWrite={canWrite} onCats={reloadCats} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
    </div>
  );
}

function ProductForm({ id, cats, canWrite, onClose, onSaved, onCats }: { id: string | null; cats: Row[]; canWrite: boolean; onClose: () => void; onSaved: () => void; onCats: () => void }) {
  const { variantAttributes } = useApp();
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const [loaded, setLoaded] = useState(!id);
  const [p, setP] = useState({ name: '', kind: 'PRODUTO', categoryId: '', brand: '', unit: 'un', description: '', warrantyDays: 0, trackStock: true, hasVariants: false, attrs: variantAttributes.slice(0, 2) as string[] });
  const [vs, setVs] = useState<VRow[]>([blankV()]);
  const [grid, setGrid] = useState<Record<string, string>>({});
  const [bulk, setBulk] = useState({ cost: 0, price: 0, stock: 0, min: 0 });

  useEffect(() => {
    if (!id) return;
    GET<Row>(`/products/${id}`).then((d) => {
      setP({ name: d.name, kind: d.kind, categoryId: d.category_id ?? '', brand: d.brand ?? '', unit: d.unit, description: d.description ?? '', warrantyDays: d.warranty_days, trackStock: !!d.track_stock, hasVariants: !!d.has_variants, attrs: d.variant_attributes });
      setVs(d.variants.map((v: Row) => ({ id: v.variant_id, key: newKey(), attributes: JSON.parse(v.attributes || '{}'), label: v.label, sku: v.sku, barcode: v.barcode ?? '', costCents: v.cost_cents, priceCents: v.price_cents, minStock: v.min_stock, initialStock: 0 })));
      setLoaded(true);
    }).catch(() => onClose());
  }, [id, onClose]);

  const setV = (key: string, patch: Partial<VRow>) => setVs((x) => x.map((v) => (v.key === key ? { ...v, ...patch } : v)));
  const generate = () => {
    const lists = p.attrs.map((a) => (grid[a] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
    if (lists.some((l) => !l.length)) return;
    let combos: Record<string, string>[] = [{}];
    p.attrs.forEach((a, i) => { combos = combos.flatMap((c) => lists[i].map((val) => ({ ...c, [a]: val }))); });
    const existing = new Set(vs.map((v) => labelOf(v.attributes)));
    const fresh = combos.filter((c) => !existing.has(labelOf(c))).map((attributes) => ({ ...blankV(), attributes, label: labelOf(attributes), costCents: bulk.cost, priceCents: bulk.price, minStock: bulk.min, initialStock: bulk.stock }));
    setVs((x) => [...x.filter((v) => v.id || v.label || v.priceCents), ...fresh]);
  };
  const [newCat, setNewCat] = useState<string | null>(null);
  const addCategory = async () => {
    if (newCat === null) { setNewCat(''); return; }
    if (!newCat.trim()) { setNewCat(null); return; }
    const c = await run(() => POST<Row>('/categories', { name: newCat.trim() }));
    if (c) { onCats(); setP((s) => ({ ...s, categoryId: c.id })); setNewCat(null); }
  };

  const valid = p.name.trim() && vs.length > 0 && vs.every((v) => (p.hasVariants ? labelOf(v.attributes) : true) && v.priceCents >= 0);
  const save = async () => {
    const body = {
      ...p, categoryId: p.categoryId || null, trackStock: p.kind === 'PRODUTO' && p.trackStock, variantAttributes: p.hasVariants ? p.attrs : [],
      variants: vs.map((v) => ({ id: v.id, sku: v.sku || undefined, barcode: v.barcode || undefined, attributes: p.hasVariants ? v.attributes : {}, label: p.hasVariants ? labelOf(v.attributes) : '', costCents: v.costCents, priceCents: v.priceCents, minStock: v.minStock, initialStock: v.initialStock })),
    };
    const r = await run(() => (id ? api('PATCH', `/products/${id}`, body) : POST('/products', body)), 'Produto salvo.');
    if (r) onSaved();
  };
  const remove = async () => {
    if (!(await confirm(`Desativar "${p.name}"? Só é possível com estoque zerado.`, { danger: true, confirm: 'Desativar' }))) return;
    if (await run(() => DEL(`/products/${id}`), 'Produto desativado.')) onSaved();
  };

  if (!loaded) return <Modal title="Carregando…" onClose={onClose}><Loading /></Modal>;
  const isService = p.kind === 'SERVICO';
  return (
    <Modal
      title={id ? `Editar: ${p.name}` : 'Novo produto ou serviço'} onClose={onClose} size="xl"
      footer={<>
        {id && canWrite && <Btn variant="danger" onClick={remove} style={{ marginRight: 'auto' }}><Trash2 size={14} /> Desativar</Btn>}
        <Btn onClick={onClose}>Cancelar</Btn>
        {canWrite && <Btn variant="primary" loading={busy} disabled={!valid} onClick={save}>Salvar</Btn>}
      </>}
    >
      <div className="grid-form">
        <Field label="Nome *" className="span-2"><input className="input" autoFocus value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        <Field label="Tipo"><select className="select" value={p.kind} disabled={!!id} onChange={(e) => setP({ ...p, kind: e.target.value, hasVariants: false })}><option value="PRODUTO">Produto (com estoque)</option><option value="SERVICO">Serviço</option></select></Field>
        <Field label="Categoria"><div style={{ display: 'flex', gap: 6 }}>{newCat !== null ? <input className="input" autoFocus placeholder="Nome da categoria" value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addCategory(); } }} /> : <select className="select" value={p.categoryId} onChange={(e) => setP({ ...p, categoryId: e.target.value })}><option value="">—</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}<Btn icon aria-label="Nova categoria" onClick={addCategory}>{newCat !== null ? 'OK' : <Plus size={14} />}</Btn></div></Field>
        <Field label="Marca"><input className="input" value={p.brand} onChange={(e) => setP({ ...p, brand: e.target.value })} /></Field>
        <Field label="Unidade"><input className="input" value={p.unit} maxLength={10} onChange={(e) => setP({ ...p, unit: e.target.value })} /></Field>
        <Field label="Garantia (dias)"><NumInput value={p.warrantyDays} onChange={(n) => setP({ ...p, warrantyDays: n || 0 })} /></Field>
        {!isService && <Field label="Controle de estoque"><label style={{ display: 'flex', gap: 8, alignItems: 'center', height: 34 }}><input type="checkbox" checked={p.trackStock} onChange={(e) => setP({ ...p, trackStock: e.target.checked })} /> Controlar saldo</label></Field>}
        {!isService && <Field label="Grade de variações"><label style={{ display: 'flex', gap: 8, alignItems: 'center', height: 34 }}><input type="checkbox" checked={p.hasVariants} disabled={!!id} onChange={(e) => { setP({ ...p, hasVariants: e.target.checked }); setVs([blankV()]); }} /> Tem tamanho/cor/etc.</label></Field>}
        <Field label="Descrição" className="span-3"><textarea className="textarea" value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></Field>

        <div className="group-title">{p.hasVariants ? 'Variações' : 'Preço e estoque'}</div>
        {p.hasVariants && !id && (
          <div className="span-3 card card-pad" style={{ background: 'var(--surface-2)' }}>
            <div className="label">Gerar grade (separe os valores por vírgula)</div>
            <div className="grid-form" style={{ gridTemplateColumns: `repeat(${Math.max(p.attrs.length, 1)}, 1fr)` }}>
              {p.attrs.map((a, i) => (
                <Field key={i} label={a}><input className="input" placeholder={i === 0 ? 'P, M, G' : 'Preta, Branca'} value={grid[a] ?? ''} onChange={(e) => setGrid({ ...grid, [a]: e.target.value })} /></Field>
              ))}
            </div>
            <div className="grid-form" style={{ gridTemplateColumns: 'repeat(5, 1fr)', marginTop: 10, alignItems: 'end' }}>
              <Field label="Custo"><MoneyInput value={bulk.cost} onChange={(c) => setBulk({ ...bulk, cost: c })} /></Field>
              <Field label="Preço"><MoneyInput value={bulk.price} onChange={(c) => setBulk({ ...bulk, price: c })} /></Field>
              <Field label="Estoque inicial"><NumInput value={bulk.stock} onChange={(n) => setBulk({ ...bulk, stock: n || 0 })} /></Field>
              <Field label="Mínimo"><NumInput value={bulk.min} onChange={(n) => setBulk({ ...bulk, min: n || 0 })} /></Field>
              <Btn onClick={generate}><Wand2 size={14} /> Gerar</Btn>
            </div>
            <div className="hint">Nomes dos atributos: <input className="input" style={{ width: 280, height: 26, display: 'inline-block' }} value={p.attrs.join(', ')} onChange={(e) => setP({ ...p, attrs: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3) })} /></div>
          </div>
        )}
        <div className="span-3 table-wrap">
          <table className="table">
            <thead><tr>{p.hasVariants && <th>Variação</th>}<th>SKU</th><th>Cód. barras</th><th className="r">Custo</th><th className="r">Preço</th>{!isService && <><th className="r">Mínimo</th>{!id || vs.some((v) => !v.id) ? <th className="r">Est. inicial</th> : null}</>}<th style={{ width: 36 }} /></tr></thead>
            <tbody>
              {vs.map((v) => (
                <tr key={v.key}>
                  {p.hasVariants && <td>{p.attrs.map((a) => <input key={a} className="input" style={{ width: 90, marginRight: 4 }} placeholder={a} value={v.attributes[a] ?? ''} onChange={(e) => { const attributes = { ...v.attributes, [a]: e.target.value }; setV(v.key, { attributes, label: labelOf(attributes) }); }} />)}</td>}
                  <td><input className="input mono" style={{ width: 130 }} placeholder="Automático" value={v.sku} onChange={(e) => setV(v.key, { sku: e.target.value })} /></td>
                  <td><input className="input mono" style={{ width: 140 }} value={v.barcode} onChange={(e) => setV(v.key, { barcode: e.target.value })} /></td>
                  <td><MoneyInput value={v.costCents} onChange={(c) => setV(v.key, { costCents: c })} /></td>
                  <td><MoneyInput value={v.priceCents} onChange={(c) => setV(v.key, { priceCents: c })} /></td>
                  {!isService && <td><NumInput value={v.minStock} onChange={(n) => setV(v.key, { minStock: n || 0 })} /></td>}
                  {!isService && (!id || vs.some((x) => !x.id)) && <td>{v.id ? <span className="hint">—</span> : <NumInput value={v.initialStock} onChange={(n) => setV(v.key, { initialStock: n || 0 })} />}</td>}
                  <td>{(p.hasVariants && vs.length > 1) && <Btn variant="ghost" small icon aria-label="Remover variação" onClick={() => setVs(vs.filter((x) => x.key !== v.key))}><Trash2 size={14} /></Btn>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.hasVariants && <Btn small style={{ marginTop: 8 }} onClick={() => setVs([...vs, blankV()])}><Plus size={13} /> Adicionar variação</Btn>}
        </div>
      </div>
    </Modal>
  );
}
