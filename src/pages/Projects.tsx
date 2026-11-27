import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { DEL, PATCH, POST, PUT, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { todayISO } from '../lib/dates';
import { STATUS_LABEL, brl, fmtDate, fmtQty } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, MoneyInput, NumInput, PageHead, Pager, SearchInput, Stat, StatusBadge, Tabs, useConfirm, type Col } from '../ui/kit';
import { EntitySelect, ItemPicker } from '../ui/forms';

const PSTATUS = ['PLANEJAMENTO', 'EM_ANDAMENTO', 'PAUSADA', 'CONCLUIDA', 'CANCELADA'];
const COST_KIND: Record<string, string> = { MATERIAL: 'Material', MAO_DE_OBRA: 'Mão de obra', TERCEIRIZADO: 'Terceirizado', OUTRO: 'Outro' };

export default function Projects() {
  const { can } = useApp();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status]);
  const { data, error, loading, reload } = useFetch<Paged>(`/projects${qs({ search: q, status, page, pageSize: 25 })}`);
  const cols: Col<Row>[] = [
    { key: 'number', header: 'Nº', render: (r) => <strong>{r.number}</strong> },
    { key: 'name', header: 'Obra', render: (r) => <div>{r.name}<div className="hint">{r.customer_name ?? 'Sem cliente'}</div></div> },
    { key: 'progress', header: 'Avanço', render: (r) => <div style={{ minWidth: 110 }}><div className="progress"><i style={{ width: `${Math.round(r.progress_pct)}%` }} /></div><div className="hint">{Math.round(r.progress_pct)}%</div></div> },
    { key: 'budget', header: 'Orçado × gasto', align: 'r', render: (r) => <span style={{ color: r.budget_cents > 0 && r.spent_cents > r.budget_cents ? 'var(--red)' : undefined }}>{brl(r.spent_cents)} / {brl(r.budget_cents)}</span> },
    { key: 'contract_cents', header: 'Contrato', align: 'r', render: (r) => brl(r.contract_cents) },
    { key: 'status', header: 'Situação', render: (r) => <StatusBadge status={r.status} /> },
  ];
  return (
    <div>
      <PageHead title="Obras e projetos" sub="Etapas, custos por material e mão de obra, medições faturáveis e margem em tempo real.">
        {can('projects', 'w') && <Btn variant="primary" onClick={() => setOpen('new')}><Plus size={15} /> Nova obra</Btn>}
      </PageHead>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por nome, número ou cliente…" />
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação"><option value="">Todas</option>{PSTATUS.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={data?.items ?? []} onRowClick={(r) => setOpen(r.id)} empty="Nenhuma obra cadastrada." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
      {open === 'new' && <ProjectForm onClose={() => setOpen(null)} onSaved={(id) => { void reload(); setOpen(id); }} />}
      {open && open !== 'new' && <ProjectDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

function ProjectForm({ initial, onClose, onSaved }: { initial?: Row; onClose: () => void; onSaved: (id: string) => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ name: initial?.name ?? '', customerId: (initial?.customer_id ?? null) as string | null, managerId: (initial?.manager_id ?? null) as string | null, address: initial?.address ?? '', status: initial?.status ?? 'PLANEJAMENTO', budget: initial?.budget_cents ?? 0, contract: initial?.contract_cents ?? 0, startDate: initial?.start_date ?? '', endDate: initial?.end_date ?? '', notes: initial?.notes ?? '' });
  const save = async () => {
    const body = { name: f.name, customerId: f.customerId, managerId: f.managerId, address: f.address, status: f.status, budgetCents: f.budget, contractCents: f.contract, startDate: f.startDate || undefined, endDate: f.endDate || undefined, notes: f.notes };
    const r = await run(() => (initial ? PUT<Row>(`/projects/${initial.id}`, body) : POST<Row>('/projects', body)), 'Obra salva.');
    if (r) onSaved(r.id);
  };
  return (
    <Modal title={initial ? 'Editar obra' : 'Nova obra'} size="lg" onClose={onClose} footer={<><Btn onClick={onClose}>Cancelar</Btn><Btn variant="primary" loading={busy} disabled={!f.name.trim()} onClick={save}>Salvar</Btn></>}>
      <div className="grid-form">
        <Field label="Nome da obra *" className="span-2"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Situação"><select className="select" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{PSTATUS.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></Field>
        <Field label="Cliente"><EntitySelect entity="customers" value={f.customerId} onChange={(c) => setF({ ...f, customerId: c })} placeholder="Cliente" /></Field>
        <Field label="Responsável"><EntitySelect entity="employees" value={f.managerId} onChange={(c) => setF({ ...f, managerId: c })} placeholder="Engenheiro / mestre" /></Field>
        <Field label="Endereço da obra"><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Valor do contrato"><MoneyInput value={f.contract} onChange={(c) => setF({ ...f, contract: c })} /></Field>
        <Field label="Orçamento de custo"><MoneyInput value={f.budget} onChange={(c) => setF({ ...f, budget: c })} /></Field>
        <div />
        <Field label="Início"><input type="date" className="input" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
        <Field label="Previsão de término"><input type="date" className="input" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
        <Field label="Observações" className="span-3"><textarea className="textarea" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function ProjectDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { can } = useApp();
  const canWrite = can('projects', 'w');
  const confirm = useConfirm();
  const { run, busy } = useAction();
  const { data, reload, setData } = useFetch<Row>(`/projects/${id}`);
  const [tab, setTab] = useState<'resumo' | 'etapas' | 'custos' | 'medicoes'>('resumo');
  const [editing, setEditing] = useState(false);
  if (!data) return <Modal title="Obra" onClose={onClose}><Loading /></Modal>;
  const p = data;
  const t = p.totals;
  const act = async (fn: () => Promise<Row>, ok?: string) => { const r = await run(fn, ok); if (r) { setData(r); onChanged(); } };
  const locked = ['CONCLUIDA', 'CANCELADA'].includes(p.status);

  return (
    <Modal title={`${p.number} — ${p.name}`} size="xl" onClose={onClose} footer={canWrite ? <Btn onClick={() => setEditing(true)} style={{ marginRight: 'auto' }}>Editar dados da obra</Btn> : undefined}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <StatusBadge status={p.status} /><span>Cliente: <strong>{p.customer_name ?? '—'}</strong></span>{p.manager_name && <span>Responsável: <strong>{p.manager_name}</strong></span>}
        {p.address && <span className="hint">{p.address}</span>}<span className="hint">{fmtDate(p.start_date)} → {fmtDate(p.end_date)}</span>
      </div>
      <Tabs tabs={[{ id: 'resumo', label: 'Resumo' }, { id: 'etapas', label: `Etapas (${p.stages.length})` }, { id: 'custos', label: `Custos (${p.costs.length})` }, { id: 'medicoes', label: `Medições (${p.measurements.length})` }]} value={tab} onChange={setTab} />
      <div style={{ marginTop: 14 }}>
        {tab === 'resumo' && (
          <div>
            <div className="stats">
              <Stat label="Contrato" value={brl(p.contract_cents)} sub={`Medido ${brl(t.measured_cents)} · faturado ${brl(t.billed_cents)}`} />
              <Stat label="Custo realizado" value={brl(t.spent_cents)} sub={`Orçado ${brl(t.budget_cents)}`} tone={t.budget_cents > 0 && t.spent_cents > t.budget_cents ? 'red' : undefined} />
              <Stat label="Saldo do orçamento" value={brl(t.balance_cents)} tone={t.balance_cents < 0 ? 'red' : 'green'} />
              <Stat label="Margem atual" value={brl(t.margin_cents)} sub="contrato − custo realizado" tone={t.margin_cents < 0 ? 'red' : undefined} />
            </div>
            <div style={{ marginTop: 14 }}><div className="label">Avanço físico médio — {t.progress_pct}%</div><div className="progress"><i style={{ width: `${t.progress_pct}%` }} /></div></div>
            {p.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{p.notes}</p>}
          </div>
        )}
        {tab === 'etapas' && <Stages p={p} canWrite={canWrite && !locked} act={act} busy={busy} confirm={confirm} />}
        {tab === 'custos' && <Costs p={p} canWrite={canWrite && !locked} act={act} />}
        {tab === 'medicoes' && <Measurements p={p} canWrite={canWrite} act={act} />}
      </div>
      {editing && <ProjectForm initial={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); onChanged(); }} />}
    </Modal>
  );
}

type Act = (fn: () => Promise<Row>, ok?: string) => Promise<void>;

function Stages({ p, canWrite, act, confirm }: { p: Row; canWrite: boolean; act: Act; busy: boolean; confirm: ReturnType<typeof useConfirm> }) {
  const [name, setName] = useState('');
  const [budget, setBudget] = useState(0);
  return (
    <div>
      {canWrite && (
        <div className="toolbar"><input className="input" style={{ maxWidth: 280 }} placeholder="Nova etapa (ex.: Fundação)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome da etapa" />
          <div style={{ width: 150 }}><MoneyInput value={budget} onChange={setBudget} placeholder="Orçamento" /></div>
          <Btn variant="primary" disabled={!name.trim()} onClick={() => act(() => POST<Row>(`/projects/${p.id}/stages`, { name, budgetCents: budget }), 'Etapa criada.').then(() => { setName(''); setBudget(0); })}><Plus size={14} /> Adicionar</Btn></div>
      )}
      <DataTable cols={[
        { key: 'name', header: 'Etapa', render: (s) => <strong>{s.name}</strong> },
        { key: 'progress', header: 'Avanço', render: (s) => canWrite ? <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="range" min={0} max={100} step={5} value={s.progress_pct} aria-label={`Avanço de ${s.name}`} onChange={(e) => void act(() => PATCH<Row>(`/projects/${p.id}/stages/${s.id}`, { progressPct: Number(e.target.value) }))} /><span className="num">{s.progress_pct}%</span></div> : `${s.progress_pct}%` },
        { key: 'status', header: 'Situação', render: (s) => <StatusBadge status={s.status} /> },
        { key: 'budget_cents', header: 'Orçado', align: 'r', render: (s) => brl(s.budget_cents) },
        { key: 'cost_cents', header: 'Gasto', align: 'r', render: (s) => <span style={{ color: s.budget_cents > 0 && s.cost_cents > s.budget_cents ? 'var(--red)' : undefined }}>{brl(s.cost_cents)}</span> },
        ...(canWrite ? [{ key: 'x', header: '', render: (s: Row) => <Btn variant="ghost" small icon aria-label="Excluir etapa" onClick={async () => { if (await confirm(`Excluir a etapa "${s.name}"?`, { danger: true, confirm: 'Excluir' })) void act(() => DEL<Row>(`/projects/${p.id}/stages/${s.id}`)); }}><Trash2 size={14} /></Btn> }] : []),
      ]} rows={p.stages} empty="Nenhuma etapa. Divida a obra em etapas para acompanhar o avanço." />
    </div>
  );
}

function Costs({ p, canWrite, act }: { p: Row; canWrite: boolean; act: Act }) {
  const [f, setF] = useState({ kind: 'MATERIAL', variantId: null as string | null, description: '', qty: 1, unitCost: 0, stageId: '', supplierId: null as string | null, date: todayISO() });
  const [stockCost, setStockCost] = useState(false);
  const reset = () => { setF({ ...f, variantId: null, description: '', qty: 1, unitCost: 0 }); setStockCost(false); };
  const ok = (f.variantId || f.description.trim()) && f.qty > 0;
  return (
    <div>
      {canWrite && (
        <div className="card card-pad" style={{ background: 'var(--surface-2)', marginBottom: 12 }}>
          <div className="grid-form" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', alignItems: 'end' }}>
            <Field label="Tipo"><select className="select" value={f.kind} onChange={(e) => { setF({ ...f, kind: e.target.value, variantId: null }); setStockCost(false); }}>{Object.entries(COST_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Etapa"><select className="select" value={f.stageId} onChange={(e) => setF({ ...f, stageId: e.target.value })}><option value="">Sem etapa</option>{p.stages.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="Data"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Fornecedor"><EntitySelect entity="suppliers" value={f.supplierId} onChange={(s) => setF({ ...f, supplierId: s })} placeholder="Opcional" /></Field>
            {f.kind === 'MATERIAL' && <Field label="Material do estoque (baixa saldo)" className="span-2"><ItemPicker kind="PRODUTO" placeholder={f.variantId ? f.description : 'Buscar material no estoque…'} onPick={(v) => { setF({ ...f, variantId: v.variant_id, description: v.label ? `${v.name} — ${v.label}` : v.name, unitCost: v.cost_cents }); setStockCost(true); }} /></Field>}
            <Field label="Descrição" className={f.kind === 'MATERIAL' ? '' : 'span-2'}><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value, variantId: stockCost ? f.variantId : null })} placeholder="O que foi gasto" /></Field>
            <Field label="Quantidade"><NumInput value={f.qty} min={0.001} step={1} onChange={(n) => setF({ ...f, qty: n })} /></Field>
            <Field label="Custo unitário"><MoneyInput value={f.unitCost} onChange={(c) => setF({ ...f, unitCost: c })} /></Field>
            <Btn variant="primary" disabled={!ok} onClick={() => act(() => POST<Row>(`/projects/${p.id}/costs`, { kind: f.kind, variantId: f.variantId || undefined, description: f.description, qty: f.qty, unitCostCents: f.unitCost, stageId: f.stageId || undefined, supplierId: f.supplierId || undefined, date: f.date }), 'Custo lançado.').then(reset)}>Lançar custo</Btn>
          </div>
        </div>
      )}
      <DataTable cols={[
        { key: 'date', header: 'Data', render: (c) => fmtDate(c.date) }, { key: 'kind', header: 'Tipo', render: (c) => <span className="badge">{COST_KIND[c.kind]}</span> },
        { key: 'description', header: 'Descrição', render: (c) => <div>{c.description}{c.variant_id && <span className="hint"> · do estoque</span>}<div className="hint">{[c.stage_name, c.supplier_name].filter(Boolean).join(' · ')}</div></div> },
        { key: 'qty', header: 'Qtd', align: 'r', render: (c) => fmtQty(c.qty) }, { key: 'unit_cost_cents', header: 'Custo un.', align: 'r', render: (c) => brl(c.unit_cost_cents) }, { key: 'total_cents', header: 'Total', align: 'r', render: (c) => <strong>{brl(c.total_cents)}</strong> },
        ...(canWrite ? [{ key: 'x', header: '', render: (c: Row) => <Btn variant="ghost" small icon aria-label="Remover custo" onClick={() => void act(() => DEL<Row>(`/projects/${p.id}/costs/${c.id}`), 'Custo removido.')}><Trash2 size={14} /></Btn> }] : []),
      ]} rows={p.costs} empty="Nenhum custo lançado." />
    </div>
  );
}

function Measurements({ p, canWrite, act }: { p: Row; canWrite: boolean; act: Act }) {
  const confirm = useConfirm();
  const [f, setF] = useState({ description: '', amount: 0, dueDate: '' });
  return (
    <div>
      {canWrite && (
        <div className="toolbar"><input className="input" style={{ maxWidth: 300 }} placeholder="Descrição da medição" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} aria-label="Descrição" />
          <div style={{ width: 150 }}><MoneyInput value={f.amount} onChange={(c) => setF({ ...f, amount: c })} placeholder="Valor" /></div>
          <input type="date" className="input" style={{ width: 150 }} value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} aria-label="Vencimento" />
          <Btn variant="primary" disabled={f.amount <= 0} onClick={() => act(() => POST<Row>(`/projects/${p.id}/measurements`, { description: f.description, amountCents: f.amount, dueDate: f.dueDate || undefined }), 'Medição registrada.').then(() => setF({ description: '', amount: 0, dueDate: '' }))}>Registrar medição</Btn></div>
      )}
      <DataTable cols={[
        { key: 'number', header: 'Nº', render: (m) => `#${m.number}` }, { key: 'date', header: 'Data', render: (m) => fmtDate(m.date) }, { key: 'description', header: 'Descrição', render: (m) => m.description ?? '—' },
        { key: 'amount_cents', header: 'Valor', align: 'r', render: (m) => brl(m.amount_cents) }, { key: 'status', header: 'Situação', render: (m) => <StatusBadge status={m.status} /> },
        ...(canWrite ? [{ key: 'x', header: '', render: (m: Row) => m.status === 'ABERTA' ? <Btn small onClick={async () => { if (await confirm(`Faturar a medição #${m.number} (${brl(m.amount_cents)})? Gera uma conta a receber.`, { confirm: 'Faturar' })) void act(() => POST<Row>(`/projects/${p.id}/measurements/${m.id}/bill`), 'Medição faturada: conta a receber criada.'); }}>Faturar</Btn> : null }] : []),
      ]} rows={p.measurements} empty="Nenhuma medição. Registre o que foi executado para faturar o cliente." />
    </div>
  );
}
