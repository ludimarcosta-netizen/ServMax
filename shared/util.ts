export const brl = (cents: number | null | undefined): string =>
  ((cents ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "1.234,56" | "1234.56" | 12.5 -> centavos inteiros. */
export function toCents(v: unknown): number {
  if (typeof v === 'number') return Math.round(v * 100);
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export const centsToInput = (c: number | null | undefined): string => ((c ?? 0) / 100).toFixed(2).replace('.', ',');
export const round3 = (n: number): number => Math.round(n * 1000) / 1000;
export const fmtQty = (n: number): string => (Number.isInteger(n) ? String(n) : n.toLocaleString('pt-BR', { maximumFractionDigits: 3 }));
export const fmtDate = (iso?: string | null): string => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
export const fmtDateTime = (iso?: string | null): string =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';

export const PAYMENT_METHODS = [
  { value: 'DINHEIRO', label: 'Dinheiro' },
  { value: 'PIX', label: 'PIX' },
  { value: 'DEBITO', label: 'Cartão de débito' },
  { value: 'CREDITO', label: 'Cartão de crédito' },
  { value: 'BOLETO', label: 'Boleto' },
  { value: 'CREDIARIO', label: 'Crediário / fiado' },
  { value: 'TRANSFERENCIA', label: 'Transferência' },
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]['value'];
/** Métodos recebidos na hora (quitam o título imediatamente). */
export const INSTANT_METHODS: string[] = ['DINHEIRO', 'PIX', 'DEBITO', 'TRANSFERENCIA'];

export const methodLabel = (m?: string | null): string => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? (m || '—');

export const STATUS_LABEL: Record<string, string> = {
  ABERTA: 'Aberta', ABERTO: 'Aberto', CONCLUIDA: 'Concluída', CONCLUIDO: 'Concluído', CANCELADA: 'Cancelada', CANCELADO: 'Cancelado',
  RASCUNHO: 'Rascunho', ENVIADO: 'Enviado', APROVADO: 'Aprovado', RECUSADO: 'Recusado', EXPIRADO: 'Expirado', CONVERTIDO: 'Convertido',
  PARCIAL: 'Parcial', PAGO: 'Pago', RECEBIDA: 'Recebida',
  EM_ANALISE: 'Em análise', AGUARDANDO_APROVACAO: 'Aguardando aprovação', AGUARDANDO_PECA: 'Aguardando peça',
  EM_EXECUCAO: 'Em execução', ENTREGUE: 'Entregue',
  PLANEJAMENTO: 'Planejamento', EM_ANDAMENTO: 'Em andamento', PAUSADA: 'Pausada', PENDENTE: 'Pendente', PAGA: 'Paga',
  AGENDADO: 'Agendado', REALIZADO: 'Realizado', FATURADA: 'Faturada',
};

export const WORK_ORDER_FLOW: Record<string, string[]> = {
  ABERTA: ['EM_ANALISE', 'EM_EXECUCAO', 'AGUARDANDO_APROVACAO', 'CANCELADA'],
  EM_ANALISE: ['AGUARDANDO_APROVACAO', 'EM_EXECUCAO', 'AGUARDANDO_PECA', 'CANCELADA'],
  AGUARDANDO_APROVACAO: ['EM_EXECUCAO', 'EM_ANALISE', 'CANCELADA'],
  AGUARDANDO_PECA: ['EM_EXECUCAO', 'CANCELADA'],
  EM_EXECUCAO: ['AGUARDANDO_PECA', 'CONCLUIDA', 'CANCELADA'],
  CONCLUIDA: ['ENTREGUE', 'EM_EXECUCAO'],
  ENTREGUE: [],
  CANCELADA: [],
};

export const QUOTE_FLOW: Record<string, string[]> = {
  RASCUNHO: ['ENVIADO', 'APROVADO', 'RECUSADO'],
  ENVIADO: ['APROVADO', 'RECUSADO', 'EXPIRADO', 'RASCUNHO'],
  APROVADO: ['RECUSADO'],
  RECUSADO: ['RASCUNHO'],
  EXPIRADO: ['RASCUNHO', 'ENVIADO'],
  CONVERTIDO: [],
};
