export type ModuleId =
  | 'dashboard' | 'vendas' | 'orcamentos' | 'condicional' | 'os' | 'obras' | 'compras'
  | 'produtos' | 'estoque' | 'financeiro' | 'funcionarios' | 'agenda' | 'relatorios'
  | 'clientes' | 'fornecedores';

export const MODULES: { id: ModuleId; label: string; always?: boolean }[] = [
  { id: 'dashboard', label: 'Painel', always: true },
  { id: 'vendas', label: 'Vendas / PDV' },
  { id: 'orcamentos', label: 'Orçamentos' },
  { id: 'condicional', label: 'Condicional' },
  { id: 'os', label: 'Ordens de serviço' },
  { id: 'obras', label: 'Obras e projetos' },
  { id: 'compras', label: 'Compras' },
  { id: 'produtos', label: 'Produtos e serviços' },
  { id: 'estoque', label: 'Estoque' },
  { id: 'financeiro', label: 'Financeiro e caixa' },
  { id: 'funcionarios', label: 'Funcionários' },
  { id: 'agenda', label: 'Agenda' },
  { id: 'relatorios', label: 'Relatórios' },
  { id: 'clientes', label: 'Clientes', always: true },
  { id: 'fornecedores', label: 'Fornecedores' },
];

export interface SegmentProfile {
  id: string;
  name: string;
  description: string;
  modules: ModuleId[];
  variantAttributes: string[];
  osLabel: string;
  osPlural: string;
}

const base: ModuleId[] = ['dashboard', 'clientes', 'financeiro', 'funcionarios', 'relatorios', 'agenda'];

export const SEGMENTS: SegmentProfile[] = [
  {
    id: 'LOJA_ROUPAS', name: 'Loja de roupas e acessórios',
    description: 'Grade de tamanho e cor, PDV, condicional, comissão de vendedores.',
    modules: [...base, 'vendas', 'condicional', 'orcamentos', 'produtos', 'estoque', 'compras', 'fornecedores'],
    variantAttributes: ['Tamanho', 'Cor'], osLabel: 'Ordem de serviço', osPlural: 'Ordens de serviço',
  },
  {
    id: 'ASSISTENCIA', name: 'Assistência técnica',
    description: 'Ordens de serviço com equipamento, peças, garantia e técnico.',
    modules: [...base, 'os', 'vendas', 'orcamentos', 'produtos', 'estoque', 'compras', 'fornecedores'],
    variantAttributes: ['Modelo'], osLabel: 'Ordem de serviço', osPlural: 'Ordens de serviço',
  },
  {
    id: 'SERVICOS', name: 'Prestação de serviços',
    description: 'Orçamento, atendimento agendado, execução e cobrança.',
    modules: [...base, 'os', 'orcamentos', 'vendas', 'produtos', 'estoque'],
    variantAttributes: [], osLabel: 'Atendimento', osPlural: 'Atendimentos',
  },
  {
    id: 'CONSTRUTORA', name: 'Construtora e obras',
    description: 'Obras com etapas, custos por material, medições, compras e orçamentos.',
    modules: [...base, 'obras', 'orcamentos', 'compras', 'produtos', 'estoque', 'fornecedores'],
    variantAttributes: [], osLabel: 'Ordem de serviço', osPlural: 'Ordens de serviço',
  },
  {
    id: 'COMERCIO', name: 'Comércio em geral',
    description: 'Vendas, estoque, compras e financeiro.',
    modules: [...base, 'vendas', 'orcamentos', 'produtos', 'estoque', 'compras', 'fornecedores'],
    variantAttributes: ['Variação'], osLabel: 'Ordem de serviço', osPlural: 'Ordens de serviço',
  },
  {
    id: 'COMPLETO', name: 'Completo (todos os módulos)',
    description: 'Habilita tudo; desligue o que não usa em Configurações.',
    modules: MODULES.map((m) => m.id),
    variantAttributes: ['Tamanho', 'Cor'], osLabel: 'Ordem de serviço', osPlural: 'Ordens de serviço',
  },
];

export const segmentById = (id?: string): SegmentProfile => SEGMENTS.find((s) => s.id === id) ?? SEGMENTS[SEGMENTS.length - 1];
