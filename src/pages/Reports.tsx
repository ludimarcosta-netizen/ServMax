import { useState } from 'react';
import { Download } from 'lucide-react';
import { qs, useFetch, type Row } from '../lib/api';
import { monthStartISO, todayISO } from '../lib/dates';
import { brl, fmtDate, fmtQty } from '../../shared/util';
import { BarChart, Btn, DataTable, ErrorBox, Loading, PageHead, Stat, Tabs, type Col } from '../ui/kit';

function csv(name: string, header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const body = [header, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}-${todayISO()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Reports() {
  const [tab, setTab] = useState<'vendas' | 'caixa' | 'dre' | 'inad' | 'estoque'>('vendas');
  const [from, setFrom] = useState(monthStartISO());
  const [to, setTo] = useState(todayISO());
  const period = tab === 'vendas' || tab === 'caixa' || tab === 'dre';
  return (
    <div>
      <PageHead title="Relatórios" sub="Números para decidir: vendas, fluxo de caixa, resultado, inadimplência e estoque." />
      <Tabs tabs={[{ id: 'vendas', label: 'Vendas' }, { id: 'caixa', label: 'Fluxo de caixa' }, { id: 'dre', label: 'Resultado (DRE)' }, { id: 'inad', label: 'Inadimplência' }, { id: 'estoque', label: 'Estoque valorizado' }]} value={tab} onChange={setTab} />
      {period && (
        <div className="toolbar" style={{ marginTop: 14 }}>
          <input type="date" className="input" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="De" />
          <input type="date" className="input" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Até" />
        </div>
      )}
      <div style={{ marginTop: 14 }}>
        {tab === 'vendas' && <SalesReport from={from} to={to} />}
        {tab === 'caixa' && <Cashflow from={from} to={to} />}
        {tab === 'dre' && <Dre from={from} to={to} />}
        {tab === 'inad' && <Aging />}
        {tab === 'estoque' && <StockReport />}
      </div>
    </div>
  );
}

function Wrap<T>({ path, children }: { path: string; children: (d: T) => React.ReactNode }) {
  const { data, error, loading, reload } = useFetch<T>(path);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !data) return <Loading />;
  return <>{children(data)}</>;
}

function SalesReport({ from, to }: { from: string; to: string }) {
  const [by, setBy] = useState('day');
  return (
    <Wrap<Row> path={`/reports/sales${qs({ from, to, by })}`}>
      {(d) => {
        const rows: Row[] = d.rows;
        const total = rows.reduce((s, r) => s + r.total, 0);
        const profit = rows.reduce((s, r) => s + (r.profit ?? 0), 0);
        const cols: Col<Row>[] = [
          { key: 'label', header: by === 'day' ? 'Dia' : by === 'seller' ? 'Vendedor' : by === 'customer' ? 'Cliente' : 'Produto', render: (r) => (by === 'day' ? fmtDate(r.label) : r.label) },
          ...(by === 'product' ? [{ key: 'qty', header: 'Qtd', align: 'r' as const, render: (r: Row) => fmtQty(r.qty) }] : []),
          { key: 'count', header: 'Vendas', align: 'r' }, { key: 'total', header: 'Faturamento', align: 'r', render: (r) => brl(r.total) }, { key: 'profit', header: 'Lucro bruto', align: 'r', render: (r) => brl(r.profit) },
          { key: 'm', header: 'Margem', align: 'r', render: (r) => (r.total ? `${((r.profit / r.total) * 100).toFixed(0)}%` : '—') },
        ];
        return (
          <div>
            <div className="toolbar">
              <select className="select" style={{ width: 'auto' }} value={by} onChange={(e) => setBy(e.target.value)} aria-label="Agrupar por"><option value="day">Por dia</option><option value="seller">Por vendedor</option><option value="product">Por produto</option><option value="customer">Por cliente</option></select>
              <Btn style={{ marginLeft: 'auto' }} onClick={() => csv('vendas', ['Grupo', 'Vendas', 'Faturamento', 'Lucro'], rows.map((r) => [r.label, r.count, (r.total / 100).toFixed(2), ((r.profit ?? 0) / 100).toFixed(2)]))}><Download size={14} /> CSV</Btn>
            </div>
            <div className="stats" style={{ marginBottom: 12 }}><Stat label="Faturamento" value={brl(total)} /><Stat label="Lucro bruto" value={brl(profit)} sub={total ? `Margem ${((profit / total) * 100).toFixed(0)}%` : undefined} tone="green" /></div>
            {by === 'day' && rows.length > 0 && <div className="card card-pad" style={{ marginBottom: 12 }}><BarChart data={rows.map((r) => ({ label: fmtDate(r.label), value: r.total }))} format={brl} /></div>}
            <div className="card"><DataTable cols={cols} rows={rows} empty="Sem vendas no período." /></div>
          </div>
        );
      }}
    </Wrap>
  );
}

function Cashflow({ from, to }: { from: string; to: string }) {
  return (
    <Wrap<Row> path={`/reports/cashflow${qs({ from, to })}`}>
      {(d) => {
        const inflow = d.rows.reduce((s: number, r: Row) => s + r.inflow, 0);
        const outflow = d.rows.reduce((s: number, r: Row) => s + r.outflow, 0);
        return (
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="stats"><Stat label="Entradas" value={brl(inflow)} tone="green" /><Stat label="Saídas" value={brl(outflow)} /><Stat label="Saldo do período" value={brl(inflow - outflow)} tone={inflow - outflow < 0 ? 'red' : undefined} /></div>
            <div className="card"><div style={{ padding: '10px 14px', fontWeight: 600 }}>Realizado</div><DataTable cols={[{ key: 'day', header: 'Dia', render: (r) => fmtDate(r.day) }, { key: 'inflow', header: 'Entradas', align: 'r', render: (r) => brl(r.inflow) }, { key: 'outflow', header: 'Saídas', align: 'r', render: (r) => brl(r.outflow) }, { key: 'n', header: 'Saldo', align: 'r', render: (r) => brl(r.inflow - r.outflow) }]} rows={d.rows.map((r: Row) => ({ ...r, id: r.day }))} empty="Sem movimentação no período." /></div>
            <div className="card"><div style={{ padding: '10px 14px', fontWeight: 600 }}>Previsto — próximos 30 dias (títulos em aberto)</div><DataTable cols={[{ key: 'day', header: 'Vencimento', render: (r) => fmtDate(r.day) }, { key: 'inflow', header: 'A receber', align: 'r', render: (r) => brl(r.inflow) }, { key: 'outflow', header: 'A pagar', align: 'r', render: (r) => brl(r.outflow) }, { key: 'n', header: 'Saldo', align: 'r', render: (r) => brl(r.inflow - r.outflow) }]} rows={d.projected.map((r: Row) => ({ ...r, id: r.day }))} empty="Nada previsto." /></div>
          </div>
        );
      }}
    </Wrap>
  );
}

function Dre({ from, to }: { from: string; to: string }) {
  return (
    <Wrap<Row> path={`/reports/dre${qs({ from, to })}`}>
      {(d) => (
        <div className="card card-pad" style={{ maxWidth: 640 }}>
          {[['Receita bruta', d.revenue], ['(−) Custo das mercadorias e peças', -d.cost]].map(([l, v]) => <Line key={String(l)} l={String(l)} v={Number(v)} />)}
          <Line l="Lucro bruto" v={d.grossProfit} bold />
          {d.expenses.map((e: Row) => <Line key={e.category} l={`(−) ${e.category}`} v={-e.total} sub />)}
          <Line l="(−) Total de despesas" v={-d.totalExpenses} />
          <Line l="Resultado do período" v={d.result} bold big />
          <div className="hint" style={{ marginTop: 10 }}>{d.note}</div>
        </div>
      )}
    </Wrap>
  );
}
const Line = ({ l, v, bold, big, sub }: { l: string; v: number; bold?: boolean; big?: boolean; sub?: boolean }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', paddingLeft: sub ? 18 : 0, borderTop: bold ? '1px solid var(--hairline-strong)' : undefined, fontWeight: bold ? 600 : 400, fontSize: big ? 18 : undefined, color: sub ? 'var(--ink-3)' : undefined }}>
    <span>{l}</span><span className="num" style={{ color: bold && v < 0 ? 'var(--red)' : undefined }}>{brl(v)}</span>
  </div>
);

function Aging() {
  return (
    <Wrap<Row> path="/reports/aging">
      {(d) => (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="stats">{['A vencer', '1-30 dias', '31-60 dias', '61-90 dias', '> 90 dias'].map((b) => { const r = d.buckets.find((x: Row) => x.bucket === b); return <Stat key={b} label={b} value={brl(r?.total ?? 0)} sub={`${r?.count ?? 0} título(s)`} tone={b !== 'A vencer' && r?.total ? 'red' : undefined} />; })}</div>
          <div className="card"><div style={{ padding: '10px 14px', fontWeight: 600 }}>Maiores devedores em atraso</div><DataTable cols={[{ key: 'customer', header: 'Cliente' }, { key: 'oldest', header: 'Vencido desde', render: (r) => fmtDate(r.oldest) }, { key: 'total', header: 'Em atraso', align: 'r', render: (r) => <strong>{brl(r.total)}</strong> }]} rows={d.customers.map((r: Row) => ({ ...r, id: r.customer }))} empty="Nenhum cliente em atraso. 🎉" /></div>
        </div>
      )}
    </Wrap>
  );
}

function StockReport() {
  return (
    <Wrap<Row> path="/reports/stock">
      {(d) => {
        const total = d.rows.reduce((s: number, r: Row) => s + r.cost_value, 0);
        return (
          <div>
            <div className="toolbar"><Stat label="Valor em estoque (custo)" value={brl(total)} /><Btn style={{ marginLeft: 'auto' }} onClick={() => csv('estoque', ['Item', 'Variação', 'SKU', 'Qtd', 'Custo', 'Valor'], d.rows.map((r: Row) => [r.name, r.label, r.sku, r.on_hand, (r.cost_cents / 100).toFixed(2), (r.cost_value / 100).toFixed(2)]))}><Download size={14} /> CSV</Btn></div>
            <div className="card"><DataTable cols={[{ key: 'name', header: 'Item', render: (r) => `${r.name}${r.label ? ' · ' + r.label : ''}` }, { key: 'sku', header: 'SKU', render: (r) => <span className="mono">{r.sku}</span> }, { key: 'on_hand', header: 'Qtd', align: 'r', render: (r) => fmtQty(r.on_hand) }, { key: 'cost_cents', header: 'Custo', align: 'r', render: (r) => brl(r.cost_cents) }, { key: 'cost_value', header: 'Valor', align: 'r', render: (r) => brl(r.cost_value) }]} rows={d.rows.map((r: Row, i: number) => ({ ...r, id: String(i) }))} empty="Estoque vazio." /></div>
          </div>
        );
      }}
    </Wrap>
  );
}
