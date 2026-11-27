import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { POST, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { todayISO } from '../lib/dates';
import { PAYMENT_METHODS, brl, fmtDate, fmtDateTime, methodLabel } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, NumInput, PageHead, Pager, SearchInput, Stat, StatusBadge, Tabs, useConfirm, type Col } from '../ui/kit';
import { EntitySelect } from '../ui/forms';

export default function Finance() {
  const [tab, setTab] = useState<'RECEBER' | 'PAGAR' | 'caixa'>('RECEBER');
  const { data: s, reload } = useFetch<Row>('/finance/summary');
  return (
    <div>
      <PageHead title="Financeiro e caixa" sub="Contas a receber e a pagar, baixas com juros e multa, e controle do caixa." />
      {s && (
        <div className="stats" style={{ marginBottom: 14 }}>
          <Stat label="A receber" value={brl(s.receivable.open_total)} sub={`Hoje ${brl(s.receivable.due_today)} · 7 dias ${brl(s.receivable.due_week)}`} />
          <Stat label="Em atraso (receber)" value={brl(s.receivable.overdue_total)} tone={s.receivable.overdue_total > 0 ? 'amber' : undefined} />
          <Stat label="A pagar" value={brl(s.payable.open_total)} sub={`Hoje ${brl(s.payable.due_today)} · 7 dias ${brl(s.payable.due_week)}`} />
          <Stat label="Vencido (pagar)" value={brl(s.payable.overdue_total)} tone={s.payable.overdue_total > 0 ? 'red' : undefined} />
          <Stat label="Recebido no mês" value={brl(s.receivedMonth)} tone="green" /><Stat label="Pago no mês" value={brl(s.paidMonth)} />
        </div>
      )}
      <Tabs tabs={[{ id: 'RECEBER', label: 'A receber' }, { id: 'PAGAR', label: 'A pagar' }, { id: 'caixa', label: 'Caixa' }]} value={tab} onChange={setTab} />
      <div style={{ marginTop: 14 }}>{tab === 'caixa' ? <Cash /> : <Entries kind={tab} key={tab} onChanged={reload} />}</div>
    </div>
  );
}

function Entries({ kind, onChanged }: { kind: 'RECEBER' | 'PAGAR'; onChanged: () => void }) {
  const { can } = useApp();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ABERTO');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status, from, to]);
  const { data, error, loading, reload } = useFetch<Paged>(`/finance/entries${qs({ kind, search: q, status, from, to, page, pageSize: 25 })}`);
  const rows = data?.items ?? [];
  const today = todayISO();
  const cols: Col<Row>[] = [
    { key: 'due_date', header: 'Vencimento', render: (r) => <span style={{ color: ['ABERTO', 'PARCIAL'].includes(r.status) && r.due_date < today ? 'var(--red)' : undefined }}>{fmtDate(r.due_date)}</span> },
    { key: 'description', header: 'Descrição', render: (r) => <div>{r.description}<div className="hint">{r.category ?? ''}</div></div> },
    { key: 'party', header: kind === 'RECEBER' ? 'Cliente' : 'Fornecedor / favorecido', render: (r) => r.customer_name ?? r.supplier_name ?? r.employee_name ?? '—' },
    { key: 'amount_cents', header: 'Valor', align: 'r', render: (r) => brl(r.amount_cents) },
    { key: 'open', header: 'Em aberto', align: 'r', render: (r) => (r.status === 'CANCELADO' ? '—' : <span>{brl(r.amount_cents - r.paid_cents)}{r.late?.days > 0 && <div className="hint" style={{ color: 'var(--red)' }}>+{brl(r.late.fee + r.late.interest)} ({r.late.days}d)</div>}</span>) },
    { key: 'status', header: 'Situação', render: (r) => <StatusBadge status={r.status === 'ABERTO' && r.due_date < today ? 'VENCIDO' : r.status} label={r.status === 'ABERTO' && r.due_date < today ? 'Vencido' : undefined} /> },
  ];
  return (
    <div>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar descrição ou nome…" />
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="ABERTO">Em aberto</option><option value="VENCIDO">Vencidos</option><option value="PAGO">Pagos</option><option value="CANCELADO">Cancelados</option></select>
        <input type="date" className="input" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Vencimento de" />
        <input type="date" className="input" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Vencimento até" />
        {can('finance', 'w') && <Btn variant="primary" onClick={() => setCreating(true)} style={{ marginLeft: 'auto' }}><Plus size={15} /> Novo lançamento</Btn>}
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={rows} onRowClick={(r) => setOpen(r.id)} empty="Nenhum título encontrado." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
      {open && <EntryModal id={open} onClose={() => setOpen(null)} onChanged={() => { void reload(); onChanged(); }} />}
      {creating && <NewEntry kind={kind} onClose={() => setCreating(false)} onDone={() => { setCreating(false); void reload(); onChanged(); }} />}
    </div>
  );
}

function EntryModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { can } = useApp();
  const confirm = useConfirm();
  const { run, busy } = useAction();
  const { data: e, reload } = useFetch<Row>(`/finance/entries/${id}`);
  const [pay, setPay] = useState<{ amount: number; method: string; interest: number; discount: number; paidAt: string } | null>(null);
  if (!e) return <Modal title="Título" onClose={onClose}><Loading /></Modal>;
  const remaining = e.amount_cents - e.paid_cents;
  const active = ['ABERTO', 'PARCIAL'].includes(e.status);
  const startPay = () => {
    const late = e.late ?? { fee: 0, interest: 0 };
    const extra = late.fee + late.interest;
    setPay({ amount: remaining + extra, method: e.kind === 'RECEBER' ? 'PIX' : 'TRANSFERENCIA', interest: extra, discount: 0, paidAt: todayISO() });
  };
  const principal = pay ? pay.amount - pay.interest + pay.discount : 0;
  return (
    <Modal title={e.description} size="lg" onClose={onClose} footer={<>
      {e.paid_cents === 0 && active && can('finance', 'w') && !['SALE', 'PURCHASE', 'WORKORDER'].includes(e.ref_type ?? '') && <Btn variant="danger" loading={busy} style={{ marginRight: 'auto' }} onClick={async () => { if (await confirm('Cancelar este título?', { danger: true, confirm: 'Cancelar título' }) && (await run(() => POST(`/finance/entries/${id}/cancel`), 'Título cancelado.'))) { void reload(); onChanged(); } }}>Cancelar título</Btn>}
      {active && can('finance', 'w') && !pay && <Btn variant="primary" onClick={startPay}>{e.kind === 'RECEBER' ? 'Receber' : 'Pagar'}</Btn>}
    </>}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <StatusBadge status={e.status} /><span>{e.customer_name ?? e.supplier_name ?? ''}</span><span className="hint">Vence em {fmtDate(e.due_date)}</span>
        {e.installments > 1 && <span className="badge">Parcela {e.installment_no}/{e.installments}</span>}
      </div>
      <div className="stats" style={{ marginBottom: 12 }}>
        <Stat label="Valor" value={brl(e.amount_cents)} /><Stat label="Pago" value={brl(e.paid_cents)} tone="green" /><Stat label="Em aberto" value={brl(remaining)} />
        {e.late?.days > 0 && active && <Stat label={`Atraso de ${e.late.days} dia(s)`} value={brl(e.late.fee + e.late.interest)} sub={`Multa ${brl(e.late.fee)} + juros ${brl(e.late.interest)}`} tone="red" />}
      </div>
      {pay && (
        <div className="card card-pad" style={{ background: 'var(--surface-2)', marginBottom: 12 }}>
          <div className="grid-form" style={{ gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
            <Field label="Valor movimentado"><MoneyInput value={pay.amount} onChange={(c) => setPay({ ...pay, amount: c })} /></Field>
            <Field label="Juros/multa incluídos"><MoneyInput value={pay.interest} onChange={(c) => setPay({ ...pay, interest: c })} /></Field>
            <Field label="Desconto concedido"><MoneyInput value={pay.discount} onChange={(c) => setPay({ ...pay, discount: c })} /></Field>
            <Field label="Forma"><select className="select" value={pay.method} onChange={(ev) => setPay({ ...pay, method: ev.target.value })}>{PAYMENT_METHODS.filter((m) => m.value !== 'CREDIARIO').map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></Field>
            <Field label="Data"><input type="date" className="input" value={pay.paidAt} onChange={(ev) => setPay({ ...pay, paidAt: ev.target.value })} /></Field>
            <div className="hint" style={{ alignSelf: 'end' }}>Baixa do principal: <strong>{brl(principal)}</strong> de {brl(remaining)}{principal < remaining && principal > 0 ? ' (parcial)' : ''}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10 }}>
            <Btn onClick={() => setPay(null)}>Voltar</Btn>
            <Btn variant="primary" loading={busy} disabled={principal <= 0 || principal > remaining} onClick={async () => { if (await run(() => POST(`/finance/entries/${id}/pay`, { amountCents: pay.amount, method: pay.method, interestCents: pay.interest, discountCents: pay.discount, paidAt: pay.paidAt }), 'Baixa registrada.')) { setPay(null); void reload(); onChanged(); } }}>Confirmar baixa</Btn>
          </div>
        </div>
      )}
      <h3 style={{ fontSize: 13, margin: '8px 0' }}>Baixas</h3>
      <DataTable cols={[
        { key: 'paid_at', header: 'Data', render: (p) => fmtDateTime(p.paid_at) }, { key: 'method', header: 'Forma', render: (p) => methodLabel(p.method) },
        { key: 'amount_cents', header: 'Valor', align: 'r', render: (p) => <span style={{ textDecoration: p.reversed ? 'line-through' : undefined }}>{brl(p.amount_cents)}</span> },
        { key: 'interest_cents', header: 'Juros', align: 'r', render: (p) => (p.interest_cents ? brl(p.interest_cents) : '—') }, { key: 'rv', header: '', render: (p) => (p.reversed ? <span className="badge badge-red">Estornada</span> : null) },
      ]} rows={e.payments} empty="Nenhuma baixa registrada." />
    </Modal>
  );
}

function NewEntry({ kind, onClose, onDone }: { kind: 'RECEBER' | 'PAGAR'; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ description: '', category: '', party: null as string | null, amount: 0, installments: 1, firstDue: todayISO(), notes: '' });
  return (
    <Modal title={kind === 'RECEBER' ? 'Novo recebimento' : 'Nova despesa'} onClose={onClose} footer={<><Btn onClick={onClose}>Cancelar</Btn><Btn variant="primary" loading={busy} disabled={!f.description.trim() || f.amount <= 0} onClick={async () => { if (await run(() => POST('/finance/entries', { kind, description: f.description, category: f.category, customerId: kind === 'RECEBER' ? f.party : undefined, supplierId: kind === 'PAGAR' ? f.party : undefined, amountCents: f.amount, installments: f.installments, firstDue: f.firstDue, notes: f.notes }), 'Lançamento criado.')) onDone(); }}>Salvar</Btn></>}>
      <div className="grid-form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Field label="Descrição *" className="span-2"><input className="input" autoFocus value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder={kind === 'PAGAR' ? 'Ex.: Aluguel, energia, internet' : 'Ex.: Serviço avulso'} /></Field>
        <Field label="Categoria"><input className="input" list="cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /><datalist id="cats">{(kind === 'PAGAR' ? ['Aluguel', 'Energia', 'Água', 'Internet', 'Impostos', 'Salários', 'Marketing', 'Manutenção', 'Outros'] : ['Serviços', 'Vendas', 'Outros']).map((c) => <option key={c} value={c} />)}</datalist></Field>
        <Field label={kind === 'RECEBER' ? 'Cliente' : 'Fornecedor'}><EntitySelect entity={kind === 'RECEBER' ? 'customers' : 'suppliers'} value={f.party} onChange={(p) => setF({ ...f, party: p })} placeholder="Opcional" /></Field>
        <Field label="Valor total *"><MoneyInput value={f.amount} onChange={(c) => setF({ ...f, amount: c })} /></Field>
        <Field label="Parcelas"><NumInput value={f.installments} min={1} onChange={(n) => setF({ ...f, installments: Math.max(1, Math.min(60, Math.round(n) || 1)) })} /></Field>
        <Field label="1º vencimento *"><input type="date" className="input" value={f.firstDue} onChange={(e) => setF({ ...f, firstDue: e.target.value })} /></Field>
        <Field label="Observações"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function Cash() {
  const { can } = useApp();
  const canWrite = can('cash', 'w');
  const { run, busy } = useAction();
  const { data, error, reload } = useFetch<Row>('/cash/current');
  const { data: hist, reload: reloadHist } = useFetch<Row[]>('/cash/sessions');
  const [opening, setOpening] = useState(0);
  const [mov, setMov] = useState<'SANGRIA' | 'SUPRIMENTO' | null>(null);
  const [closing, setClosing] = useState(false);
  const [result, setResult] = useState<Row | null>(null);
  const after = () => { void reload(); void reloadHist(); };
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Loading />;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {!data.session ? (
        <div className="card card-pad" style={{ maxWidth: 420 }}>
          <h3 style={{ marginTop: 0 }}>Caixa fechado</h3>
          {canWrite ? (
            <>
              <Field label="Troco inicial (dinheiro na gaveta)"><MoneyInput value={opening} onChange={setOpening} /></Field>
              <Btn variant="primary" loading={busy} style={{ marginTop: 12 }} onClick={async () => { if (await run(() => POST('/cash/open', { openingCents: opening }), 'Caixa aberto.')) after(); }}>Abrir caixa</Btn>
            </>
          ) : <div className="hint">Seu perfil não pode abrir o caixa.</div>}
        </div>
      ) : (
        <>
          <div className="stats">
            <Stat label="Aberto desde" value={fmtDateTime(data.session.opened_at)} />
            <Stat label="Troco inicial" value={brl(data.session.opening_cents)} />
            <Stat label="Dinheiro esperado na gaveta" value={brl(data.expectedCents)} tone="green" />
            {data.byMethod.filter((m: Row) => m.method !== 'DINHEIRO').map((m: Row) => <Stat key={m.method} label={methodLabel(m.method)} value={brl(m.total)} />)}
          </div>
          {canWrite && <div style={{ display: 'flex', gap: 8 }}><Btn onClick={() => setMov('SUPRIMENTO')}>Suprimento</Btn><Btn onClick={() => setMov('SANGRIA')}>Sangria</Btn><Btn variant="danger" onClick={() => setClosing(true)}>Fechar caixa</Btn></div>}
          <div className="card"><DataTable cols={[
            { key: 'created_at', header: 'Hora', render: (m) => fmtDateTime(m.created_at) }, { key: 'type', header: 'Tipo', render: (m) => <span className="badge">{({ RECEBIMENTO: 'Recebimento', PAGAMENTO: 'Pagamento', SANGRIA: 'Sangria', SUPRIMENTO: 'Suprimento', ESTORNO: 'Estorno' } as Record<string, string>)[m.type]}</span> },
            { key: 'method', header: 'Forma', render: (m) => methodLabel(m.method) }, { key: 'note', header: 'Descrição', render: (m) => m.note ?? '—' },
            { key: 'amount_cents', header: 'Valor', align: 'r', render: (m) => <span style={{ color: m.amount_cents < 0 ? 'var(--red)' : 'var(--green)' }}>{brl(m.amount_cents)}</span> },
          ]} rows={data.movements} empty="Sem movimentações neste caixa." /></div>
        </>
      )}
      {result && <div className="card card-pad"><strong>Caixa fechado.</strong> Esperado {brl(result.expectedCents)} · contado {brl(result.countedCents)} · diferença <strong style={{ color: result.differenceCents === 0 ? 'var(--green)' : 'var(--red)' }}>{brl(result.differenceCents)}</strong></div>}
      <div>
        <h3 style={{ fontSize: 14 }}>Histórico de caixas</h3>
        <div className="card"><DataTable cols={[
          { key: 'opened_at', header: 'Abertura', render: (s) => fmtDateTime(s.opened_at) }, { key: 'closed_at', header: 'Fechamento', render: (s) => (s.closed_at ? fmtDateTime(s.closed_at) : <span className="badge badge-blue">Aberto</span>) },
          { key: 'opened_by_name', header: 'Operador', render: (s) => s.opened_by_name ?? '—' }, { key: 'expected', header: 'Esperado', align: 'r', render: (s) => (s.expected_cents === null ? '—' : brl(s.expected_cents)) },
          { key: 'counted', header: 'Contado', align: 'r', render: (s) => (s.counted_cents === null ? '—' : brl(s.counted_cents)) },
          { key: 'diff', header: 'Diferença', align: 'r', render: (s) => (s.counted_cents === null ? '—' : <span style={{ color: s.counted_cents - s.expected_cents === 0 ? undefined : 'var(--red)' }}>{brl(s.counted_cents - s.expected_cents)}</span>) },
        ]} rows={hist ?? []} empty="Nenhum caixa aberto até hoje." /></div>
      </div>
      {mov && <MovModal type={mov} onClose={() => setMov(null)} onDone={() => { setMov(null); after(); }} />}
      {closing && <CloseModal expected={data.expectedCents} onClose={() => setClosing(false)} onDone={(r) => { setClosing(false); setResult(r); after(); }} />}
    </div>
  );
}

function MovModal({ type, onClose, onDone }: { type: 'SANGRIA' | 'SUPRIMENTO'; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  return (
    <Modal title={type === 'SANGRIA' ? 'Sangria (retirada)' : 'Suprimento (reforço de troco)'} onClose={onClose} footer={<><Btn onClick={onClose}>Cancelar</Btn><Btn variant="primary" loading={busy} disabled={amount <= 0 || !note.trim()} onClick={async () => { if (await run(() => POST('/cash/movement', { type, amountCents: amount, note }), 'Movimento registrado.')) onDone(); }}>Confirmar</Btn></>}>
      <Field label="Valor"><MoneyInput value={amount} onChange={setAmount} /></Field>
      <Field label="Motivo *" className=""><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: depósito no banco, troco" /></Field>
    </Modal>
  );
}

function CloseModal({ expected, onClose, onDone }: { expected: number; onClose: () => void; onDone: (r: Row) => void }) {
  const { run, busy } = useAction();
  const [counted, setCounted] = useState(expected);
  const [note, setNote] = useState('');
  return (
    <Modal title="Fechar caixa" onClose={onClose} footer={<><Btn onClick={onClose}>Voltar</Btn><Btn variant="danger" loading={busy} onClick={async () => { const r = await run(() => POST<Row>('/cash/close', { countedCents: counted, note }), 'Caixa fechado.'); if (r) onDone(r); }}>Fechar caixa</Btn></>}>
      <p style={{ marginTop: 0 }}>Dinheiro esperado na gaveta: <strong>{brl(expected)}</strong></p>
      <Field label="Dinheiro contado"><MoneyInput value={counted} onChange={setCounted} /></Field>
      <div className="hint" style={{ margin: '6px 0 10px', color: counted === expected ? 'var(--green)' : 'var(--red)' }}>Diferença: {brl(counted - expected)}</div>
      <Field label="Observação"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}
