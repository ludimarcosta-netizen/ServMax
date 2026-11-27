import { useEffect, useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import { POST, PUT, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp, useToast } from '../lib/app';
import { todayISO } from '../lib/dates';
import { STATUS_LABEL, WORK_ORDER_FLOW, brl, fmtDate, fmtQty } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, NumInput, PageHead, Pager, SearchInput, StatusBadge, Tabs, useConfirm, type Col } from '../ui/kit';
import { EntitySelect, LineItems, fromDocItems, linesPayload, linesSubtotal, type LineItem } from '../ui/forms';
import { PayModal } from './Sales';
import { PrintModal } from '../ui/print';

const BOARD = ['ABERTA', 'EM_ANALISE', 'AGUARDANDO_APROVACAO', 'AGUARDANDO_PECA', 'EM_EXECUCAO', 'CONCLUIDA'];
const PRIORITY: Record<string, string> = { BAIXA: 'Baixa', NORMAL: 'Normal', ALTA: 'Alta', URGENTE: 'Urgente' };

export default function WorkOrders() {
  const { can, osLabel, osPlural } = useApp();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status, view]);
  const { data, error, loading, reload } = useFetch<Paged>(`/workorders${qs({ search: q, status: view === 'list' ? status : '', page: view === 'list' ? page : 1, pageSize: view === 'list' ? 25 : 200 })}`);
  const cols: Col<Row>[] = [
    { key: 'number', header: 'Nº', render: (r) => <strong>{r.number}</strong> },
    { key: 'customer_name', header: 'Cliente' }, { key: 'equipment', header: 'Equipamento', render: (r) => r.equipment ?? '—' },
    { key: 'technician_name', header: 'Técnico', render: (r) => r.technician_name ?? '—' },
    { key: 'promised_date', header: 'Prazo', render: (r) => fmtDate(r.promised_date) },
    { key: 'total_cents', header: 'Total', align: 'r', render: (r) => brl(r.total_cents) },
    { key: 'status', header: 'Situação', render: (r) => <StatusBadge status={r.status} /> },
  ];
  const today = todayISO();
  return (
    <div>
      <PageHead title={osPlural} sub="Do recebimento à entrega: diagnóstico, peças, mão de obra, garantia e cobrança.">
        {can('workorders', 'w') && <Btn variant="primary" onClick={() => setOpen('new')}><Plus size={15} /> Nova {osLabel.toLowerCase()}</Btn>}
      </PageHead>
      <div className="toolbar">
        <Tabs tabs={[{ id: 'board', label: 'Quadro' }, { id: 'list', label: 'Lista completa' }]} value={view} onChange={setView} />
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por número, cliente, equipamento, série…" />
        {view === 'list' && <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todas</option>{Object.keys(WORK_ORDER_FLOW).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>}
      </div>
      {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : view === 'board' ? (
        <div className="kanban">
          {BOARD.map((st) => {
            const list = (data?.items ?? []).filter((w) => w.status === st);
            return (
              <div key={st} className="kcol">
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 4px' }}><StatusBadge status={st} /><span className="hint">{list.length}</span></div>
                {list.map((w) => (
                  <div key={w.id} className="kcard" tabIndex={0} role="button" onClick={() => setOpen(w.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(w.id); }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}><strong>{w.number}</strong>{w.priority !== 'NORMAL' && <StatusBadge status={w.priority} label={PRIORITY[w.priority]} />}</div>
                    <div>{w.customer_name}</div>
                    <div className="hint">{w.equipment ?? 'Sem equipamento'}</div>
                    <div className="hint" style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: w.promised_date && w.promised_date < today && st !== 'CONCLUIDA' ? 'var(--red)' : undefined }}>{w.promised_date ? `Prazo ${fmtDate(w.promised_date)}` : ''}</span><span className="num">{brl(w.total_cents)}</span></div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card">
          <DataTable cols={cols} rows={data?.items ?? []} onRowClick={(r) => setOpen(r.id)} empty="Nada encontrado." />
          {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
        </div>
      )}
      {open && <WorkOrderModal id={open === 'new' ? null : open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

function WorkOrderModal({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const { can, osLabel, me } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const { run, busy } = useAction();
  const { data, reload } = useFetch<Row>(id ? `/workorders/${id}` : null);
  const [w, setW] = useState<Row | null>(null);
  const [editing, setEditing] = useState(!id);
  const [paying, setPaying] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [f, setF] = useState({ customerId: null as string | null, technicianId: null as string | null, priority: 'NORMAL', equipment: '', brand: '', model: '', serial: '', accessories: '', problem: '', diagnosis: '', solution: '', promisedDate: '', warrantyDays: Number(me?.settings.config?.defaultWarrantyDays ?? 90), discount: 0, notes: '' });
  const [items, setItems] = useState<LineItem[]>([]);
  useEffect(() => { if (data) setW(data); }, [data]);

  const startEdit = (d: Row) => {
    setF({ customerId: d.customer_id, technicianId: d.technician_id, priority: d.priority, equipment: d.equipment ?? '', brand: d.brand ?? '', model: d.model ?? '', serial: d.serial ?? '', accessories: d.accessories ?? '', problem: d.problem, diagnosis: d.diagnosis ?? '', solution: d.solution ?? '', promisedDate: d.promised_date ?? '', warrantyDays: d.warranty_days, discount: d.discount_cents, notes: d.notes ?? '' });
    setItems(fromDocItems(d.items));
    setEditing(true);
  };
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const save = async () => {
    const body = { ...f, discountCents: f.discount, promisedDate: f.promisedDate || undefined, items: linesPayload(items) };
    const r = await run(() => (id ? PUT<Row>(`/workorders/${id}`, body) : POST<Row>('/workorders', body)), `${osLabel} salva.`);
    if (r) { onChanged(); if (!id) onClose(); else { setW(r); setEditing(false); void reload(); } }
  };
  const move = async (to: string) => {
    if (to === 'CANCELADA' && !(await confirm(`Cancelar esta ${osLabel.toLowerCase()}?`, { danger: true, confirm: 'Cancelar' }))) return;
    const r = await run(() => POST<Row>(`/workorders/${id}/status`, { to }));
    if (r) { setW(r); onChanged(); }
  };
  const refine = async () => {
    const r = await run(() => POST<Row>('/ai/refine-text', { text: f.problem, context: 'relato de defeito em ordem de serviço' }));
    if (r) { set('problem', r.text); toast(r.aiGenerated ? 'Texto melhorado com IA.' : 'IA não configurada; apenas ajustei a pontuação.', 'info'); }
  };

  if (id && !w) return <Modal title={osLabel} onClose={onClose}><Loading /></Modal>;

  if (editing) {
    return (
      <Modal title={id ? `Editar ${w?.number}` : `Nova ${osLabel.toLowerCase()}`} size="xl" onClose={onClose} footer={<>
        <Btn onClick={() => (id ? setEditing(false) : onClose())}>Cancelar</Btn>
        <Btn variant="primary" loading={busy} disabled={!f.customerId || !f.problem.trim() || items.some((i) => !(i.qty > 0) || !i.description.trim())} onClick={save}>Salvar</Btn>
      </>}>
        <div className="grid-form">
          <Field label="Cliente *"><EntitySelect entity="customers" value={f.customerId} onChange={(c) => set('customerId', c)} placeholder="Selecione o cliente" /></Field>
          <Field label="Técnico responsável"><EntitySelect entity="employees" value={f.technicianId} onChange={(c) => set('technicianId', c)} placeholder="Técnico" /></Field>
          <Field label="Prioridade"><select className="select" value={f.priority} onChange={(e) => set('priority', e.target.value)}>{Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Equipamento / item"><input className="input" value={f.equipment} onChange={(e) => set('equipment', e.target.value)} placeholder="Ex.: Notebook, Ar-condicionado" /></Field>
          <Field label="Marca"><input className="input" value={f.brand} onChange={(e) => set('brand', e.target.value)} /></Field>
          <Field label="Modelo"><input className="input" value={f.model} onChange={(e) => set('model', e.target.value)} /></Field>
          <Field label="Nº de série"><input className="input" value={f.serial} onChange={(e) => set('serial', e.target.value)} /></Field>
          <Field label="Acessórios entregues"><input className="input" value={f.accessories} onChange={(e) => set('accessories', e.target.value)} placeholder="Carregador, capa…" /></Field>
          <Field label="Prazo prometido"><input type="date" className="input" value={f.promisedDate} onChange={(e) => set('promisedDate', e.target.value)} /></Field>
          <Field label={`Defeito / solicitação *`} className="span-3"><textarea className="textarea" value={f.problem} onChange={(e) => set('problem', e.target.value)} /><div style={{ marginTop: 4 }}><Btn small disabled={!f.problem.trim()} loading={busy} onClick={refine}><Sparkles size={13} /> Melhorar texto (IA)</Btn></div></Field>
          <Field label="Diagnóstico" className="span-3"><textarea className="textarea" value={f.diagnosis} onChange={(e) => set('diagnosis', e.target.value)} /></Field>
          <Field label="Solução aplicada" className="span-3"><textarea className="textarea" value={f.solution} onChange={(e) => set('solution', e.target.value)} /></Field>
        </div>
        <div style={{ margin: '14px 0 6px' }}><strong>Peças e serviços</strong></div>
        <LineItems items={items} onChange={setItems} freeKinds={[{ value: 'SERVICO', label: 'Mão de obra / serviço' }, { value: 'AVULSO', label: 'Peça / item avulso' }]} />
        <div className="grid-form" style={{ marginTop: 14 }}>
          <Field label="Desconto"><MoneyInput value={f.discount} onChange={(c) => set('discount', c)} /></Field>
          <Field label="Garantia (dias)"><NumInput value={f.warrantyDays} onChange={(n) => set('warrantyDays', n || 0)} /></Field>
          <div style={{ textAlign: 'right' }}><strong style={{ fontSize: 20 }}>Total {brl(Math.max(0, linesSubtotal(items) - f.discount))}</strong></div>
          <Field label="Observações internas" className="span-3"><input className="input" value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
      </Modal>
    );
  }

  const d = w!;
  const next = (WORK_ORDER_FLOW[d.status] ?? []).filter((s) => s !== 'ENTREGUE');
  const locked = ['ENTREGUE', 'CANCELADA', 'CONCLUIDA'].includes(d.status);
  const doc = (
    <>
      <div>{d.number} · aberta em {fmtDate(d.created_at)}{d.promised_date ? ` · prazo ${fmtDate(d.promised_date)}` : ''}</div>
      <div>Cliente: {d.customer_name}{d.customer_phone ? ` · ${d.customer_phone}` : ''}</div>
      <div>Equipamento: {[d.equipment, d.brand, d.model].filter(Boolean).join(' ') || '—'}{d.serial ? ` · Série ${d.serial}` : ''}{d.accessories ? ` · Acessórios: ${d.accessories}` : ''}</div>
      <p><strong>Defeito relatado:</strong> {d.problem}</p>
      {d.diagnosis && <p><strong>Diagnóstico:</strong> {d.diagnosis}</p>}{d.solution && <p><strong>Solução:</strong> {d.solution}</p>}
      <table><thead><tr><th>Descrição</th><th className="r">Qtd</th><th className="r">Valor un.</th><th className="r">Total</th></tr></thead><tbody>{d.items.map((i: Row) => <tr key={i.id}><td>{i.description}</td><td className="r">{fmtQty(i.qty)}</td><td className="r">{brl(i.unit_price_cents)}</td><td className="r">{brl(i.total_cents)}</td></tr>)}</tbody></table>
      <div className="r"><strong>Total: {brl(d.total_cents)}</strong></div>
      <p style={{ fontSize: 12 }}>Garantia de {d.warranty_days} dias sobre o serviço{d.warranty_until ? ` (até ${fmtDate(d.warranty_until)})` : ' a partir da entrega'}.</p>
      <p style={{ marginTop: 28 }}>______________________________________<br />Assinatura do cliente</p>
    </>
  );
  if (printing) return <PrintModal title={`${osLabel} ${d.number}`} onClose={() => setPrinting(false)}>{doc}</PrintModal>;

  return (
    <Modal title={`${osLabel} ${d.number}`} size="lg" onClose={onClose} footer={<>
      {!locked && can('workorders', 'w') && <Btn onClick={() => startEdit(d)} style={{ marginRight: 'auto' }}>Editar</Btn>}
      <Btn onClick={() => setPrinting(true)}>Imprimir</Btn>
      {d.status === 'CONCLUIDA' && can('workorders', 'w') && <Btn variant="primary" onClick={() => setPaying(true)}>Entregar e receber</Btn>}
    </>}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <StatusBadge status={d.status} />{d.priority !== 'NORMAL' && <StatusBadge status={d.priority} label={PRIORITY[d.priority]} />}
        <span>Cliente: <strong>{d.customer_name}</strong></span>{d.technician_name && <span>Técnico: <strong>{d.technician_name}</strong></span>}
        {d.warranty_until && <span className="badge badge-green">Garantia até {fmtDate(d.warranty_until)}</span>}
      </div>
      <div className="grid-form" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 12 }}>
        <div><div className="label">Equipamento</div>{[d.equipment, d.brand, d.model].filter(Boolean).join(' ') || '—'}{d.serial ? ` · ${d.serial}` : ''}</div>
        <div><div className="label">Prazo</div>{fmtDate(d.promised_date)}</div>
        <div className="span-2"><div className="label">Defeito relatado</div>{d.problem}</div>
        {d.diagnosis && <div className="span-2"><div className="label">Diagnóstico</div>{d.diagnosis}</div>}
        {d.solution && <div className="span-2"><div className="label">Solução</div>{d.solution}</div>}
      </div>
      <DataTable cols={[{ key: 'description', header: 'Peças e serviços' }, { key: 'qty', header: 'Qtd', align: 'r', render: (i) => fmtQty(i.qty) }, { key: 'u', header: 'Valor un.', align: 'r', render: (i) => brl(i.unit_price_cents) }, { key: 't', header: 'Total', align: 'r', render: (i) => brl(i.total_cents) }]} rows={d.items} empty="Sem itens lançados." />
      <div style={{ textAlign: 'right', marginTop: 8 }}>{d.discount_cents > 0 && <div className="hint">Desconto {brl(d.discount_cents)}</div>}<strong style={{ fontSize: 20 }}>{brl(d.total_cents)}</strong></div>
      {can('workorders', 'w') && next.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="label">Mover para</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{next.map((s) => <Btn key={s} small variant={s === 'CANCELADA' ? 'danger' : 'default'} loading={busy} onClick={() => move(s)}>{STATUS_LABEL[s]}</Btn>)}</div>
          {d.status === 'EM_EXECUCAO' && <div className="hint">As peças com estoque são baixadas ao marcar como Concluída.</div>}
        </div>
      )}
      {paying && <PayModal title={`Entrega — ${d.number}`} total={d.total_cents} onClose={() => setPaying(false)} onConfirm={(pays) => POST(`/workorders/${id}/deliver`, { payments: pays })} onDone={() => { setPaying(false); void reload(); onChanged(); }} />}
    </Modal>
  );
}
