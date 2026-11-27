import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Search, X } from 'lucide-react';
import { STATUS_LABEL, centsToInput, toCents } from '../../shared/util';
import type { Row } from '../lib/api';

// ---------- botões e campos ----------
type Variant = 'default' | 'primary' | 'danger' | 'ghost';
export function Btn({ variant = 'default', small, icon, loading, className = '', children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean; icon?: boolean; loading?: boolean }) {
  const cls = ['btn', variant === 'primary' && 'btn-primary', variant === 'danger' && 'btn-danger', variant === 'ghost' && 'btn-ghost', small && 'btn-sm', icon && 'btn-icon', className].filter(Boolean).join(' ');
  return (
    <button type="button" {...p} className={cls} disabled={p.disabled || loading}>
      {loading && <Loader2 size={14} className="animate-spin" />}
      {children}
    </button>
  );
}

export function Field({ label, hint, error, children, className = '' }: { label?: string; hint?: string; error?: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      {label && <label className="label">{label}</label>}
      {children}
      {error ? <div className="hint" style={{ color: 'var(--red)' }}>{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

/** Campo monetário: o valor externo é sempre em centavos inteiros. */
export function MoneyInput({ value, onChange, disabled, id, placeholder }: { value: number; onChange: (cents: number) => void; disabled?: boolean; id?: string; placeholder?: string }) {
  const [text, setText] = useState(centsToInput(value));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) { last.current = value; setText(centsToInput(value)); }
  }, [value]);
  return (
    <input
      id={id} className="input num" inputMode="decimal" disabled={disabled} placeholder={placeholder ?? '0,00'} value={text}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d.,]/g, '');
        setText(t);
        const c = toCents(t);
        last.current = c;
        onChange(c);
      }}
      onBlur={() => setText(centsToInput(last.current))}
    />
  );
}

export function NumInput({ value, onChange, min = 0, step = 1, disabled, className = '' }: { value: number; onChange: (n: number) => void; min?: number; step?: number; disabled?: boolean; className?: string }) {
  return (
    <input
      type="number" className={`input num ${className}`} value={Number.isFinite(value) ? value : ''} min={min} step={step} disabled={disabled}
      onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
    />
  );
}

export function SearchInput({ value, onChange, placeholder = 'Buscar…', autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <div style={{ position: 'relative', minWidth: 220, flex: '1 1 240px', maxWidth: 380 }}>
      <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--ink-4)' }} />
      <input className="input" style={{ paddingLeft: 32 }} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </div>
  );
}

// ---------- status ----------
const GREEN = ['CONCLUIDA', 'CONCLUIDO', 'PAGO', 'PAGA', 'APROVADO', 'RECEBIDA', 'ENTREGUE', 'REALIZADO', 'FATURADA'];
const RED = ['CANCELADA', 'CANCELADO', 'RECUSADO', 'EXPIRADO', 'VENCIDO', 'URGENTE'];
const AMBER = ['PARCIAL', 'PENDENTE', 'AGUARDANDO_APROVACAO', 'AGUARDANDO_PECA', 'ENVIADO', 'ALTA', 'PAUSADA'];
const BLUE = ['EM_EXECUCAO', 'EM_ANALISE', 'EM_ANDAMENTO', 'ABERTA', 'ABERTO', 'AGENDADO', 'PLANEJAMENTO'];
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const c = GREEN.includes(status) ? 'badge-green' : RED.includes(status) ? 'badge-red' : AMBER.includes(status) ? 'badge-amber' : BLUE.includes(status) ? 'badge-blue' : '';
  return <span className={`badge ${c}`}>{label ?? STATUS_LABEL[status] ?? status}</span>;
}

// ---------- layout ----------
export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {children && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{children}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'red' | 'green' | 'amber' }) {
  return (
    <div className="card stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value" style={tone ? { color: `var(--${tone})` } : undefined}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className="tab" onClick={() => onChange(t.id)}>{t.label}</button>
      ))}
    </div>
  );
}

export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return <div className="empty">{icon}<div>{children}</div></div>;
}

export function Loading() {
  return <div className="empty"><span className="spinner" aria-label="Carregando" /></div>;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty" role="alert" style={{ color: 'var(--red)' }}>
      {message} {onRetry && <Btn small onClick={onRetry}>Tentar de novo</Btn>}
    </div>
  );
}

// ---------- tabela ----------
export interface Col<T> { key: string; header: string; render?: (r: T) => ReactNode; align?: 'r'; width?: number | string; hideMobile?: boolean }
export function DataTable({ cols, rows, onRowClick, empty = 'Nada por aqui ainda.', footer }: { cols: Col<Row>[]; rows: Row[]; onRowClick?: (r: Row) => void; empty?: ReactNode; footer?: ReactNode }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{cols.map((c) => <th key={c.key} className={c.align === 'r' ? 'r' : ''} style={{ width: c.width }}>{c.header}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={r.id ?? i} className={onRowClick ? 'clickable' : ''} onClick={onRowClick ? () => onRowClick(r) : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r); } : undefined} tabIndex={onRowClick ? 0 : undefined}
            >
              {cols.map((c) => <td key={c.key} className={c.align === 'r' ? 'r num' : ''}>{c.render ? c.render(r) : String(r[c.key] ?? '—')}</td>)}
            </tr>
          ))}
        </tbody>
        {footer}
      </table>
    </div>
  );
}

export function Pager({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return <div className="hint" style={{ padding: '8px 4px' }}>{total} {total === 1 ? 'registro' : 'registros'}</div>;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between', padding: '10px 4px' }}>
      <span className="hint">{total} registros</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Btn small icon aria-label="Página anterior" disabled={page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft size={15} /></Btn>
        <span className="num">{page} / {pages}</span>
        <Btn small icon aria-label="Próxima página" disabled={page >= pages} onClick={() => onChange(page + 1)}><ChevronRight size={15} /></Btn>
      </div>
    </div>
  );
}

// ---------- modal ----------
export function Modal({ title, onClose, children, footer, size = 'md', locked }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'md' | 'lg' | 'xl'; locked?: boolean }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !locked) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose, locked]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id} className={`modal ${size === 'lg' ? 'modal-lg' : size === 'xl' ? 'modal-xl' : ''}`} style={{ outline: 'none' }}>
        <div className="modal-head">
          <h2 className="modal-title" id={id}>{title}</h2>
          <Btn variant="ghost" small icon aria-label="Fechar" onClick={onClose}><X size={16} /></Btn>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---------- confirmação ----------
type ConfirmFn = (msg: string, opts?: { title?: string; confirm?: string; danger?: boolean; reason?: boolean }) => Promise<string | null>;
const ConfirmCtx = createContext<ConfirmFn>(async () => null);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [st, setSt] = useState<{ msg: string; title: string; confirm: string; danger: boolean; reason: boolean; resolve: (v: string | null) => void } | null>(null);
  const [reason, setReason] = useState('');
  const confirm = useCallback<ConfirmFn>((msg, o = {}) => new Promise((resolve) => {
    setReason('');
    setSt({ msg, title: o.title ?? 'Confirmar', confirm: o.confirm ?? 'Confirmar', danger: !!o.danger, reason: !!o.reason, resolve });
  }), []);
  const close = (v: string | null) => { st?.resolve(v); setSt(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {st && (
        <Modal title={st.title} onClose={() => close(null)} footer={<>
          <Btn onClick={() => close(null)}>Voltar</Btn>
          <Btn variant={st.danger ? 'danger' : 'primary'} disabled={st.reason && !reason.trim()} onClick={() => close(reason.trim() || 'ok')}>{st.confirm}</Btn>
        </>}>
          <p style={{ margin: 0 }}>{st.msg}</p>
          {st.reason && <Field label="Motivo" className=""><textarea className="textarea" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        </Modal>
      )}
    </ConfirmCtx.Provider>
  );
}

// ---------- gráfico de barras (SVG) ----------
export function BarChart({ data, height = 140, format }: { data: { label: string; value: number }[]; height?: number; format?: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / Math.max(1, data.length);
  return (
    <svg viewBox={`0 0 100 ${height / 4}`} preserveAspectRatio="none" style={{ width: '100%', height }} role="img" aria-label="Gráfico de barras">
      {data.map((d, i) => {
        const h = (d.value / max) * (height / 4 - 2);
        return (
          <rect key={i} x={i * w + w * 0.15} y={height / 4 - h} width={w * 0.7} height={Math.max(h, d.value > 0 ? 0.6 : 0)} rx={0.6} fill="var(--primary)" opacity={0.85}>
            <title>{`${d.label}: ${format ? format(d.value) : d.value}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

// ---------- limite de erro (chunk desatualizado após deploy, falhas de renderização) ----------
import { Component } from 'react';
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) {
    const stale = /dynamically imported module|Importing a module script failed|Loading chunk/i.test(error.message);
    try {
      if (stale && sessionStorage.getItem('servmax-reloaded') !== '1') {
        sessionStorage.setItem('servmax-reloaded', '1');
        window.location.reload();
      }
    } catch { /* sessionStorage indisponível */ }
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty" role="alert">
        <p><strong>Algo deu errado ao carregar esta tela.</strong></p>
        <p className="hint">{this.state.error.message}</p>
        <Btn variant="primary" onClick={() => { try { sessionStorage.removeItem('servmax-reloaded'); } catch { /* ok */ } window.location.reload(); }}>Recarregar</Btn>
      </div>
    );
  }
}
