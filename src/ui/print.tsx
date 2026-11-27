import type { ReactNode } from 'react';
import { Printer } from 'lucide-react';
import { useApp } from '../lib/app';
import { Btn, Modal } from './kit';

/** Modal com cabeçalho da empresa; o botão imprime só o documento (CSS @media print). */
export function PrintModal({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  const { me } = useApp();
  const c = me?.settings.company ?? {};
  return (
    <Modal title={title} onClose={onClose} size="lg" footer={<>{actions}<Btn onClick={onClose}>Fechar</Btn><Btn variant="primary" onClick={() => window.print()}><Printer size={14} /> Imprimir</Btn></>}>
      <div className="doc">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, borderBottom: '2px solid var(--ink)', paddingBottom: 8, marginBottom: 10 }}>
          <div>
            <h2>{c.tradeName || c.name}</h2>
            <div>{c.name !== c.tradeName && c.tradeName ? c.name : ''}</div>
            <div>{[c.document && `CNPJ/CPF ${c.document}`, c.phone, c.email].filter(Boolean).join(' · ')}</div>
            <div>{[c.address, c.city, c.state].filter(Boolean).join(' - ')}</div>
          </div>
          <div style={{ textAlign: 'right' }}><strong>{title}</strong></div>
        </div>
        {children}
        {c.footer && <div style={{ marginTop: 16, textAlign: 'center', fontSize: 12 }}>{c.footer}</div>}
      </div>
    </Modal>
  );
}
