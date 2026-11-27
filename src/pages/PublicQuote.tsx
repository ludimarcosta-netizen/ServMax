import { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { GET, POST, useFetch, type Row } from '../lib/api';
import { useAction } from '../lib/app';
import { brl, fmtDate, fmtQty } from '../../shared/util';
import { Btn, ErrorBox, Field, Loading } from '../ui/kit';

/** Página pública (sem login) para o cliente aprovar ou recusar o orçamento pelo link. */
export default function PublicQuote({ token }: { token?: string }) {
  const { data: q, error, loading, reload } = useFetch<Row>(token ? `/public/quotes/${encodeURIComponent(token)}` : null);
  const { run, busy } = useAction();
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  void GET;
  if (loading) return <Loading />;
  if (error || !q) return <div style={{ padding: 24 }}><ErrorBox message={error ?? 'Orçamento não encontrado.'} /></div>;
  const awaiting = q.status === 'ENVIADO' && !q.expired;
  const respond = async (approve: boolean) => { if (await run(() => POST(`/public/quotes/${encodeURIComponent(token!)}/respond`, { approve, name, reason }), approve ? 'Orçamento aprovado. Obrigado!' : 'Resposta registrada.')) void reload(); };

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '24px 14px' }}>
      <div className="card card-pad">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div><h1 className="page-title">{q.company.name}</h1><div className="hint">{[q.company.phone, q.company.email].filter(Boolean).join(' · ')}</div></div>
          <div style={{ textAlign: 'right' }}><strong>Orçamento {q.number}</strong><div className="hint">Válido até {fmtDate(q.valid_until)}</div></div>
        </div>
        {q.customer_name && <p>Para: <strong>{q.customer_name}</strong></p>}
        {q.title && <h2 style={{ fontSize: 17, marginBottom: 2 }}>{q.title}</h2>}
        {q.description && <p style={{ whiteSpace: 'pre-wrap', marginTop: 0 }}>{q.description}</p>}
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Descrição</th><th className="r">Qtd</th><th className="r">Valor un.</th><th className="r">Total</th></tr></thead>
          <tbody>{q.items.map((i: Row, n: number) => <tr key={n}><td>{i.description}</td><td className="r num">{fmtQty(i.qty)} {i.unit}</td><td className="r num">{brl(i.unit_price_cents)}</td><td className="r num">{brl(i.total_cents)}</td></tr>)}</tbody>
        </table></div>
        <div style={{ textAlign: 'right', marginTop: 8 }}>{q.discount_cents > 0 && <div className="hint">Desconto {brl(q.discount_cents)}</div>}<strong style={{ fontSize: 24 }}>{brl(q.total_cents)}</strong></div>
        {q.terms && <p className="hint" style={{ whiteSpace: 'pre-wrap' }}><strong>Condições:</strong> {q.terms}</p>}
        <hr style={{ border: 0, borderTop: '1px solid var(--hairline)', margin: '16px 0' }} />
        {awaiting ? (
          <div>
            <Field label="Seu nome (para registrar a resposta) *"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
            {rejecting && <Field label="Motivo (opcional)" className=""><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <Btn variant="primary" loading={busy} disabled={!name.trim()} onClick={() => respond(true)}><CheckCircle2 size={15} /> Aprovar orçamento</Btn>
              {!rejecting ? <Btn onClick={() => setRejecting(true)}>Recusar</Btn> : <Btn variant="danger" loading={busy} disabled={!name.trim()} onClick={() => respond(false)}><XCircle size={15} /> Confirmar recusa</Btn>}
            </div>
          </div>
        ) : (
          <div style={{ textAlign: 'center' }}>
            {q.status === 'APROVADO' || q.status === 'CONVERTIDO' ? <span className="badge badge-green">Aprovado{q.approved_at ? ` em ${fmtDate(q.approved_at)}` : ''}</span>
              : q.status === 'RECUSADO' ? <span className="badge badge-red">Recusado</span> : <span className="badge badge-amber">{q.expired ? 'Orçamento vencido — solicite uma nova proposta.' : 'Aguardando envio'}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
