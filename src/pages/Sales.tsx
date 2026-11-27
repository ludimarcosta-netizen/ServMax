import { useEffect, useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import { POST, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { brl, fmtDate, fmtDateTime, fmtQty, methodLabel } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, PageHead, Pager, SearchInput, StatusBadge, Tabs, useConfirm, type Col } from '../ui/kit';
import { EntitySelect, LineItems, PaymentsEditor, emptyPay, linesPayload, linesSubtotal, paySum, payPayload, type LineItem, type PayRow } from '../ui/forms';
import { PrintModal } from '../ui/print';

export default function Sales() {
  const { can } = useApp();
  const [tab, setTab] = useState<'pdv' | 'hist'>(can('sales', 'w') ? 'pdv' : 'hist');
  const [detail, setDetail] = useState<string | null>(null);
  return (
    <div>
      <PageHead title="Vendas" sub="Ponto de venda e histórico." />
      <Tabs tabs={[...(can('sales', 'w') ? [{ id: 'pdv' as const, label: 'Nova venda (PDV)' }] : []), { id: 'hist' as const, label: 'Histórico' }]} value={tab} onChange={setTab} />
      <div style={{ marginTop: 14 }}>
        {tab === 'pdv' ? <Pdv onDone={(id) => { setDetail(id); }} /> : <History onOpen={setDetail} />}
      </div>
      {detail && <SaleDetail id={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

function Pdv({ onDone }: { onDone: (id: string) => void }) {
  const { me } = useApp();
  const [items, setItems] = useState<LineItem[]>([]);
  const [customer, setCustomer] = useState<string | null>(null);
  const [seller, setSeller] = useState<string | null>(me?.user.employeeId ?? null);
  const [discount, setDiscount] = useState(0);
  const [notes, setNotes] = useState('');
  const [paying, setPaying] = useState(false);
  const { data: cash, reload: reloadCash } = useFetch<Row>('/cash/current');
  const subtotal = linesSubtotal(items);
  const total = Math.max(0, subtotal - discount);
  const needsCash = !!me?.settings.config?.requireCashSession && !cash?.session;

  return (
    <div className="pos">
      <div className="card card-pad">
        <LineItems items={items} onChange={setItems} />
        <div className="grid-form" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 14 }}>
          <Field label="Cliente (opcional)"><EntitySelect entity="customers" value={customer} onChange={setCustomer} placeholder="Consumidor final" /></Field>
          <Field label="Vendedor"><EntitySelect entity="employees" value={seller} onChange={setSeller} placeholder="Vendedor" /></Field>
          <Field label="Observações" className="span-2"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
      </div>
      <div className="card card-pad" style={{ position: 'sticky', top: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Subtotal</span><span className="num">{brl(subtotal)}</span></div>
        <Field label="Desconto na venda" className="" ><MoneyInput value={discount} onChange={setDiscount} /></Field>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 26, fontWeight: 700, letterSpacing: -0.5, margin: '14px 0' }}><span>Total</span><span className="num">{brl(total)}</span></div>
        {needsCash && <div className="hint" style={{ color: 'var(--red)', marginBottom: 8 }}>Caixa fechado. Abra o caixa em Financeiro para vender.</div>}
        {cash?.session && <div className="hint" style={{ marginBottom: 8 }}>Caixa aberto desde {fmtDateTime(cash.session.opened_at)}.</div>}
        <Btn variant="primary" style={{ width: '100%', height: 42, fontSize: 15 }} disabled={!items.length || needsCash || items.some((i) => !(i.qty > 0)) || discount > subtotal} onClick={() => setPaying(true)}><ShoppingCart size={16} /> Finalizar venda</Btn>
        <Btn variant="ghost" style={{ width: '100%', marginTop: 6 }} disabled={!items.length} onClick={() => { setItems([]); setDiscount(0); setNotes(''); setCustomer(null); }}>Limpar</Btn>
      </div>
      {paying && (
        <PayModal
          title="Pagamento" total={total} onClose={() => setPaying(false)}
          onConfirm={async (pays) => POST<Row>('/sales', { customerId: customer, sellerId: seller, discountCents: discount, notes, items: linesPayload(items), payments: pays })}
          onDone={(sale) => { setPaying(false); setItems([]); setDiscount(0); setNotes(''); setCustomer(null); void reloadCash(); onDone(sale.id); }}
        />
      )}
    </div>
  );
}

/** Modal reutilizável de recebimento (PDV, entrega de OS, acerto de condicional). */
export function PayModal<T>({ title, total, onClose, onConfirm, onDone, confirmLabel = 'Concluir', extra }: {
  title: string; total: number; onClose: () => void; onConfirm: (payments: ReturnType<typeof payPayload>) => Promise<T>; onDone: (r: T) => void; confirmLabel?: string; extra?: React.ReactNode;
}) {
  const [pays, setPays] = useState<PayRow[]>(() => (total > 0 ? emptyPay(total, 'PIX') : []));
  const { run, busy } = useAction();
  const ok = total === 0 || (pays.length > 0 && paySum(pays) === total);
  return (
    <Modal title={title} onClose={onClose} footer={<><Btn onClick={onClose}>Voltar</Btn><Btn variant="primary" loading={busy} disabled={!ok} onClick={async () => { const r = await run(() => onConfirm(payPayload(pays)), 'Concluído com sucesso.'); if (r !== undefined) onDone(r); }}>{confirmLabel}</Btn></>}>
      <div style={{ fontSize: 28, fontWeight: 700, textAlign: 'center', marginBottom: 14 }} className="num">{brl(total)}</div>
      {extra}
      {total > 0 ? <PaymentsEditor total={total} value={pays} onChange={setPays} /> : <div className="hint">Valor zerado: nenhum pagamento necessário.</div>}
    </Modal>
  );
}

function History({ onOpen }: { onOpen: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status, from, to]);
  const { data, error, loading, reload } = useFetch<Paged>(`/sales${qs({ search: q, status, from, to, page, pageSize: 25 })}`);
  const cols: Col<Row>[] = [
    { key: 'number', header: 'Nº', render: (r) => <strong>{r.number}</strong> },
    { key: 'created_at', header: 'Data', render: (r) => fmtDateTime(r.created_at) },
    { key: 'customer_name', header: 'Cliente', render: (r) => r.customer_name ?? 'Consumidor' },
    { key: 'seller_name', header: 'Vendedor', render: (r) => r.seller_name ?? '—' },
    { key: 'total_cents', header: 'Total', align: 'r', render: (r) => brl(r.total_cents) },
    { key: 'status', header: 'Situação', render: (r) => <StatusBadge status={r.status} /> },
  ];
  return (
    <div>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por número ou cliente…" />
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todas</option><option value="CONCLUIDA">Concluídas</option><option value="ABERTA">Abertas</option><option value="CANCELADA">Canceladas</option></select>
        <input type="date" className="input" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="De" />
        <input type="date" className="input" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Até" />
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={data?.items ?? []} onRowClick={(r) => onOpen(r.id)} empty="Nenhuma venda encontrada." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
    </div>
  );
}

function SaleDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useApp();
  const confirm = useConfirm();
  const { run, busy } = useAction();
  const { data: s, error, reload } = useFetch<Row>(`/sales/${id}`);
  const [printing, setPrinting] = useState(false);
  const [paying, setPaying] = useState(false);
  if (error) return <Modal title="Venda" onClose={onClose}><ErrorBox message={error} /></Modal>;
  if (!s) return <Modal title="Venda" onClose={onClose}><Loading /></Modal>;

  const cancel = async () => {
    const reason = await confirm('Cancelar esta venda? O estoque volta, os recebimentos são estornados e a comissão é cancelada.', { title: `Cancelar ${s.number}`, danger: true, confirm: 'Cancelar venda', reason: true });
    if (reason && (await run(() => POST(`/sales/${id}/cancel`, { reason }), 'Venda cancelada.'))) void reload();
  };
  const receipt = (
    <>
      <div>Venda {s.number} · {fmtDateTime(s.concluded_at ?? s.created_at)}</div>
      <div>Cliente: {s.customer_name ?? 'Consumidor final'}{s.seller_name ? ` · Vendedor: ${s.seller_name}` : ''}</div>
      <table><thead><tr><th>Item</th><th className="r">Qtd</th><th className="r">Un.</th><th className="r">Total</th></tr></thead>
        <tbody>{s.items.map((i: Row) => <tr key={i.id}><td>{i.description}</td><td className="r">{fmtQty(i.qty)}</td><td className="r">{brl(i.unit_price_cents)}</td><td className="r">{brl(i.total_cents)}</td></tr>)}</tbody></table>
      {s.discount_cents > 0 && <div className="r">Desconto: {brl(s.discount_cents)}</div>}
      <div className="r"><strong>Total: {brl(s.total_cents)}</strong></div>
      <div>Pagamento: {s.payments.map((p: Row) => `${methodLabel(p.method)} ${brl(p.amount_cents)}${p.installments > 1 ? ` em ${p.installments}x` : ''}`).join(' · ') || '—'}</div>
    </>
  );
  if (printing) return <PrintModal title={`Comprovante ${s.number}`} onClose={() => setPrinting(false)}>{receipt}</PrintModal>;
  return (
    <Modal title={`Venda ${s.number}`} size="lg" onClose={onClose} footer={<>
      {s.status !== 'CANCELADA' && can('sales', 'w') && <Btn variant="danger" loading={busy} onClick={cancel} style={{ marginRight: 'auto' }}>Cancelar venda</Btn>}
      {s.status === 'ABERTA' && can('sales', 'w') && <Btn variant="primary" onClick={() => setPaying(true)}>Receber e concluir</Btn>}
      <Btn onClick={() => setPrinting(true)}>Comprovante</Btn>
    </>}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
        <StatusBadge status={s.status} /><span className="hint">{fmtDateTime(s.created_at)}</span>
        <span>Cliente: <strong>{s.customer_name ?? 'Consumidor'}</strong></span>{s.seller_name && <span>Vendedor: <strong>{s.seller_name}</strong></span>}
        {s.origin_type && <span className="badge">Origem: {s.origin_type === 'CONDICIONAL' ? 'Condicional' : 'Orçamento'}</span>}
      </div>
      {s.cancel_reason && <div className="hint" style={{ color: 'var(--red)', marginBottom: 8 }}>Cancelada: {s.cancel_reason}</div>}
      <DataTable cols={[
        { key: 'description', header: 'Item' }, { key: 'qty', header: 'Qtd', align: 'r', render: (i) => fmtQty(i.qty) },
        { key: 'unit_price_cents', header: 'Preço', align: 'r', render: (i) => brl(i.unit_price_cents) }, { key: 'total_cents', header: 'Total', align: 'r', render: (i) => brl(i.total_cents) },
      ]} rows={s.items} />
      <div style={{ textAlign: 'right', marginTop: 8 }}>{s.discount_cents > 0 && <div className="hint">Desconto {brl(s.discount_cents)}</div>}<strong style={{ fontSize: 18 }}>{brl(s.total_cents)}</strong></div>
      {s.entries.length > 0 && (
        <>
          <h3 style={{ fontSize: 13, margin: '14px 0 6px' }}>Recebimentos</h3>
          <DataTable cols={[
            { key: 'installment_no', header: 'Parcela', render: (e) => `${e.installment_no}/${e.installments}` }, { key: 'due_date', header: 'Vencimento', render: (e) => fmtDate(e.due_date) },
            { key: 'method', header: 'Forma', render: (e) => methodLabel(e.method) }, { key: 'amount_cents', header: 'Valor', align: 'r', render: (e) => brl(e.amount_cents) }, { key: 'status', header: 'Situação', render: (e) => <StatusBadge status={e.status} /> },
          ]} rows={s.entries} />
        </>
      )}
      {paying && <PayModal title={`Receber ${s.number}`} total={s.total_cents} onClose={() => setPaying(false)} onConfirm={(pays) => POST(`/sales/${id}/conclude`, { payments: pays })} onDone={() => { setPaying(false); void reload(); }} />}
    </Modal>
  );
}

