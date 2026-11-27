import { useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { POST } from '../lib/api';
import { useAction, useApp, type Me } from '../lib/app';
import { SEGMENTS } from '../../shared/segments';
import { Btn, Field } from '../ui/kit';

export function LoginPage() {
  const { hasUsers, setMe, refresh } = useApp();
  const { run, busy } = useAction();
  const [f, setF] = useState({ name: '', email: '', password: '', companyName: '', segment: 'COMPLETO' });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const setup = !hasUsers;

  const submit = async () => {
    const r = await run(() => POST<Me>(setup ? '/auth/setup' : '/auth/login', setup ? f : { email: f.email, password: f.password }));
    if (r) { setMe(r); void refresh(); }
  };
  const ok = f.email && f.password.length >= (setup ? 8 : 1) && (!setup || f.name);

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div style={{ width: '100%', maxWidth: setup ? 720 : 400 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20, justifyContent: 'center' }}>
          <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--primary)', display: 'grid', placeItems: 'center', color: '#fff' }}><PackageCheck size={20} /></div>
          <span style={{ fontSize: 22, fontWeight: 600, letterSpacing: -0.5 }}>SERVMAX</span>
        </div>
        <form className="card card-pad" onSubmit={(e) => { e.preventDefault(); if (ok) void submit(); }}>
          <h1 className="page-title" style={{ fontSize: 18 }}>{setup ? 'Configuração inicial' : 'Entrar'}</h1>
          <p className="page-sub" style={{ marginBottom: 16 }}>{setup ? 'Crie o administrador e escolha o perfil do seu negócio. Dá para mudar depois.' : 'Acesse com seu e-mail e senha.'}</p>
          <div className="grid-form" style={{ gridTemplateColumns: setup ? '1fr 1fr' : '1fr' }}>
            {setup && <Field label="Seu nome *"><input className="input" autoFocus value={f.name} onChange={(e) => set('name', e.target.value)} autoComplete="name" /></Field>}
            {setup && <Field label="Nome da empresa"><input className="input" value={f.companyName} onChange={(e) => set('companyName', e.target.value)} /></Field>}
            <Field label="E-mail *"><input className="input" type="email" autoFocus={!setup} value={f.email} onChange={(e) => set('email', e.target.value)} autoComplete="username" /></Field>
            <Field label={setup ? 'Senha * (mínimo 8 caracteres)' : 'Senha *'}><input className="input" type="password" value={f.password} onChange={(e) => set('password', e.target.value)} autoComplete={setup ? 'new-password' : 'current-password'} /></Field>
          </div>
          {setup && (
            <>
              <div className="label" style={{ marginTop: 16 }}>Tipo de negócio</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 }}>
                {SEGMENTS.map((s) => (
                  <button type="button" key={s.id} onClick={() => set('segment', s.id)} aria-pressed={f.segment === s.id}
                    style={{ textAlign: 'left', padding: 10, borderRadius: 8, border: `1px solid ${f.segment === s.id ? 'var(--primary)' : 'var(--hairline-strong)'}`, background: f.segment === s.id ? 'var(--primary-soft)' : 'var(--surface)' }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{s.name}</div>
                    <div className="hint">{s.description}</div>
                  </button>
                ))}
              </div>
            </>
          )}
          <Btn variant="primary" loading={busy} disabled={!ok} onClick={submit} style={{ width: '100%', marginTop: 18, height: 38 }}>{setup ? 'Criar e entrar' : 'Entrar'}</Btn>
          <button type="submit" hidden />
        </form>
      </div>
    </div>
  );
}
