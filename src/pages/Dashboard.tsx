import { AlertTriangle } from 'lucide-react';
import { POST, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { brl, fmtDate, STATUS_LABEL } from '../../shared/util';
import { BarChart, Btn, ErrorBox, Loading, PageHead, Stat, StatusBadge } from '../ui/kit';

export default function Dashboard() {
  const { me, hasModule, osPlural, can } = useApp();
  const { data: d, error, loading, reload } = useFetch<Row>('/dashboard');
  const { data: cust, reload: reloadCust } = useFetch<Paged>('/customers?pageSize=1');
  const { run, busy } = useAction();
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !d) return <Loading />;

  const empty = cust?.total === 0 && me?.user.role === 'ADMIN';
  const seed = async () => { if (await run(() => POST('/admin/seed-demo'), 'Dados de demonstração carregados.')) { void reload(); void reloadCust(); } };
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';

  return (
    <div>
      <PageHead title={`${hello}, ${me?.user.name.split(' ')[0]}`} sub="Resumo do negócio hoje." />
      {empty && (
        <div className="card card-pad" style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div><strong>Sistema vazio.</strong> <span className="page-sub">Cadastre seus dados ou carregue um exemplo para conhecer o sistema.</span></div>
          <Btn loading={busy} onClick={seed}>Carregar dados de demonstração</Btn>
        </div>
      )}
      <div className="stats">
        {d.salesToday && hasModule('vendas') && <Stat label="Vendas hoje" value={brl(d.salesToday.total)} sub={`${d.salesToday.n} venda(s)`} />}
        {d.salesMonth && hasModule('vendas') && <Stat label="Vendas no mês" value={brl(d.salesMonth.total)} sub={d.salesMonth.n ? `Ticket médio ${brl(Math.round(d.salesMonth.total / d.salesMonth.n))}` : 'Sem vendas'} />}
        {d.receivable && <Stat label="A receber" value={brl(d.receivable.open_total)} sub={d.receivable.overdue_total > 0 ? `${brl(d.receivable.overdue_total)} em atraso` : `Hoje: ${brl(d.receivable.due_today)}`} tone={d.receivable.overdue_total > 0 ? 'amber' : undefined} />}
        {d.payable && <Stat label="A pagar" value={brl(d.payable.open_total)} sub={d.payable.overdue_total > 0 ? `${brl(d.payable.overdue_total)} vencido` : `Hoje: ${brl(d.payable.due_today)}`} tone={d.payable.overdue_total > 0 ? 'red' : undefined} />}
        {d.lowStock !== undefined && hasModule('estoque') && <Stat label="Estoque baixo" value={d.lowStock} sub="itens no mínimo ou abaixo" tone={d.lowStock > 0 ? 'amber' : undefined} />}
        {d.conditionalsOpen && hasModule('condicional') && <Stat label="Condicionais abertos" value={d.conditionalsOpen.n} sub={d.conditionalsOpen.overdue ? `${d.conditionalsOpen.overdue} vencido(s)` : 'Nenhum vencido'} tone={d.conditionalsOpen.overdue ? 'red' : undefined} />}
        {d.quotesOpen && hasModule('orcamentos') && <Stat label="Orçamentos em aberto" value={d.quotesOpen.n} sub={brl(d.quotesOpen.total)} />}
        {d.workOrders && hasModule('os') && <Stat label={`${osPlural} em andamento`} value={d.workOrders.reduce((s: number, w: Row) => s + w.n, 0)} sub={d.workOrdersLate ? `${d.workOrdersLate} atrasada(s)` : 'Nenhuma atrasada'} tone={d.workOrdersLate ? 'red' : undefined} />}
        {d.projectsActive !== undefined && hasModule('obras') && <Stat label="Obras ativas" value={d.projectsActive} />}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, marginTop: 16 }}>
        {d.salesSeries && hasModule('vendas') && (
          <div className="card card-pad" style={{ gridColumn: 'span 2' }}>
            <div className="stat-label" style={{ marginBottom: 8 }}>Faturamento — últimos 30 dias</div>
            <BarChart data={d.salesSeries.map((s: Row) => ({ label: fmtDate(s.date), value: s.total }))} format={brl} height={160} />
          </div>
        )}
        {d.topProducts && hasModule('vendas') && (
          <div className="card card-pad">
            <div className="stat-label" style={{ marginBottom: 8 }}>Mais vendidos (30 dias)</div>
            {d.topProducts.length === 0 ? <div className="hint">Sem vendas no período.</div> : d.topProducts.map((p: Row) => (
              <div key={p.description} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--hairline)' }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.description}</span>
                <span className="num">{brl(p.total)}</span>
              </div>
            ))}
          </div>
        )}
        {d.workOrders && hasModule('os') && d.workOrders.length > 0 && (
          <div className="card card-pad">
            <div className="stat-label" style={{ marginBottom: 8 }}>{osPlural} por situação</div>
            {d.workOrders.map((w: Row) => <div key={w.status} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}><StatusBadge status={w.status} /><strong className="num">{w.n}</strong></div>)}
          </div>
        )}
        {d.agenda && hasModule('agenda') && (
          <div className="card card-pad">
            <div className="stat-label" style={{ marginBottom: 8 }}>Próximos compromissos</div>
            {d.agenda.length === 0 ? <div className="hint">Agenda livre.</div> : d.agenda.map((a: Row) => (
              <div key={a.id} style={{ padding: '5px 0', borderBottom: '1px solid var(--hairline)' }}>
                <div style={{ fontWeight: 500 }}>{a.title}</div>
                <div className="hint">{fmtDate(a.date)} {a.start_time ?? ''} · {STATUS_LABEL[a.kind] ?? a.kind}{a.employee_name ? ` · ${a.employee_name}` : ''}</div>
              </div>
            ))}
          </div>
        )}
      </div>
      {d.lowStock > 0 && can('stock', 'r') && (
        <div className="card card-pad" style={{ marginTop: 16, display: 'flex', gap: 10, alignItems: 'center' }}>
          <AlertTriangle size={18} style={{ color: 'var(--amber)' }} />
          <span>{d.lowStock} item(ns) com estoque no mínimo. <a href="#/estoque">Ver estoque</a></span>
        </div>
      )}
    </div>
  );
}
