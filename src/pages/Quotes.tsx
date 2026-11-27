import { useEffect, useState } from 'react';
import { Copy, Plus, Sparkles } from 'lucide-react';
import { POST, PUT, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp, useToast } from '../lib/app';
import { QUOTE_FLOW, brl, fmtDate, fmtQty } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, PageHead, Pager, SearchInput, StatusBadge, useConfirm, type Col } from '../ui/kit';
import { EntitySelect, LineItems, fromDocItems, linesPayload, linesSubtotal, newKey, type LineItem } from '../ui/forms';
import { PrintModal } from '../ui/print';

const KINDS: Record<string, string> = { VENDA: 'Venda de produtos', SERVICO: 'Prestação de serviço', OBRA: 'Obra / projeto' };

export default function Quotes() {
  const { can, hasModule, osLabel } = useApp();
  const canWrite = can('quotes', 'w');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status]);
  const { data, error, loading, reload } = useFetch<Paged>(`/quotes${qs({ search: q, status, page, pageSize: 25 })}`);
  const cols: Col<Row>[] = [
    { key: 'number', header: 'Nº', render: (r) => <strong>{r.number}</strong> },
    { key: 'title', header: 'Orçamento', render: (r) => <div>{r.title || KINDS[r.kind]}<div className="hint">{KINDS[r.kind]}</div></div> },
    { key: 'customer_name', header: 'Cliente', render: (r) => r.customer_name ?? '—' },
    { key: 'valid_until', header: 'Validade', render: (r) => fmtDate(r.valid_until) },
    { key: 'total_cents', header: 'Total', align: 'r', render: (r) => brl(r.total_cents) },
    { key: 'status', header: 'Situação', render: (r) => <StatusBadge status={r.status} /> },
  ];
  void hasModule; void osLabel;
  return (
    <div>
      <PageHead title="Orçamentos" sub="Proposta com link de aprovação; depois de aprovado vira venda, ordem de serviço ou obra.">
        {canWrite && <Btn variant="primary" onClick={() => setOpen('new')}><Plus size={15} /> Novo orçamento</Btn>}
      </PageHead>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por número, título ou cliente…" />
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todas</option>{['RASCUNHO', 'ENVIADO', 'APROVADO', 'RECUSADO', 'EXPIRADO', 'CONVERTIDO'].map((s) => <option key={s} value={s}>{s[0] + s.slice(1).toLowerCase()}</option>)}</select>
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={data?.items ?? []} onRowClick={(r) => setOpen(r.id)} empty="Nenhum orçamento ainda." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
      {open && <QuoteModal id={open === 'new' ? null : open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

function QuoteModal({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const { can, hasModule, osLabel } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const { run, busy } = useAction();
  const [q, setQ] = useState<Row | null>(null);
  const [editing, setEditing] = useState(!id);
  const [printing, setPrinting] = useState(false);
  const [f, setF] = useState({ kind: 'VENDA', customerId: null as string | null, title: '', description: '', validUntil: '', discount: 0, notes: '', terms: '' });
  const [items, setItems] = useState<LineItem[]>([]);
  const { data, reload } = useFetch<Row>(id ? `/quotes/${id}` : null);

  useEffect(() => { if (data) { setQ(data); } }, [data]);
  const startEdit = (d: Row) => {
    setF({ kind: d.kind, customerId: d.customer_id, title: d.title ?? '', description: d.description ?? '', validUntil: d.valid_until ?? '', discount: d.discount_cents, notes: d.notes ?? '', terms: d.terms ?? '' });
    setItems(fromDocItems(d.items));
    setEditing(true);
  };
  const canEdit = q && ['RASCUNHO', 'ENVIADO'].includes(q.status) && can('quotes', 'w');
  const subtotal = linesSubtotal(items);

  const save = async () => {
    const body = { kind: f.kind, customerId: f.customerId, title: f.title, description: f.description, validUntil: f.validUntil || undefined, discountCents: f.discount, notes: f.notes, terms: f.terms, items: linesPayload(items) };
    const r = await run(() => (id ? PUT<Row>(`/quotes/${id}`, body) : POST<Row>('/quotes', body)), 'Orçamento salvo.');
    if (r) { setQ(r); setEditing(false); onChanged(); if (!id) onClose(); else void reload(); }
  };
  const status = async (to: string, reason?: string) => { const r = await run(() => POST<Row>(`/quotes/${id}/status`, { to, reason })); if (r) { setQ(r); onChanged(); } };
  const convert = async (to: string) => {
    const r = await run(() => POST<Row>(`/quotes/${id}/convert`, { to }), 'Orçamento convertido.');
    if (r) { onChanged(); onClose(); window.location.hash = to === 'SALE' ? '/vendas' : to === 'WORKORDER' ? '/os' : '/obras'; }
  };
  const link = q ? `${window.location.origin}/#/p/${q.public_token}` : '';
  const suggest = async () => {
    const r = await run(() => POST<Row>('/ai/suggest-items', { description: `${f.title}. ${f.description}` }));
    if (!r) return;
    if (!r.items.length) { toast(r.notes || 'Sem sugestões.', 'info'); return; }
    setItems((x) => [...x, ...r.items.map((i: Row) => ({ key: newKey(), description: i.description, kind: i.kind, unit: 'un', qty: 1, unitPriceCents: i.unitPriceCents, discountCents: 0 }))]);
    toast('Sugestões adicionadas; revise os valores.', 'ok');
  };

  if (id && !q) return <Modal title="Orçamento" onClose={onClose}><Loading /></Modal>;

  if (editing) {
    return (
      <Modal title={id ? `Editar ${q?.number}` : 'Novo orçamento'} size="xl" onClose={onClose} footer={<>
        <Btn onClick={() => (id ? setEditing(false) : onClose())}>Cancelar</Btn>
        <Btn variant="primary" loading={busy} disabled={!items.length || items.some((i) => !(i.qty > 0) || !i.description.trim())} onClick={save}>Salvar orçamento</Btn>
      </>}>
        <div className="grid-form">
          <Field label="Tipo"><select className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KINDS).filter(([k]) => k !== 'SERVICO' || hasModule('os') || true).map(([k, l]) => <option key={k} value={k}>{k === 'SERVICO' ? `Serviço (${osLabel})` : l}</option>)}</select></Field>
          <Field label="Cliente"><EntitySelect entity="customers" value={f.customerId} onChange={(c) => setF({ ...f, customerId: c })} placeholder="Selecione o cliente" /></Field>
          <Field label="Válido até"><input type="date" className="input" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></Field>
          <Field label="Título" className="span-3"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Reforma da fachada, Troca de tela" /></Field>
          <Field label="Descrição" className="span-3"><textarea className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        </div>
        <div style={{ margin: '14px 0 6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><strong>Itens</strong><Btn small onClick={suggest} loading={busy}><Sparkles size={13} /> Sugerir itens (IA)</Btn></div>
        <LineItems items={items} onChange={setItems} freeKinds={[{ value: 'SERVICO', label: 'Serviço' }, { value: 'AVULSO', label: 'Item avulso / material' }]} />
        <div className="grid-form" style={{ marginTop: 14 }}>
          <Field label="Desconto"><MoneyInput value={f.discount} onChange={(c) => setF({ ...f, discount: c })} /></Field>
          <div className="span-2" style={{ textAlign: 'right' }}><div className="hint">Subtotal {brl(subtotal)}</div><strong style={{ fontSize: 20 }}>Total {brl(Math.max(0, subtotal - f.discount))}</strong></div>
          <Field label="Observações" className="span-3"><textarea className="textarea" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <Field label="Condições (prazo, pagamento, garantia)" className="span-3"><textarea className="textarea" value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
        </div>
      </Modal>
    );
  }

  const d = q!;
  const next = QUOTE_FLOW[d.status] ?? [];
  const doc = (
    <>
      <div>Orçamento {d.number} · emitido em {fmtDate(d.created_at)} · válido até {fmtDate(d.valid_until)}</div>
      <div>Cliente: {d.customer_name ?? '—'}</div>
      {d.title && <h3 style={{ margin: '10px 0 2px' }}>{d.title}</h3>}
      {d.description && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{d.description}</p>}
      <table><thead><tr><th>Descrição</th><th className="r">Qtd</th><th className="r">Valor un.</th><th className="r">Total</th></tr></thead>
        <tbody>{d.items.map((i: Row) => <tr key={i.id}><td>{i.description}</td><td className="r">{fmtQty(i.qty)} {i.unit}</td><td className="r">{brl(i.unit_price_cents)}</td><td className="r">{brl(i.total_cents)}</td></tr>)}</tbody></table>
      {d.discount_cents > 0 && <div className="r">Desconto: {brl(d.discount_cents)}</div>}
      <div className="r"><strong>Total: {brl(d.total_cents)}</strong></div>
      {d.terms && <p style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}><strong>Condições:</strong> {d.terms}</p>}
    </>
  );
  if (printing) return <PrintModal title={`Orçamento ${d.number}`} onClose={() => setPrinting(false)}>{doc}</PrintModal>;

  return (
    <Modal title={`Orçamento ${d.number}`} size="lg" onClose={onClose} footer={<>
      {canEdit && <Btn onClick={() => startEdit(d)} style={{ marginRight: 'auto' }}>Editar</Btn>}
      <Btn onClick={() => setPrinting(true)}>Imprimir / PDF</Btn>
      {d.status === 'RASCUNHO' && can('quotes', 'w') && <Btn variant="primary" loading={busy} onClick={() => status('ENVIADO')}>Marcar como enviado</Btn>}
      {d.status === 'APROVADO' && can('quotes', 'w') && <>
        <Btn variant="primary" loading={busy} onClick={() => convert('SALE')}>Gerar venda</Btn>
        {hasModule('os') && <Btn variant="primary" loading={busy} onClick={() => convert('WORKORDER')}>Gerar {osLabel.toLowerCase()}</Btn>}
        {hasModule('obras') && <Btn variant="primary" loading={busy} onClick={() => convert('PROJECT')}>Gerar obra</Btn>}
      </>}
    </>}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <StatusBadge status={d.status} /><span>Cliente: <strong>{d.customer_name ?? '—'}</strong></span><span className="hint">Válido até {fmtDate(d.valid_until)}</span>
        {d.approved_by_name && <span className="badge badge-green">Aprovado por {d.approved_by_name}</span>}
        {d.rejection_reason && <span className="badge badge-red">Motivo: {d.rejection_reason}</span>}
      </div>
      {['ENVIADO', 'RASCUNHO'].includes(d.status) && (
        <div className="card card-pad" style={{ background: 'var(--surface-2)', marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
          <input className="input mono" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link de aprovação" />
          <Btn onClick={async () => { try { await navigator.clipboard.writeText(link); toast('Link copiado.', 'ok'); } catch { toast('Copie o link manualmente.', 'error'); } }}><Copy size={14} /> Copiar</Btn>
        </div>
      )}
      <DataTable cols={[
        { key: 'description', header: 'Item' }, { key: 'qty', header: 'Qtd', align: 'r', render: (i) => `${fmtQty(i.qty)} ${i.unit}` },
        { key: 'unit_price_cents', header: 'Valor un.', align: 'r', render: (i) => brl(i.unit_price_cents) }, { key: 'total_cents', header: 'Total', align: 'r', render: (i) => brl(i.total_cents) },
      ]} rows={d.items} />
      <div style={{ textAlign: 'right', marginTop: 8 }}>{d.discount_cents > 0 && <div className="hint">Desconto {brl(d.discount_cents)}</div>}<strong style={{ fontSize: 20 }}>{brl(d.total_cents)}</strong></div>
      {can('quotes', 'w') && next.filter((n) => n !== 'ENVIADO' && n !== 'RASCUNHO').length > 0 && (
        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          {next.includes('APROVADO') && <Btn small loading={busy} onClick={() => status('APROVADO')}>Registrar aprovação do cliente</Btn>}
          {next.includes('RECUSADO') && <Btn small variant="danger" onClick={async () => { const r = await confirm('Registrar que o cliente recusou este orçamento?', { reason: true, confirm: 'Registrar recusa', danger: true }); if (r) void status('RECUSADO', r); }}>Registrar recusa</Btn>}
        </div>
      )}
      {d.converted_id && <div className="hint" style={{ marginTop: 10 }}>Convertido em {d.converted_type === 'SALE' ? 'venda' : d.converted_type === 'WORKORDER' ? 'ordem de serviço' : 'obra'}.</div>}
    </Modal>
  );
}
