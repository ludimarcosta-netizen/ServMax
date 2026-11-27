import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { DEL, GET, PATCH, POST, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { entityByKey, type EntityDef, type FieldDef } from '../../shared/entities';
import { PAYMENT_METHODS, brl, fmtDate, fmtQty, methodLabel, round3 } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, NumInput, PageHead, Pager, SearchInput, useConfirm, type Col } from './kit';

// ---------- seleção de registro (cliente, fornecedor, funcionário…) ----------
export function EntitySelect({ entity, value, onChange, placeholder = 'Buscar…', filter, disabled }: {
  entity: string; value: string | null | undefined; onChange: (id: string | null, row?: Row) => void; placeholder?: string; filter?: Record<string, string>; disabled?: boolean;
}) {
  const def = entityByKey(entity)!;
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const q = useDebounced(text, 250);
  const { data } = useFetch<Paged>(open ? `/${entity}${qs({ search: q, pageSize: 12, ...filter })}` : null);
  useEffect(() => {
    let alive = true;
    if (!value) { setLabel(''); return; }
    GET<Row>(`/${entity}/${value}`).then((r) => { if (alive) setLabel(String(r[def.titleField] ?? '')); }).catch(() => undefined);
    return () => { alive = false; };
  }, [value, entity, def.titleField]);
  return (
    <div style={{ position: 'relative' }}>
      <input
        className="input" disabled={disabled} placeholder={placeholder} value={open ? text : label}
        onFocus={() => { setText(''); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => setText(e.target.value)}
        aria-label={placeholder} role="combobox" aria-expanded={open}
      />
      {open && (
        <div className="card" style={{ position: 'absolute', zIndex: 40, left: 0, right: 0, top: 38, maxHeight: 260, overflowY: 'auto', boxShadow: 'var(--shadow)' }}>
          {value && <button className="nav-item" onMouseDown={() => { onChange(null); setLabel(''); }} style={{ color: 'var(--ink-3)' }}>— Limpar seleção</button>}
          {(data?.items ?? []).map((r) => (
            <button key={r.id} className="nav-item" onMouseDown={() => { onChange(r.id, r); setLabel(String(r[def.titleField])); setOpen(false); }}>
              <span>{String(r[def.titleField])}</span>
              {(r.document || r.phone) && <span style={{ color: 'var(--ink-4)', marginLeft: 'auto', fontSize: 12 }}>{r.document || r.phone}</span>}
            </button>
          ))}
          {data && !data.items.length && <div className="hint" style={{ padding: 10 }}>Nenhum resultado.</div>}
        </div>
      )}
    </div>
  );
}

// ---------- formulário gerado pela definição compartilhada ----------
function FieldInput({ f, v, set }: { f: FieldDef; v: unknown; set: (val: unknown) => void }) {
  switch (f.type) {
    case 'money': return <MoneyInput value={Number(v ?? 0)} onChange={set} />;
    case 'bool': return <label style={{ display: 'flex', gap: 8, alignItems: 'center', height: 34 }}><input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} /> Sim</label>;
    case 'longtext': return <textarea className="textarea" value={String(v ?? '')} onChange={(e) => set(e.target.value)} maxLength={f.max ?? 4000} />;
    case 'enum': return (
      <select className="select" value={String(v ?? '')} onChange={(e) => set(e.target.value)}>
        {!f.required && <option value="">—</option>}
        {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
    case 'ref': return <EntitySelect entity={f.ref!} value={(v as string) || null} onChange={(id) => set(id)} placeholder={f.label} />;
    case 'int': case 'number': return <NumInput value={Number(v ?? 0)} onChange={set} min={f.min ?? 0} step={f.type === 'int' ? 1 : 0.01} />;
    case 'date': return <input type="date" className="input" value={String(v ?? '')} onChange={(e) => set(e.target.value)} />;
    case 'time': return <input type="time" className="input" value={String(v ?? '')} onChange={(e) => set(e.target.value)} />;
    default: return <input className="input" type={f.type === 'email' ? 'email' : 'text'} inputMode={f.type === 'phone' ? 'tel' : undefined} value={String(v ?? '')} maxLength={f.max ?? 200} onChange={(e) => set(e.target.value)} />;
  }
}

export function EntityForm({ def, initial, onSaved, onCancel, canWrite }: { def: EntityDef; initial?: Row | null; onSaved: () => void; onCancel: () => void; canWrite: boolean }) {
  const [v, setV] = useState<Row>(() => {
    const o: Row = {};
    for (const f of def.fields) o[f.name] = initial?.[f.name] ?? f.default ?? (f.type === 'bool' ? false : '');
    return o;
  });
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const missing = def.fields.find((f) => f.required && (v[f.name] === '' || v[f.name] === null || v[f.name] === undefined));
  const groups = Array.from(new Set(def.fields.map((f) => f.group ?? '')));

  const save = async () => {
    const body: Row = {};
    for (const f of def.fields) body[f.name] = v[f.name] === '' ? null : v[f.name];
    const r = await run(() => (initial ? PATCH(`/${def.key}/${initial.id}`, body) : POST(`/${def.key}`, body)), initial ? 'Alterações salvas.' : `${def.label} cadastrado.`);
    if (r) onSaved();
  };
  const remove = async () => {
    if (!initial || !(await confirm(`Desativar "${initial[def.titleField]}"? O histórico é mantido.`, { danger: true, confirm: 'Desativar' }))) return;
    if (await run(() => DEL(`/${def.key}/${initial.id}`), 'Registro desativado.')) onSaved();
  };

  return (
    <Modal
      title={initial ? `${def.label}: ${initial[def.titleField]}` : `Novo(a) ${def.label.toLowerCase()}`} onClose={onCancel} size="lg"
      footer={<>
        {initial && canWrite && def.softDelete && <Btn variant="danger" onClick={remove} style={{ marginRight: 'auto' }}><Trash2 size={14} /> Desativar</Btn>}
        <Btn onClick={onCancel}>Cancelar</Btn>
        {canWrite && <Btn variant="primary" loading={busy} disabled={!!missing} onClick={save} title={missing ? `Preencha: ${missing.label}` : undefined}>Salvar</Btn>}
      </>}
    >
      <form className="grid-form" onSubmit={(e) => { e.preventDefault(); if (!missing && canWrite) void save(); }}>
        {groups.map((g) => (
          <FormGroup key={g} title={g}>
            {def.fields.filter((f) => (f.group ?? '') === g).map((f) => (
              <Field key={f.name} label={f.label + (f.required ? ' *' : '')} className={f.span === 3 ? 'span-3' : f.span === 2 ? 'span-2' : ''}>
                <FieldInput f={f} v={v[f.name]} set={(val) => setV((s) => ({ ...s, [f.name]: val }))} />
              </Field>
            ))}
          </FormGroup>
        ))}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
const FormGroup = ({ title, children }: { title: string; children: ReactNode }) => (<>{title && <div className="group-title">{title}</div>}{children}</>);

function cell(f: FieldDef, r: Row): ReactNode {
  const v = r[f.name];
  if (v === null || v === undefined || v === '') return '—';
  switch (f.type) {
    case 'money': return brl(v);
    case 'date': return fmtDate(v);
    case 'bool': return v ? 'Sim' : 'Não';
    case 'ref': return r[`${f.name}__label`] ?? '—';
    case 'enum': return f.options?.find((o) => o.value === v)?.label ?? v;
    case 'number': return `${v}${f.name.endsWith('pct') ? '%' : ''}`;
    default: return String(v);
  }
}

/** Listagem + cadastro completos para entidades simples (clientes, fornecedores, etc.). */
export function EntityPage({ entity, sub, extra, embedded }: { entity: string; sub?: string; extra?: ReactNode; embedded?: boolean }) {
  const def = entityByKey(entity)!;
  const { can } = useApp();
  const canWrite = can(def.resource, 'w');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const q = useDebounced(search, 300);
  const { data, error, loading, reload } = useFetch<Paged>(`/${entity}${qs({ search: q, page, pageSize: 25, ...filters })}`);
  useEffect(() => setPage(1), [q, filters]);
  const cols: Col<Row>[] = def.fields.filter((f) => f.list).map((f) => ({ key: f.name, header: f.label, render: (r) => cell(f, r), align: f.type === 'money' ? ('r' as const) : undefined }));

  return (
    <div>
      {!embedded && <PageHead title={def.plural} sub={sub}>{canWrite && <Btn variant="primary" onClick={() => setEditing('new')}><Plus size={15} /> Novo(a) {def.label.toLowerCase()}</Btn>}</PageHead>}
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder={`Buscar ${def.plural.toLowerCase()}…`} />
        {(def.filters ?? []).map((fn) => {
          const f = def.fields.find((x) => x.name === fn);
          if (!f || f.type !== 'enum') return null;
          return (
            <select key={fn} className="select" style={{ width: 'auto' }} value={filters[fn] ?? ''} onChange={(e) => setFilters((s) => ({ ...s, [fn]: e.target.value }))} aria-label={f.label}>
              <option value="">{f.label}: todos</option>
              {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          );
        })}
        {extra}
        {embedded && canWrite && <Btn variant="primary" onClick={() => setEditing('new')} style={{ marginLeft: 'auto' }}><Plus size={15} /> Novo(a)</Btn>}
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={data?.items ?? []} onRowClick={(r) => setEditing(r)} empty={search ? 'Nada encontrado para essa busca.' : `Nenhum registro em ${def.plural.toLowerCase()} ainda.`} />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
      {editing && <EntityForm def={def} initial={editing === 'new' ? null : editing} canWrite={canWrite} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
    </div>
  );
}

// ---------- itens de documento ----------
export interface LineItem {
  key: string; variantId?: string | null; description: string; kind: string; unit: string; qty: number;
  unitPriceCents: number; discountCents: number; available?: number; costCents?: number;
}
let seq = 0;
export const newKey = () => `k${++seq}`;
export const lineTotal = (i: LineItem) => Math.max(0, Math.round(i.qty * i.unitPriceCents) - i.discountCents);
export const linesSubtotal = (items: LineItem[]) => items.reduce((s, i) => s + lineTotal(i), 0);
export const linesPayload = (items: LineItem[]) => items.map((i) => ({
  variantId: i.variantId || undefined, description: i.variantId ? undefined : i.description, kind: i.kind, unit: i.unit, qty: i.qty, unitPriceCents: i.unitPriceCents, discountCents: i.discountCents,
}));
export const fromDocItems = (rows: Row[]): LineItem[] => rows.map((r) => ({
  key: newKey(), variantId: r.variant_id, description: r.description, kind: r.kind, unit: r.unit, qty: r.qty, unitPriceCents: r.unit_price_cents, discountCents: r.discount_cents,
}));
export const fromVariant = (v: Row, purchase = false, kind?: string): LineItem => ({
  key: newKey(), variantId: v.variant_id, description: v.label ? `${v.name} — ${v.label}` : v.name, kind: kind ?? (v.kind === 'SERVICO' ? 'SERVICO' : 'PRODUTO'), unit: v.unit, qty: 1,
  unitPriceCents: purchase ? v.cost_cents : v.price_cents, discountCents: 0, available: v.kind === 'SERVICO' || !v.track_stock ? undefined : v.available, costCents: v.cost_cents,
});

export function ItemPicker({ onPick, kind, placeholder = 'Buscar produto, SKU ou código de barras…', autoFocus }: { onPick: (v: Row) => void; kind?: 'PRODUTO' | 'SERVICO'; placeholder?: string; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const q = useDebounced(text, 200);
  const { data } = useFetch<Row[]>(open && q.length > 0 ? `/products/lookup${qs({ q, kind })}` : null);
  const ref = useRef<HTMLInputElement>(null);
  const pick = (v: Row) => { onPick(v); setText(''); setOpen(false); ref.current?.focus(); };
  return (
    <div style={{ position: 'relative', flex: 1 }}>
      <input
        ref={ref} className="input" autoFocus={autoFocus} placeholder={placeholder} value={text} aria-label={placeholder}
        onChange={(e) => { setText(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Enter' && data?.length) { e.preventDefault(); pick(data[0]); } if (e.key === 'Escape') setOpen(false); }}
      />
      {open && q && data && (
        <div className="card" style={{ position: 'absolute', zIndex: 40, left: 0, right: 0, top: 38, maxHeight: 320, overflowY: 'auto', boxShadow: 'var(--shadow)' }}>
          {data.length === 0 && <div className="hint" style={{ padding: 10 }}>Nenhum item encontrado.</div>}
          {data.map((v) => (
            <button key={v.variant_id} className="nav-item" onMouseDown={() => pick(v)} style={{ justifyContent: 'space-between' }}>
              <span>{v.name}{v.label ? <span style={{ color: 'var(--ink-3)' }}> · {v.label}</span> : null}<span className="mono" style={{ color: 'var(--ink-4)', marginLeft: 8 }}>{v.sku}</span></span>
              <span className="num" style={{ fontSize: 12.5 }}>
                {brl(v.price_cents)}
                {v.kind !== 'SERVICO' && v.track_stock ? <span style={{ color: v.available > 0 ? 'var(--ink-3)' : 'var(--red)', marginLeft: 10 }}>{fmtQty(v.available)} {v.unit}</span> : null}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function LineItems({ items, onChange, purchase, stockOnly, freeKinds, readOnly, pickerKind }: {
  items: LineItem[]; onChange: (i: LineItem[]) => void; purchase?: boolean; stockOnly?: boolean; freeKinds?: { value: string; label: string }[]; readOnly?: boolean; pickerKind?: 'PRODUTO' | 'SERVICO';
}) {
  const set = (key: string, patch: Partial<LineItem>) => onChange(items.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const add = (v: Row) => {
    const ex = items.find((i) => i.variantId === v.variant_id && !purchase);
    if (ex) set(ex.key, { qty: round3(ex.qty + 1) });
    else onChange([...items, fromVariant(v, purchase)]);
  };
  const [freeOpen, setFreeOpen] = useState(false);
  return (
    <div>
      {!readOnly && (
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <ItemPicker onPick={add} kind={pickerKind} />
          {!stockOnly && <Btn onClick={() => setFreeOpen(true)}><Plus size={14} /> Item avulso</Btn>}
        </div>
      )}
      {items.length === 0 ? <div className="empty" style={{ padding: 20 }}>Nenhum item adicionado.</div> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Descrição</th><th className="r" style={{ width: 90 }}>Qtd</th><th className="r" style={{ width: 120 }}>{purchase ? 'Custo un.' : 'Preço un.'}</th><th className="r" style={{ width: 110 }}>Desconto</th><th className="r" style={{ width: 110 }}>Total</th>{!readOnly && <th style={{ width: 36 }} />}</tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.key}>
                  <td>
                    {i.variantId ? i.description : <input className="input" value={i.description} disabled={readOnly} onChange={(e) => set(i.key, { description: e.target.value })} aria-label="Descrição" />}
                    {i.available !== undefined && !purchase && i.qty > i.available && <div className="hint" style={{ color: 'var(--red)' }}>Disponível: {fmtQty(i.available)}</div>}
                  </td>
                  <td><NumInput value={i.qty} min={0.001} step={i.unit === 'un' ? 1 : 0.1} disabled={readOnly} onChange={(n) => set(i.key, { qty: n })} /></td>
                  <td><MoneyInput value={i.unitPriceCents} disabled={readOnly} onChange={(c) => set(i.key, { unitPriceCents: c })} /></td>
                  <td><MoneyInput value={i.discountCents} disabled={readOnly || !!purchase} onChange={(c) => set(i.key, { discountCents: c })} /></td>
                  <td className="r num">{brl(lineTotal(i))}</td>
                  {!readOnly && <td><Btn variant="ghost" small icon aria-label="Remover item" onClick={() => onChange(items.filter((x) => x.key !== i.key))}><Trash2 size={14} /></Btn></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {freeOpen && <FreeItemModal kinds={freeKinds ?? [{ value: 'SERVICO', label: 'Serviço' }, { value: 'AVULSO', label: 'Item avulso' }]} onClose={() => setFreeOpen(false)} onAdd={(i) => { onChange([...items, i]); setFreeOpen(false); }} />}
    </div>
  );
}

function FreeItemModal({ kinds, onAdd, onClose }: { kinds: { value: string; label: string }[]; onAdd: (i: LineItem) => void; onClose: () => void }) {
  const [d, setD] = useState('');
  const [kind, setKind] = useState(kinds[0].value);
  const [price, setPrice] = useState(0);
  const [qty, setQty] = useState(1);
  return (
    <Modal title="Item avulso" onClose={onClose} footer={<><Btn onClick={onClose}>Cancelar</Btn><Btn variant="primary" disabled={!d.trim() || !(qty > 0)} onClick={() => onAdd({ key: newKey(), description: d.trim(), kind, unit: 'un', qty, unitPriceCents: price, discountCents: 0 })}>Adicionar</Btn></>}>
      <div className="grid-form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Field label="Descrição *" className="span-2"><input className="input" autoFocus value={d} onChange={(e) => setD(e.target.value)} /></Field>
        <Field label="Tipo"><select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>{kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select></Field>
        <Field label="Quantidade"><NumInput value={qty} min={0.001} step={1} onChange={setQty} /></Field>
        <Field label="Valor unitário" className="span-2"><MoneyInput value={price} onChange={setPrice} /></Field>
      </div>
    </Modal>
  );
}

// ---------- pagamentos ----------
export interface PayRow { key: string; method: string; amountCents: number; installments: number }
export const paySum = (p: PayRow[]) => p.reduce((s, r) => s + r.amountCents, 0);
export const payPayload = (p: PayRow[]) => p.filter((r) => r.amountCents > 0).map((r) => ({ method: r.method, amountCents: r.amountCents, installments: ['CREDITO', 'BOLETO', 'CREDIARIO'].includes(r.method) ? r.installments : 1 }));

export function PaymentsEditor({ total, value, onChange }: { total: number; value: PayRow[]; onChange: (p: PayRow[]) => void }) {
  const rest = total - paySum(value);
  const set = (key: string, patch: Partial<PayRow>) => onChange(value.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {(['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO', 'CREDIARIO'] as const).map((m) => (
          <Btn key={m} small onClick={() => onChange([...value, { key: newKey(), method: m, amountCents: Math.max(rest, 0), installments: 1 }])}><Plus size={12} /> {methodLabel(m)}</Btn>
        ))}
      </div>
      {value.map((r) => (
        <div key={r.key} style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 70px 32px', gap: 8, marginBottom: 8, alignItems: 'center' }}>
          <select className="select" value={r.method} onChange={(e) => set(r.key, { method: e.target.value })} aria-label="Forma de pagamento">{PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
          <MoneyInput value={r.amountCents} onChange={(c) => set(r.key, { amountCents: c })} />
          {['CREDITO', 'BOLETO', 'CREDIARIO'].includes(r.method)
            ? <NumInput value={r.installments} min={1} onChange={(n) => set(r.key, { installments: Math.max(1, Math.min(24, Math.round(n) || 1)) })} />
            : <span className="hint" style={{ textAlign: 'center' }}>à vista</span>}
          <Btn variant="ghost" small icon aria-label="Remover pagamento" onClick={() => onChange(value.filter((x) => x.key !== r.key))}><Trash2 size={14} /></Btn>
        </div>
      ))}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600, paddingTop: 6 }}>
        <span>{rest > 0 ? 'Falta receber' : rest < 0 ? 'Excedente' : 'Pagamento completo'}</span>
        <span className="num" style={{ color: rest === 0 ? 'var(--green)' : 'var(--red)' }}>{brl(Math.abs(rest))}</span>
      </div>
    </div>
  );
}

export const emptyPay = (total: number, method = 'PIX'): PayRow[] => [{ key: newKey(), method, amountCents: total, installments: 1 }];
