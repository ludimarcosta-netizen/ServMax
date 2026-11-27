import type { Resource } from './permissions';

export type FieldType = 'text' | 'longtext' | 'int' | 'number' | 'money' | 'bool' | 'date' | 'time' | 'enum' | 'ref' | 'email' | 'phone';

export interface FieldDef {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: { value: string; label: string }[];
  ref?: string; // chave de outra entidade
  max?: number;
  min?: number;
  default?: string | number | boolean | null;
  list?: boolean; // aparece na tabela
  span?: 1 | 2 | 3; // largura no formulário (colunas)
  group?: string;
}

export interface EntityDef {
  key: string;
  table: string;
  resource: Resource;
  module: string;
  label: string;
  plural: string;
  titleField: string;
  search: string[];
  orderBy: string;
  softDelete: boolean;
  fields: FieldDef[];
  filters?: string[]; // campos enum/ref filtráveis na listagem
}

const UF = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ').map((v) => ({ value: v, label: v }));
const opt = (...v: string[]) => v.map((x) => ({ value: x, label: x }));

const address = (g = 'Endereço'): FieldDef[] => [
  { name: 'zip_code', label: 'CEP', type: 'text', max: 10, group: g },
  { name: 'street', label: 'Rua', type: 'text', span: 2, group: g },
  { name: 'number', label: 'Número', type: 'text', max: 10, group: g },
  { name: 'complement', label: 'Complemento', type: 'text', group: g },
  { name: 'neighborhood', label: 'Bairro', type: 'text', group: g },
  { name: 'city', label: 'Cidade', type: 'text', group: g, list: false },
  { name: 'state', label: 'UF', type: 'enum', options: UF, group: g },
];

export const ENTITIES: EntityDef[] = [
  {
    key: 'customers', table: 'customers', resource: 'customers', module: 'clientes', label: 'Cliente', plural: 'Clientes',
    titleField: 'name', search: ['name', 'trade_name', 'document', 'phone', 'email'], orderBy: 'name', softDelete: true, filters: ['kind'],
    fields: [
      { name: 'kind', label: 'Tipo', type: 'enum', options: [{ value: 'PF', label: 'Pessoa física' }, { value: 'PJ', label: 'Pessoa jurídica' }], default: 'PF', required: true, group: 'Dados' },
      { name: 'name', label: 'Nome / Razão social', type: 'text', required: true, list: true, span: 2, group: 'Dados' },
      { name: 'trade_name', label: 'Nome fantasia', type: 'text', group: 'Dados' },
      { name: 'document', label: 'CPF / CNPJ', type: 'text', list: true, max: 20, group: 'Dados' },
      { name: 'phone', label: 'Telefone', type: 'phone', list: true, group: 'Contato' },
      { name: 'whatsapp', label: 'WhatsApp', type: 'phone', group: 'Contato' },
      { name: 'email', label: 'E-mail', type: 'email', group: 'Contato' },
      { name: 'birth_date', label: 'Nascimento / fundação', type: 'date', group: 'Contato' },
      ...address(),
      { name: 'credit_limit_cents', label: 'Limite de crediário', type: 'money', default: 0, group: 'Crédito' },
      { name: 'notes', label: 'Observações', type: 'longtext', span: 3, group: 'Crédito' },
    ],
  },
  {
    key: 'suppliers', table: 'suppliers', resource: 'suppliers', module: 'fornecedores', label: 'Fornecedor', plural: 'Fornecedores',
    titleField: 'name', search: ['name', 'trade_name', 'document', 'contact_name'], orderBy: 'name', softDelete: true,
    fields: [
      { name: 'name', label: 'Razão social', type: 'text', required: true, list: true, span: 2, group: 'Dados' },
      { name: 'trade_name', label: 'Nome fantasia', type: 'text', group: 'Dados' },
      { name: 'document', label: 'CNPJ / CPF', type: 'text', list: true, group: 'Dados' },
      { name: 'contact_name', label: 'Contato', type: 'text', list: true, group: 'Contato' },
      { name: 'phone', label: 'Telefone', type: 'phone', list: true, group: 'Contato' },
      { name: 'email', label: 'E-mail', type: 'email', group: 'Contato' },
      ...address(),
      { name: 'notes', label: 'Observações', type: 'longtext', span: 3, group: 'Dados' },
    ],
  },
  {
    key: 'categories', table: 'categories', resource: 'categories', module: 'produtos', label: 'Categoria', plural: 'Categorias',
    titleField: 'name', search: ['name'], orderBy: 'name', softDelete: true,
    fields: [{ name: 'name', label: 'Nome', type: 'text', required: true, list: true, span: 3 }],
  },
  {
    key: 'employees', table: 'employees', resource: 'employees', module: 'funcionarios', label: 'Funcionário', plural: 'Funcionários',
    titleField: 'name', search: ['name', 'document', 'job_title', 'department'], orderBy: 'name', softDelete: true, filters: ['department'],
    fields: [
      { name: 'name', label: 'Nome', type: 'text', required: true, list: true, span: 2, group: 'Dados' },
      { name: 'document', label: 'CPF', type: 'text', group: 'Dados' },
      { name: 'job_title', label: 'Cargo', type: 'text', list: true, group: 'Contrato' },
      { name: 'department', label: 'Setor', type: 'text', list: true, group: 'Contrato' },
      { name: 'hire_date', label: 'Admissão', type: 'date', list: true, group: 'Contrato' },
      { name: 'salary_cents', label: 'Salário base', type: 'money', default: 0, group: 'Contrato' },
      { name: 'commission_pct', label: 'Comissão (%)', type: 'number', default: 0, min: 0, max: 100, group: 'Contrato' },
      { name: 'is_seller', label: 'Atua como vendedor', type: 'bool', default: false, group: 'Funções' },
      { name: 'is_technician', label: 'Atua como técnico', type: 'bool', default: false, group: 'Funções' },
      { name: 'phone', label: 'Telefone', type: 'phone', group: 'Contato' },
      { name: 'email', label: 'E-mail', type: 'email', group: 'Contato' },
      { name: 'birth_date', label: 'Nascimento', type: 'date', group: 'Contato' },
      { name: 'notes', label: 'Observações', type: 'longtext', span: 3, group: 'Contato' },
    ],
  },
  {
    key: 'appointments', table: 'appointments', resource: 'agenda', module: 'agenda', label: 'Compromisso', plural: 'Agenda',
    titleField: 'title', search: ['title', 'notes'], orderBy: 'date DESC, start_time', softDelete: false, filters: ['status', 'kind', 'employee_id'],
    fields: [
      { name: 'title', label: 'Título', type: 'text', required: true, list: true, span: 3 },
      { name: 'kind', label: 'Tipo', type: 'enum', options: opt('COMPROMISSO', 'VISITA', 'ENTREGA', 'REUNIAO', 'SERVICO'), default: 'COMPROMISSO', list: true },
      { name: 'date', label: 'Data', type: 'date', required: true, list: true },
      { name: 'start_time', label: 'Início', type: 'time', list: true },
      { name: 'end_time', label: 'Fim', type: 'time' },
      { name: 'employee_id', label: 'Responsável', type: 'ref', ref: 'employees', list: true },
      { name: 'customer_id', label: 'Cliente', type: 'ref', ref: 'customers', list: true },
      { name: 'status', label: 'Situação', type: 'enum', options: [{ value: 'AGENDADO', label: 'Agendado' }, { value: 'REALIZADO', label: 'Realizado' }, { value: 'CANCELADO', label: 'Cancelado' }], default: 'AGENDADO', list: true },
      { name: 'notes', label: 'Observações', type: 'longtext', span: 3 },
    ],
  },
  {
    key: 'attendance', table: 'attendance', resource: 'employees', module: 'funcionarios', label: 'Registro de ponto', plural: 'Ponto',
    titleField: 'date', search: ['note'], orderBy: 'date DESC', softDelete: false, filters: ['employee_id'],
    fields: [
      { name: 'employee_id', label: 'Funcionário', type: 'ref', ref: 'employees', required: true, list: true, span: 2 },
      { name: 'date', label: 'Data', type: 'date', required: true, list: true },
      { name: 'clock_in', label: 'Entrada', type: 'time', list: true },
      { name: 'clock_out', label: 'Saída', type: 'time', list: true },
      { name: 'note', label: 'Observação', type: 'text', span: 3 },
    ],
  },
];

export const entityByKey = (k: string): EntityDef | undefined => ENTITIES.find((e) => e.key === k);
