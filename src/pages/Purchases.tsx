import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { POST, PUT, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { addDaysISO, todayISO } from '../lib/dates';
import { PAYMENT_METHODS, brl, fmtDate, fmtQty } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, NumInput, PageHead, Pager, SearchInput, StatusBadge, useConfirm, type Col } from '../ui/kit';
import { EntitySelect, LineItems, fromDocItems, linesPayload, linesSubtotal, type LineItem } from '../ui/forms';

export default function Purchases() {
  const { can } = useApp();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status]);
  const { data, error, loading, reload } = useFetch<Paged>(`/purchases${qs({ search: q, status, page, pageSize: 25 })}`);
  const cols: Col<Row>[] = [
    { key: 'number', header: 'Nº', render: (r) => <strong>{r.number}</strong> }, { key: 'supplier_name', header: 'Fornecedor' },
    { key: 'invoice_number', header: 'NF', render: (r) => r.invoice_number ?? '—' }, { key: 'issue_date', header: 'Emissão', render: (r) => fmtDate(r.issue_date) },
    { key: 'total_cents', header: 'Total', align: 'r', render: (r) => brl(r.total_cents) }, { key: 'status', header: 'Situação', render: (r) => <StatusBadge status={r.status} /> },
  ];
  return (
    <div>
      <PageHead title="Compras" sub="Entrada de mercadoria: atualiza estoque e custo médio e gera as contas a pagar.">
        {can('purchases', 'w') && <Btn variant="primary" onClick={() => setOpen('new')}><Plus size={15} /> Nova compra</Btn>}
      </PageHead>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por número, fornecedor ou NF…" />
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todas</option><option value="RASCUNHO">Rascunho</option><option value="RECEBIDA">Recebidas</option><option value="CANCELADA">Canceladas</option></select>
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={data?.items ?? []} onRowClick={(r) => setOpen(r.id)} empty="Nenhuma compra registrada." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
      {open && <PurchaseModal id={open === 'new' ? null : open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

function PurchaseModal({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const { can } = useApp();
  const confirm = useConfirm();
  const { run, busy } = useAction();
  const { data, reload } = useFetch<Row>(id ? `/purchases/${id}` : null);
  const [p, setP] = useState<Row | null>(null);
  const [editing, setEditing] = useState(!id);
  const [receiving, setReceiving] = useState(false);
  const [f, setF] = useState({ supplierId: null as string | null, invoiceNumber: '', issueDate: todayISO(), freight: 0, discount: 0, notes: '' });
  const [items, setItems] = useState<LineItem[]>([]);
  useEffect(() => { if (data) setP(data); }, [data]);
  const startEdit = (d: Row) => { setF({ supplierId: d.supplier_id, invoiceNumber: d.invoice_number ?? '', issueDate: d.issue_date ?? todayISO(), freight: d.freight_cents, discount: d.discount_cents, notes: d.notes ?? '' }); setItems(fromDocItems(d.items)); setEditing(true); };
  const sub = linesSubtotal(items);

  const save = async () => {
    const body = { supplierId: f.supplierId, invoiceNumber: f.invoiceNumber, issueDate: f.issueDate, freightCents: f.freight, discountCents: f.discount, notes: f.notes, items: linesPayload(items) };
    const r = await run(() => (id ? PUT<Row>(`/purchases/${id}`, body) : POST<Row>('/purchases', body)), 'Compra salva.');
    if (r) { onChanged(); if (!id) onClose(); else { setP(r); setEditing(false); } }
  };
  if (id && !p) return <Modal title="Compra" onClose={onClose}><Loading /></Modal>;

  if (editing) {
    return (
      <Modal title={id ? `Editar ${p?.number}` : 'Nova compra'} size="xl" onClose={onClose} footer={<>
        <Btn onClick={() => (id ? setEditing(false) : onClose())}>Cancelar</Btn>
        <Btn variant="primary" loading={busy} disabled={!f.supplierId || !items.length || items.some((i) => !(i.qty > 0))} onClick={save}>Salvar rascunho</Btn>
      </>}>
        <div className="grid-form">
          <Field label="Fornecedor *"><EntitySelect entity="suppliers" value={f.supplierId} onChange={(s) => setF({ ...f, supplierId: s })} placeholder="Selecione o fornecedor" /></Field>
          <Field label="Nº da nota fiscal"><input className="input" value={f.invoiceNumber} onChange={(e) => setF({ ...f, invoiceNumber: e.target.value })} /></Field>
          <Field label="Data de emissão"><input type="date" className="input" value={f.issueDate} onChange={(e) => setF({ ...f, issueDate: e.target.value })} /></Field>
        </div>
        <div style={{ margin: '14px 0 6px' }}><strong>Itens comprados</strong> <span className="hint">· informe o custo de cada unidade</span></div>
        <LineItems items={items} onChange={setItems} purchase freeKinds={[{ value: 'AVULSO', label: 'Item sem estoque (despesa)' }]} />
        <div className="grid-form" style={{ marginTop: 14 }}>
          <Field label="Frete"><MoneyInput value={f.freight} onChange={(c) => setF({ ...f, freight: c })} /></Field>
          <Field label="Desconto"><MoneyInput value={f.discount} onChange={(c) => setF({ ...f, discount: c })} /></Field>
          <div style={{ textAlign: 'right' }}><strong style={{ fontSize: 20 }}>Total {brl(Math.max(0, sub - f.discount + f.freight))}</strong></div>
          <Field label="Observações" className="span-3"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      </Modal>
    );
  }
  const d = p!;
  return (
    <Modal title={`Compra ${d.number}`} size="lg" onClose={onClose} footer={<>
      {d.status !== 'CANCELADA' && can('purchases', 'w') && <Btn variant="danger" loading={busy} style={{ marginRight: 'auto' }} onClick={async () => { if (await confirm(d.status === 'RECEBIDA' ? 'Cancelar a compra: o estoque é revertido (se ainda disponível) e as contas a pagar são canceladas.' : 'Cancelar este rascunho?', { danger: true, confirm: 'Cancelar compra' }) && (await run(() => POST(`/purchases/${id}/cancel`), 'Compra cancelada.'))) { void reload(); onChanged(); } }}>Cancelar compra</Btn>}
      {d.status === 'RASCUNHO' && can('purchases', 'w') && <><Btn onClick={() => startEdit(d)}>Editar</Btn><Btn variant="primary" onClick={() => setReceiving(true)}>Receber mercadoria</Btn></>}
    </>}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <StatusBadge status={d.status} /><span>Fornecedor: <strong>{d.supplier_name}</strong></span>{d.invoice_number && <span>NF {d.invoice_number}</span>}<span className="hint">Emissão {fmtDate(d.issue_date)}</span>
      </div>
      <DataTable cols={[{ key: 'description', header: 'Item' }, { key: 'qty', header: 'Qtd', align: 'r', render: (i) => `${fmtQty(i.qty)} ${i.unit}` }, { key: 'u', header: 'Custo un.', align: 'r', render: (i) => brl(i.unit_price_cents) }, { key: 't', header: 'Total', align: 'r', render: (i) => brl(i.total_cents) }]} rows={d.items} />
      <div style={{ textAlign: 'right', marginTop: 8 }}>{d.freight_cents > 0 && <div className="hint">Frete {brl(d.freight_cents)}</div>}{d.discount_cents > 0 && <div className="hint">Desconto {brl(d.discount_cents)}</div>}<strong style={{ fontSize: 20 }}>{brl(d.total_cents)}</strong></div>
      {d.entries.length > 0 && <><h3 style={{ fontSize: 13, margin: '14px 0 6px' }}>Contas a pagar</h3><DataTable cols={[{ key: 'due_date', header: 'Vencimento', render: (e) => fmtDate(e.due_date) }, { key: 'a', header: 'Valor', align: 'r', render: (e) => brl(e.amount_cents) }, { key: 's', header: 'Situação', render: (e) => <StatusBadge status={e.status} /> }]} rows={d.entries} /></>}
      {receiving && <ReceiveModal total={d.total_cents} id={d.id} onClose={() => setReceiving(false)} onDone={() => { setReceiving(false); void reload(); onChanged(); }} />}
    </Modal>
  );
}

function ReceiveModal({ id, total, onClose, onDone }: { id: string; total: number; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [inst, setInst] = useState(1);
  const [due, setDue] = useState(addDaysISO(30));
  const [paidNow, setPaidNow] = useState(false);
  const [method, setMethod] = useState('PIX');
  return (
    <Modal title="Receber mercadoria" onClose={onClose} footer={<><Btn onClick={onClose}>Voltar</Btn><Btn variant="primary" loading={busy} onClick={async () => { if (await run(() => POST(`/purchases/${id}/receive`, { installments: inst, firstDue: due, paidNow, method: paidNow ? method : undefined }), 'Mercadoria recebida e estoque atualizado.')) onDone(); }}>Confirmar recebimento</Btn></>}>
      <p style={{ marginTop: 0 }}>Entra no estoque com custo médio recalculado. Total a pagar: <strong>{brl(total)}</strong>.</p>
      <div className="grid-form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Field label="Parcelas"><NumInput value={inst} min={1} onChange={(n) => setInst(Math.max(1, Math.min(24, Math.round(n) || 1)))} /></Field>
        <Field label="1º vencimento"><input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <label className="span-2" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={paidNow} onChange={(e) => setPaidNow(e.target.checked)} /> Já paga à vista</label>
        {paidNow && <Field label="Forma de pagamento"><select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>{PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></Field>}
      </div>
    </Modal>
  );
}
