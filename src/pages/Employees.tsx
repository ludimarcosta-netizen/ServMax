import { useState } from 'react';
import { POST, qs, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { brl, fmtDate } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Loading, PageHead, Stat, StatusBadge, Tabs } from '../ui/kit';
import { EntityPage } from '../ui/forms';

export default function Employees() {
  const [tab, setTab] = useState<'cad' | 'ponto' | 'com'>('cad');
  return (
    <div>
      <PageHead title="Funcionários" sub="Cadastro, registro de ponto e comissões de vendedores e técnicos." />
      <Tabs tabs={[{ id: 'cad', label: 'Cadastro' }, { id: 'ponto', label: 'Ponto' }, { id: 'com', label: 'Comissões' }]} value={tab} onChange={setTab} />
      <div style={{ marginTop: 14 }}>
        {tab === 'cad' && <EntityPage entity="employees" embedded />}
        {tab === 'ponto' && <EntityPage entity="attendance" embedded />}
        {tab === 'com' && <Commissions />}
      </div>
    </div>
  );
}

function Commissions() {
  const { can } = useApp();
  const { run, busy } = useAction();
  const [status, setStatus] = useState('PENDENTE');
  const [emp, setEmp] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const { data, error, loading, reload } = useFetch<Row>(`/commissions${qs({ status, employeeId: emp })}`);
  const { data: emps } = useFetch<Paged>('/employees?pageSize=200');
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  const items: Row[] = data?.items ?? [];
  const total = (s: string) => data?.totals.find((t: Row) => t.status === s)?.total ?? 0;
  const pending = items.filter((i) => i.status === 'PENDENTE');
  const selTotal = pending.filter((i) => sel.has(i.id)).reduce((s, i) => s + i.amount_cents, 0);
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div>
      <div className="stats" style={{ marginBottom: 12 }}><Stat label="Pendentes" value={brl(total('PENDENTE'))} tone="amber" /><Stat label="Pagas" value={brl(total('PAGA'))} tone="green" /></div>
      <div className="toolbar">
        <select className="select" style={{ width: 'auto' }} value={emp} onChange={(e) => { setEmp(e.target.value); setSel(new Set()); }} aria-label="Funcionário"><option value="">Todos os funcionários</option>{emps?.items.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => { setStatus(e.target.value); setSel(new Set()); }} aria-label="Situação"><option value="PENDENTE">Pendentes</option><option value="PAGA">Pagas</option><option value="CANCELADA">Canceladas</option><option value="">Todas</option></select>
        {can('employees', 'w') && sel.size > 0 && <Btn variant="primary" loading={busy} style={{ marginLeft: 'auto' }} onClick={async () => { if (await run(() => POST('/commissions/pay', { ids: [...sel].map((id) => ({ id })) }), 'Comissões enviadas para contas a pagar.')) { setSel(new Set()); void reload(); } }}>Pagar {sel.size} selecionada(s) · {brl(selTotal)}</Btn>}
      </div>
      <div className="card">
        <DataTable cols={[
          { key: 'sel', header: '', width: 36, render: (c) => (c.status === 'PENDENTE' && can('employees', 'w') ? <input type="checkbox" aria-label="Selecionar" checked={sel.has(c.id)} onChange={() => toggle(c.id)} /> : null) },
          { key: 'created_at', header: 'Data', render: (c) => fmtDate(c.created_at) }, { key: 'employee_name', header: 'Funcionário' },
          { key: 'ref', header: 'Origem', render: (c) => `${c.ref_type === 'SALE' ? 'Venda' : 'OS'} ${c.ref_number ?? ''}` },
          { key: 'base_cents', header: 'Base', align: 'r', render: (c) => brl(c.base_cents) }, { key: 'pct', header: '%', align: 'r', render: (c) => `${c.pct}%` },
          { key: 'amount_cents', header: 'Comissão', align: 'r', render: (c) => <strong>{brl(c.amount_cents)}</strong> }, { key: 'status', header: 'Situação', render: (c) => <StatusBadge status={c.status} /> },
        ]} rows={items} empty="Nenhuma comissão no filtro." />
      </div>
      <div className="hint" style={{ marginTop: 8 }}>A comissão nasce ao concluir a venda (ou entregar a OS) e é cancelada junto com ela. Pagar gera uma conta a pagar em Financeiro.</div>
    </div>
  );
}
