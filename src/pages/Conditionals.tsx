import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { POST, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp, useToast } from '../lib/app';
import { addDaysISO, todayISO } from '../lib/dates';
import { brl, fmtDate, fmtQty, round3 } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, NumInput, PageHead, Pager, SearchInput, StatusBadge, useConfirm, type Col } from '../ui/kit';
import { EntitySelect, LineItems, linesPayload, linesSubtotal, type LineItem } from '../ui/forms';
import { PayModal } from './Sales';
import { PrintModal } from '../ui/print';

export default function Conditionals() {
  const { can } = useApp();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status]);
  const { data, error, loading, reload } = useFetch<Paged>(`/conditionals${qs({ search: q, page, pageSize: 25, overdue: status === 'overdue', status: status === 'overdue' ? '' : status })}`);
  const cols: Col<Row>[] = [
    { key: 'number', header: 'Nº', render: (r) => <strong>{r.number}</strong> },
    { key: 'customer_name', header: 'Cliente', render: (r) => <div>{r.customer_name}<div className="hint">{r.customer_phone ?? ''}</div></div> },
    { key: 'created_at', header: 'Saída', render: (r) => fmtDate(r.created_at) },
    { key: 'due_date', header: 'Devolução até', render: (r) => <span style={{ color: r.overdue ? 'var(--red)' : undefined }}>{fmtDate(r.due_date)}{r.overdue ? ' · vencido' : ''}</span> },
    { key: 'pending_qty', header: 'Pendentes', align: 'r', render: (r) => (r.pending_qty ? `${fmtQty(r.pending_qty)} pç · ${brl(r.pending_cents)}` : '—') },
    { key: 'status', header: 'Situação', render: (r) => <StatusBadge status={r.status} /> },
  ];
  return (
    <div>
      <PageHead title="Condicional" sub="O cliente leva para experimentar: o estoque fica reservado até o acerto (devolução, compra ou ambos).">
        {can('conditionals', 'w') && <Btn variant="primary" onClick={() => setOpen('new')}><Plus size={15} /> Novo condicional</Btn>}
      </PageHead>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por número ou cliente…" />
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todos</option><option value="overdue">Vencidos</option><option value="ABERTO">Abertos</option><option value="PARCIAL">Parciais</option><option value="CONCLUIDO">Concluídos</option><option value="CANCELADO">Cancelados</option></select>
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={data?.items ?? []} onRowClick={(r) => setOpen(r.id)} empty="Nenhum condicional." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
      {open === 'new' && <NewConditional onClose={() => setOpen(null)} onDone={(id) => { void reload(); setOpen(id); }} />}
      {open && open !== 'new' && <ConditionalDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

function NewConditional({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const { me } = useApp();
  const { run, busy } = useAction();
  const days = Number(me?.settings.config?.conditionalDays ?? 3);
  const [customer, setCustomer] = useState<string | null>(null);
  const [seller, setSeller] = useState<string | null>(me?.user.employeeId ?? null);
  const [due, setDue] = useState(addDaysISO(days));
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<LineItem[]>([]);
  return (
    <Modal title="Novo condicional" size="xl" onClose={onClose} footer={<>
      <Btn onClick={onClose}>Cancelar</Btn>
      <Btn variant="primary" loading={busy} disabled={!customer || !items.length || items.some((i) => !(i.qty > 0))} onClick={async () => { const r = await run(() => POST<Row>('/conditionals', { customerId: customer, sellerId: seller, dueDate: due, notes, items: linesPayload(items) }), 'Condicional registrado e estoque reservado.'); if (r) onDone(r.id); }}>Registrar saída</Btn>
    </>}>
      <div className="grid-form">
        <Field label="Cliente *"><EntitySelect entity="customers" value={customer} onChange={setCustomer} placeholder="Selecione o cliente" /></Field>
        <Field label="Vendedor"><EntitySelect entity="employees" value={seller} onChange={setSeller} placeholder="Vendedor" /></Field>
        <Field label="Devolução até *"><input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </div>
      <div style={{ margin: '14px 0 6px' }}><strong>Peças que o cliente leva</strong> <span className="hint">· total {brl(linesSubtotal(items))}</span></div>
      <LineItems items={items} onChange={setItems} stockOnly pickerKind="PRODUTO" />
      <Field label="Observações" className="" ><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    </Modal>
  );
}

function ConditionalDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { can } = useApp();
  const confirm = useConfirm();
  const toast = useToast();
  const { run, busy } = useAction();
  const { data: c, reload } = useFetch<Row>(`/conditionals/${id}`);
  const [settle, setSettle] = useState(false);
  const [printing, setPrinting] = useState(false);
  if (!c) return <Modal title="Condicional" onClose={onClose}><Loading /></Modal>;
  const open = ['ABERTO', 'PARCIAL'].includes(c.status);
  const pending = (i: Row) => round3(i.qty - i.qty_returned - i.qty_kept);
  const cancel = async () => { if (await confirm('Cancelar o condicional e liberar toda a reserva?', { danger: true, confirm: 'Cancelar condicional' }) && (await run(() => POST(`/conditionals/${id}/cancel`), 'Condicional cancelado.'))) { void reload(); onChanged(); } };
  const doc = (
    <>
      <div>Condicional {c.number} · saída em {fmtDate(c.created_at)} · devolução até {fmtDate(c.due_date)}</div>
      <div>Cliente: {c.customer_name}</div>
      <table><thead><tr><th>Peça</th><th className="r">Qtd</th><th className="r">Valor</th></tr></thead><tbody>{c.items.map((i: Row) => <tr key={i.id}><td>{i.description}</td><td className="r">{fmtQty(i.qty)}</td><td className="r">{brl(i.unit_price_cents)}</td></tr>)}</tbody></table>
      <p style={{ marginTop: 24 }}>Declaro ter recebido as peças acima para experimentação, comprometendo-me a devolvê-las ou acertá-las até a data indicada.</p>
      <p style={{ marginTop: 32 }}>______________________________________<br />{c.customer_name}</p>
    </>
  );
  if (printing) return <PrintModal title={`Condicional ${c.number}`} onClose={() => setPrinting(false)}>{doc}</PrintModal>;
  return (
    <Modal title={`Condicional ${c.number}`} size="lg" onClose={onClose} footer={<>
      {c.status === 'ABERTO' && can('conditionals', 'w') && <Btn variant="danger" loading={busy} onClick={cancel} style={{ marginRight: 'auto' }}>Cancelar</Btn>}
      <Btn onClick={() => setPrinting(true)}>Termo de saída</Btn>
      {c.customer_phone && <Btn onClick={() => { const msg = encodeURIComponent(`Olá ${c.customer_name}! Passando para lembrar das peças do condicional ${c.number}, com devolução até ${fmtDate(c.due_date)}.`); window.open(`https://wa.me/55${String(c.customer_phone).replace(/\D/g, '')}?text=${msg}`, '_blank', 'noopener'); toast('Abrindo WhatsApp…'); }}>Lembrar no WhatsApp</Btn>}
      {open && can('conditionals', 'w') && <Btn variant="primary" onClick={() => setSettle(true)}>Fazer acerto</Btn>}
    </>}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <StatusBadge status={c.status} /><span>Cliente: <strong>{c.customer_name}</strong></span>
        <span className="hint" style={{ color: open && c.due_date < todayISO() ? 'var(--red)' : undefined }}>Devolução até {fmtDate(c.due_date)}</span>
      </div>
      <DataTable cols={[
        { key: 'description', header: 'Peça' }, { key: 'qty', header: 'Saiu', align: 'r', render: (i) => fmtQty(i.qty) }, { key: 'r', header: 'Devolvido', align: 'r', render: (i) => fmtQty(i.qty_returned) },
        { key: 'k', header: 'Comprou', align: 'r', render: (i) => fmtQty(i.qty_kept) }, { key: 'p', header: 'Pendente', align: 'r', render: (i) => <strong>{fmtQty(pending(i))}</strong> },
        { key: 'price', header: 'Valor un.', align: 'r', render: (i) => brl(i.unit_price_cents) },
      ]} rows={c.items} />
      {c.sales.length > 0 && <div className="hint" style={{ marginTop: 10 }}>Vendas geradas: {c.sales.map((s: Row) => `${s.number} (${brl(s.total_cents)})`).join(', ')}</div>}
      {settle && <SettleModal c={c} onClose={() => setSettle(false)} onDone={() => { setSettle(false); void reload(); onChanged(); }} />}
    </Modal>
  );
}

function SettleModal({ c, onClose, onDone }: { c: Row; onClose: () => void; onDone: () => void }) {
  const rows = c.items.filter((i: Row) => round3(i.qty - i.qty_returned - i.qty_kept) > 0);
  const [v, setV] = useState<Record<string, { returned: number; kept: number }>>(() => Object.fromEntries(rows.map((i: Row) => [i.id, { returned: round3(i.qty - i.qty_returned - i.qty_kept), kept: 0 }])));
  const [discount, setDiscount] = useState(0);
  const [paying, setPaying] = useState(false);
  const { run, busy } = useAction();
  const pend = (i: Row) => round3(i.qty - i.qty_returned - i.qty_kept);
  const keptTotal = rows.reduce((s: number, i: Row) => s + Math.round((v[i.id]?.kept || 0) * i.unit_price_cents), 0);
  const total = Math.max(0, keptTotal - discount);
  const valid = rows.every((i: Row) => { const x = v[i.id]; return x && x.returned >= 0 && x.kept >= 0 && round3(x.returned + x.kept) <= pend(i); }) && discount <= keptTotal;
  const anything = rows.some((i: Row) => (v[i.id]?.returned || 0) + (v[i.id]?.kept || 0) > 0);
  const lines = () => rows.map((i: Row) => ({ itemId: i.id, returned: v[i.id].returned || 0, kept: v[i.id].kept || 0 }));
  const setRow = (id: string, patch: Partial<{ returned: number; kept: number }>) => setV((s) => ({ ...s, [id]: { ...s[id], ...patch } }));

  const go = async () => {
    if (keptTotal > 0) { setPaying(true); return; }
    if (await run(() => POST(`/conditionals/${c.id}/settle`, { lines: lines(), payments: [], discountCents: 0 }), 'Devolução registrada.')) onDone();
  };
  return (
    <Modal title={`Acerto — ${c.number}`} size="lg" onClose={onClose} footer={<><Btn onClick={onClose}>Voltar</Btn><Btn variant="primary" loading={busy} disabled={!valid || !anything} onClick={go}>{keptTotal > 0 ? 'Continuar para o pagamento' : 'Registrar devolução'}</Btn></>}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <Btn small onClick={() => setV(Object.fromEntries(rows.map((i: Row) => [i.id, { returned: pend(i), kept: 0 }])))}>Devolver tudo</Btn>
        <Btn small onClick={() => setV(Object.fromEntries(rows.map((i: Row) => [i.id, { returned: 0, kept: pend(i) }])))}>Cliente ficou com tudo</Btn>
      </div>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Peça</th><th className="r">Pendente</th><th className="r" style={{ width: 110 }}>Devolveu</th><th className="r" style={{ width: 110 }}>Comprou</th><th className="r">Valor</th></tr></thead>
        <tbody>{rows.map((i: Row) => (
          <tr key={i.id}>
            <td>{i.description}</td><td className="r num">{fmtQty(pend(i))}</td>
            <td><NumInput value={v[i.id].returned} step={1} onChange={(n) => setRow(i.id, { returned: n || 0 })} /></td>
            <td><NumInput value={v[i.id].kept} step={1} onChange={(n) => setRow(i.id, { kept: n || 0 })} /></td>
            <td className="r num">{brl(Math.round((v[i.id].kept || 0) * i.unit_price_cents))}</td>
          </tr>))}
        </tbody></table></div>
      {!valid && <div className="hint" style={{ color: 'var(--red)' }}>Devolvido + comprado não pode passar do pendente.</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'end', marginTop: 12, gap: 12 }}>
        <Field label="Desconto na compra"><MoneyInput value={discount} onChange={setDiscount} /></Field>
        <div style={{ textAlign: 'right' }}><div className="hint">Itens comprados {brl(keptTotal)}</div><strong style={{ fontSize: 20 }}>A receber {brl(total)}</strong></div>
      </div>
      <div className="hint" style={{ marginTop: 8 }}>O que não for marcado continua com o cliente e o condicional fica em “Parcial”.</div>
      {paying && <PayModal title={`Pagamento — ${c.number}`} total={total} onClose={() => setPaying(false)} onConfirm={(pays) => POST(`/conditionals/${c.id}/settle`, { lines: lines(), payments: pays, discountCents: discount })} onDone={onDone} />}
    </Modal>
  );
}
