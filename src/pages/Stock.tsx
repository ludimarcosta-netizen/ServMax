import { useEffect, useState } from 'react';
import { POST, qs, useDebounced, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { brl, fmtDateTime, fmtQty } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, NumInput, PageHead, Pager, SearchInput, Stat, Tabs, type Col } from '../ui/kit';

const TYPE_LABEL: Record<string, string> = {
  ENTRADA_COMPRA: 'Entrada (compra)', SAIDA_VENDA: 'Saída (venda)', SAIDA_OS: 'Saída (OS)', SAIDA_OBRA: 'Saída (obra)', AJUSTE: 'Ajuste', INVENTARIO: 'Inventário',
  RESERVA: 'Reserva', LIBERA_RESERVA: 'Liberação de reserva', ESTORNO: 'Estorno', SALDO_INICIAL: 'Saldo inicial',
};

export default function Stock() {
  const { can } = useApp();
  const [tab, setTab] = useState<'saldos' | 'mov'>('saldos');
  return (
    <div>
      <PageHead title="Estoque" sub="Saldo físico, reservado (condicional) e disponível por item e variação." />
      <Tabs tabs={[{ id: 'saldos', label: 'Saldos' }, { id: 'mov', label: 'Movimentações' }]} value={tab} onChange={setTab} />
      <div style={{ marginTop: 14 }}>{tab === 'saldos' ? <Balances canWrite={can('stock', 'w')} /> : <Movements />}</div>
    </div>
  );
}

function Balances({ canWrite }: { canWrite: boolean }) {
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState('');
  const [page, setPage] = useState(1);
  const [adj, setAdj] = useState<Row | null>(null);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, mode]);
  const { data, error, loading, reload } = useFetch<Paged>(`/stock${qs({ search: q, low: mode === 'low', zero: mode === 'zero', page, pageSize: 25 })}`);
  const cols: Col<Row>[] = [
    { key: 'name', header: 'Item', render: (r) => <div><strong>{r.name}</strong>{r.label ? <span style={{ color: 'var(--ink-3)' }}> · {r.label}</span> : null}<div className="mono hint">{r.sku}</div></div> },
    { key: 'on_hand', header: 'Físico', align: 'r', render: (r) => `${fmtQty(r.on_hand)} ${r.unit}` },
    { key: 'reserved', header: 'Reservado', align: 'r', render: (r) => (r.reserved ? fmtQty(r.reserved) : '—') },
    { key: 'available', header: 'Disponível', align: 'r', render: (r) => <strong style={{ color: r.min_stock > 0 && r.available <= r.min_stock ? 'var(--amber)' : r.available <= 0 ? 'var(--red)' : undefined }}>{fmtQty(r.available)}</strong> },
    { key: 'min_stock', header: 'Mínimo', align: 'r', render: (r) => fmtQty(r.min_stock) },
    { key: 'cost_cents', header: 'Custo médio', align: 'r', render: (r) => brl(r.cost_cents) },
    { key: 'value', header: 'Valor em estoque', align: 'r', render: (r) => brl(Math.round(r.on_hand * r.cost_cents)) },
    ...(canWrite ? [{ key: 'act', header: '', render: (r: Row) => <Btn small onClick={(e) => { e.stopPropagation(); setAdj(r); }}>Ajustar</Btn> }] : []),
  ];
  return (
    <div>
      {data?.summary && (
        <div className="stats" style={{ marginBottom: 14 }}>
          <Stat label="Valor em estoque (custo)" value={brl(data.summary.cost_value)} />
          <Stat label="Valor potencial de venda" value={brl(data.summary.sale_value)} />
          <Stat label="Itens no mínimo" value={data.summary.low_count} tone={data.summary.low_count > 0 ? 'amber' : undefined} />
        </div>
      )}
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por nome, SKU ou código de barras…" />
        <select className="select" style={{ width: 'auto' }} value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Filtro"><option value="">Todos os itens</option><option value="low">Estoque baixo</option><option value="zero">Zerados</option></select>
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={(data?.items ?? []).map((r) => ({ ...r, id: r.variant_id }))} empty="Nenhum item de estoque." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
      {adj && <AdjustModal row={adj} onClose={() => setAdj(null)} onDone={() => { setAdj(null); void reload(); }} />}
    </div>
  );
}

function AdjustModal({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<'CONTAGEM' | 'DELTA'>('CONTAGEM');
  const [value, setValue] = useState(row.on_hand);
  const [reason, setReason] = useState('');
  const { run, busy } = useAction();
  const result = mode === 'CONTAGEM' ? value : row.on_hand + (value || 0);
  return (
    <Modal title={`Ajustar estoque — ${row.name}${row.label ? ' · ' + row.label : ''}`} onClose={onClose} footer={<>
      <Btn onClick={onClose}>Cancelar</Btn>
      <Btn variant="primary" loading={busy} disabled={!reason.trim() || !Number.isFinite(value)} onClick={async () => { if (await run(() => POST('/stock/adjust', { variantId: row.variant_id, mode, value, reason }), 'Estoque ajustado.')) onDone(); }}>Confirmar ajuste</Btn>
    </>}>
      <div className="grid-form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Field label="Tipo de ajuste"><select className="select" value={mode} onChange={(e) => { setMode(e.target.value as 'CONTAGEM' | 'DELTA'); setValue(e.target.value === 'CONTAGEM' ? row.on_hand : 0); }}><option value="CONTAGEM">Contagem (informar saldo real)</option><option value="DELTA">Entrada/saída (+/−)</option></select></Field>
        <Field label={mode === 'CONTAGEM' ? 'Saldo contado' : 'Quantidade (negativa para saída)'}><NumInput value={value} min={mode === 'CONTAGEM' ? 0 : -1e6} step={1} onChange={setValue} /></Field>
        <Field label="Motivo *" className="span-2"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: inventário, perda, avaria, devolução" /></Field>
        <div className="span-2 hint">Saldo atual {fmtQty(row.on_hand)} → novo saldo <strong>{fmtQty(result)}</strong></div>
      </div>
    </Modal>
  );
}

function Movements() {
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [type]);
  const { data, error, loading, reload } = useFetch<Paged>(`/stock/movements${qs({ type, page, pageSize: 30 })}`);
  const cols: Col<Row>[] = [
    { key: 'created_at', header: 'Data', render: (r) => fmtDateTime(r.created_at) },
    { key: 'name', header: 'Item', render: (r) => `${r.name}${r.label ? ' · ' + r.label : ''}` },
    { key: 'type', header: 'Tipo', render: (r) => <span className="badge">{TYPE_LABEL[r.type] ?? r.type}</span> },
    { key: 'qty', header: 'Físico', align: 'r', render: (r) => (r.qty ? <span style={{ color: r.qty > 0 ? 'var(--green)' : 'var(--red)' }}>{r.qty > 0 ? '+' : ''}{fmtQty(r.qty)}</span> : '—') },
    { key: 'reserved_delta', header: 'Reserva', align: 'r', render: (r) => (r.reserved_delta ? `${r.reserved_delta > 0 ? '+' : ''}${fmtQty(r.reserved_delta)}` : '—') },
    { key: 'note', header: 'Obs.', render: (r) => r.note ?? '—' },
    { key: 'user_name', header: 'Usuário', render: (r) => r.user_name ?? '—' },
  ];
  return (
    <div>
      <div className="toolbar">
        <select className="select" style={{ width: 'auto' }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Tipo de movimento"><option value="">Todos os tipos</option>{Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <div className="card">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <>
            <DataTable cols={cols} rows={data?.items ?? []} empty="Sem movimentações." />
            {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
          </>
        )}
      </div>
    </div>
  );
}
