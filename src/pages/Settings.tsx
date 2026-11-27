import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { PATCH, POST, PUT, qs, useFetch, type Paged, type Row } from '../lib/api';
import { useAction, useApp } from '../lib/app';
import { ROLES } from '../../shared/permissions';
import { MODULES, SEGMENTS, segmentById } from '../../shared/segments';
import { fmtDateTime } from '../../shared/util';
import { Btn, DataTable, ErrorBox, Field, Loading, Modal, NumInput, PageHead, Pager, StatusBadge, Tabs } from '../ui/kit';
import { EntityPage, EntitySelect } from '../ui/forms';

export default function SettingsPage() {
  const { can } = useApp();
  const admin = can('settings', 'w');
  const [tab, setTab] = useState<'empresa' | 'negocio' | 'regras' | 'usuarios' | 'cat' | 'auditoria' | 'conta'>(admin ? 'empresa' : 'conta');
  const tabs = [
    ...(admin ? [{ id: 'empresa' as const, label: 'Empresa' }, { id: 'negocio' as const, label: 'Tipo de negócio e módulos' }, { id: 'regras' as const, label: 'Regras' }, { id: 'usuarios' as const, label: 'Usuários' }] : []),
    { id: 'cat' as const, label: 'Categorias' }, ...(can('audit', 'r') ? [{ id: 'auditoria' as const, label: 'Auditoria' }] : []), { id: 'conta' as const, label: 'Minha conta' },
  ];
  return (
    <div>
      <PageHead title="Configurações" sub="Empresa, módulos, regras comerciais, usuários e segurança." />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div style={{ marginTop: 14 }}>
        {tab === 'empresa' && <Company />}
        {tab === 'negocio' && <Business />}
        {tab === 'regras' && <Rules />}
        {tab === 'usuarios' && <Users />}
        {tab === 'cat' && <EntityPage entity="categories" embedded />}
        {tab === 'auditoria' && <Audit />}
        {tab === 'conta' && <Account />}
      </div>
    </div>
  );
}

function useSave() {
  const { refresh } = useApp();
  const { run, busy } = useAction();
  return { busy, save: async (body: Row) => { if (await run(() => PUT('/settings', body), 'Configurações salvas.')) await refresh(); } };
}

function Company() {
  const { me } = useApp();
  const { save, busy } = useSave();
  const [c, setC] = useState<Row>({ ...(me?.settings.company ?? {}) });
  const f = (k: string, label: string, span = '') => <Field label={label} className={span}><input className="input" value={c[k] ?? ''} onChange={(e) => setC({ ...c, [k]: e.target.value })} /></Field>;
  return (
    <div className="card card-pad">
      <div className="grid-form">
        {f('name', 'Razão social', 'span-2')}{f('tradeName', 'Nome fantasia')}{f('document', 'CNPJ / CPF')}{f('phone', 'Telefone')}{f('email', 'E-mail')}{f('address', 'Endereço', 'span-2')}{f('city', 'Cidade')}{f('state', 'UF')}{f('pixKey', 'Chave PIX (exibida nos documentos)', 'span-2')}
        <Field label="Termos e condições padrão (orçamentos)" className="span-3"><textarea className="textarea" value={c.terms ?? ''} onChange={(e) => setC({ ...c, terms: e.target.value })} /></Field>
        <Field label="Mensagem de rodapé dos documentos" className="span-3"><input className="input" value={c.footer ?? ''} onChange={(e) => setC({ ...c, footer: e.target.value })} /></Field>
      </div>
      <Btn variant="primary" loading={busy} style={{ marginTop: 14 }} onClick={() => save({ company: c })}>Salvar</Btn>
    </div>
  );
}

function Business() {
  const { me } = useApp();
  const { save, busy } = useSave();
  const [seg, setSeg] = useState<string>(me?.settings.segment ?? 'COMPLETO');
  const [mods, setMods] = useState<string[]>(me?.settings.modules ?? []);
  const apply = (id: string) => { setSeg(id); setMods([...segmentById(id).modules]); };
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="card card-pad">
        <div className="label">Tipo de negócio (define os módulos e os nomes sugeridos)</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 8 }}>
          {SEGMENTS.map((s) => (
            <button key={s.id} type="button" aria-pressed={seg === s.id} onClick={() => apply(s.id)} style={{ textAlign: 'left', padding: 10, borderRadius: 8, border: `1px solid ${seg === s.id ? 'var(--primary)' : 'var(--hairline-strong)'}`, background: seg === s.id ? 'var(--primary-soft)' : 'var(--surface)' }}>
              <div style={{ fontWeight: 600 }}>{s.name}</div><div className="hint">{s.description}</div>
            </button>
          ))}
        </div>
      </div>
      <div className="card card-pad">
        <div className="label">Módulos ativos (os dados são mantidos ao desligar)</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 6 }}>
          {MODULES.map((m) => (
            <label key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" disabled={m.always} checked={mods.includes(m.id)} onChange={(e) => setMods(e.target.checked ? [...mods, m.id] : mods.filter((x) => x !== m.id))} /> {m.label}
            </label>
          ))}
        </div>
        <Btn variant="primary" loading={busy} style={{ marginTop: 14 }} onClick={() => save({ segment: seg, modules: mods })}>Salvar módulos</Btn>
      </div>
    </div>
  );
}

function Rules() {
  const { me } = useApp();
  const { save, busy } = useSave();
  const [c, setC] = useState<Row>({ ...(me?.settings.config ?? {}) });
  const n = (k: string, label: string, hint: string, step = 1) => <Field label={label} hint={hint}><NumInput value={c[k] ?? 0} step={step} onChange={(v) => setC({ ...c, [k]: v || 0 })} /></Field>;
  const b = (k: string, label: string, hint: string) => <Field label={label} hint={hint}><label style={{ display: 'flex', gap: 8, alignItems: 'center', height: 34 }}><input type="checkbox" checked={!!c[k]} onChange={(e) => setC({ ...c, [k]: e.target.checked })} /> Ativado</label></Field>;
  return (
    <div className="card card-pad">
      <div className="grid-form">
        {b('allowNegativeStock', 'Vender sem estoque', 'Permite saldo negativo (não recomendado).')}
        {b('requireCashSession', 'Exigir caixa aberto', 'Recebimentos em dinheiro só com o caixa aberto.')}
        <Field label="Base da comissão" hint="Faturamento ou lucro bruto."><select className="select" value={c.commissionBase ?? 'FATURAMENTO'} onChange={(e) => setC({ ...c, commissionBase: e.target.value })}><option value="FATURAMENTO">Faturamento</option><option value="LUCRO">Lucro bruto</option></select></Field>
        {n('maxDiscountPctSeller', 'Desconto máximo do vendedor (%)', 'Gerentes e administradores não têm limite.')}
        {n('lateFeePct', 'Multa por atraso (%)', 'Aplicada uma vez sobre o saldo vencido.', 0.1)}
        {n('interestPctMonthly', 'Juros de mora (% ao mês)', 'Proporcional aos dias de atraso.', 0.1)}
        {n('quoteValidityDays', 'Validade padrão do orçamento (dias)', '')}
        {n('conditionalDays', 'Prazo padrão do condicional (dias)', '')}
        {n('defaultWarrantyDays', 'Garantia padrão das OS (dias)', '')}
      </div>
      <Btn variant="primary" loading={busy} style={{ marginTop: 14 }} onClick={() => save({ config: c })}>Salvar regras</Btn>
    </div>
  );
}

function Users() {
  const { data, error, loading, reload } = useFetch<Row[]>('/users');
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  return (
    <div>
      <div className="toolbar"><Btn variant="primary" onClick={() => setEdit('new')} style={{ marginLeft: 'auto' }}><Plus size={15} /> Novo usuário</Btn></div>
      <div className="card"><DataTable cols={[
        { key: 'name', header: 'Nome', render: (u) => <strong>{u.name}</strong> }, { key: 'email', header: 'E-mail' }, { key: 'role', header: 'Perfil', render: (u) => ROLES.find((r) => r.value === u.role)?.label },
        { key: 'employee_name', header: 'Funcionário', render: (u) => u.employee_name ?? '—' }, { key: 'last_login_at', header: 'Último acesso', render: (u) => (u.last_login_at ? fmtDateTime(u.last_login_at) : 'Nunca') },
        { key: 'active', header: 'Situação', render: (u) => <StatusBadge status={u.active ? 'ABERTO' : 'CANCELADO'} label={u.active ? 'Ativo' : 'Inativo'} /> },
      ]} rows={data ?? []} onRowClick={setEdit} /></div>
      {edit && <UserForm initial={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void reload(); }} />}
    </div>
  );
}

function UserForm({ initial, onClose, onSaved }: { initial: Row | null; onClose: () => void; onSaved: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ name: initial?.name ?? '', email: initial?.email ?? '', role: initial?.role ?? 'VENDEDOR', password: '', employeeId: (initial?.employee_id ?? null) as string | null, active: initial ? !!initial.active : true });
  const ok = f.name.trim() && f.email.trim() && (initial ? f.password === '' || f.password.length >= 8 : f.password.length >= 8);
  return (
    <Modal title={initial ? `Usuário: ${initial.name}` : 'Novo usuário'} onClose={onClose} footer={<><Btn onClick={onClose}>Cancelar</Btn><Btn variant="primary" loading={busy} disabled={!ok} onClick={async () => {
      const body = { name: f.name, email: f.email, role: f.role, employee_id: f.employeeId, active: f.active, ...(f.password ? { password: f.password } : {}) };
      if (await run(() => (initial ? PATCH(`/users/${initial.id}`, body) : POST('/users', body)), 'Usuário salvo.')) onSaved();
    }}>Salvar</Btn></>}>
      <div className="grid-form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Field label="Nome *"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="E-mail *"><input className="input" type="email" disabled={!!initial} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Perfil de acesso"><select className="select" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></Field>
        <Field label="Funcionário vinculado" hint="Usado como vendedor/técnico padrão."><EntitySelect entity="employees" value={f.employeeId} onChange={(id) => setF({ ...f, employeeId: id })} placeholder="Opcional" /></Field>
        <Field label={initial ? 'Nova senha (opcional)' : 'Senha * (mín. 8 caracteres)'}><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        {initial && <Field label="Situação"><label style={{ display: 'flex', gap: 8, alignItems: 'center', height: 34 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Usuário ativo</label></Field>}
      </div>
    </Modal>
  );
}

function Audit() {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useFetch<Paged>(`/audit${qs({ page, pageSize: 40 })}`);
  useEffect(() => { void reload(); }, [page, reload]);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  return (
    <div className="card">
      <DataTable cols={[{ key: 'created_at', header: 'Quando', render: (a) => fmtDateTime(a.created_at) }, { key: 'user_name', header: 'Quem' }, { key: 'action', header: 'Ação', render: (a) => <span className="badge">{a.action}</span> }, { key: 'entity', header: 'Onde' }, { key: 'summary', header: 'Detalhe', render: (a) => a.summary ?? '' }]} rows={data?.items ?? []} />
      {data && <div style={{ padding: '0 12px' }}><Pager page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} /></div>}
    </div>
  );
}

function Account() {
  const { me } = useApp();
  const { run, busy } = useAction();
  const [f, setF] = useState({ current: '', password: '', again: '' });
  return (
    <div className="card card-pad" style={{ maxWidth: 480 }}>
      <p style={{ marginTop: 0 }}>Conectado como <strong>{me?.user.name}</strong> ({me?.user.email}).</p>
      <Field label="Senha atual"><input className="input" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>
      <Field label="Nova senha (mín. 8 caracteres)" className=""><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
      <Field label="Repita a nova senha" className="" error={f.again && f.again !== f.password ? 'As senhas não conferem.' : undefined}><input className="input" type="password" autoComplete="new-password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} /></Field>
      <Btn variant="primary" loading={busy} style={{ marginTop: 12 }} disabled={!f.current || f.password.length < 8 || f.password !== f.again} onClick={async () => { if (await run(() => POST('/auth/password', { current: f.current, password: f.password }), 'Senha alterada.')) setF({ current: '', password: '', again: '' }); }}>Alterar senha</Btn>
    </div>
  );
}
