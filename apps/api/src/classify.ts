/**
 * Classificação dos lançamentos. Só 'normal' entra em receitas/gastos:
 * pagamento de fatura, transferência entre contas próprias e movimentação de
 * investimento não são consumo nem renda, e contá-los duplicaria valores.
 */
export type Kind = 'normal' | 'card_payment' | 'internal_transfer' | 'investment';

const CARD_PAYMENT = /credit card payment|pagamento\s+(d[ae]\s+)?fatura|fatura\s+(paga|do\s+cart)|pagamento\s+recebido/i;
const INTERNAL = /same person transfer|mesma\s+titularidade|transfer[eê]ncia\s+(entre\s+)?contas?\s+pr[oó]prias?/i;
const INVESTMENT =
  /investment|investimento|renda\s+fixa|renda\s+vari[aá]vel|fixed\s+income|variable\s+income|\brdb\b|\bcdb\b|tesouro|treasury|aplica[cç][aã]o|resgate/i;

export function classify(category: string | null, description: string): Kind {
  const text = `${category ?? ''} | ${description}`;
  if (CARD_PAYMENT.test(text)) return 'card_payment';
  if (INTERNAL.test(text)) return 'internal_transfer';
  if (INVESTMENT.test(text)) return 'investment';
  return 'normal';
}

/** Nomes em português para as categorias mais comuns da Pluggy (o original fica no banco). */
const PT: Record<string, string> = {
  groceries: 'Mercado',
  supermarkets: 'Mercado',
  'eating out': 'Restaurantes',
  restaurants: 'Restaurantes',
  'food delivery': 'Delivery',
  'food and drinks': 'Alimentação',
  'bakeries': 'Padaria',
  transport: 'Transporte',
  'taxi and ride-hailing': 'Apps de transporte',
  'ride-hailing': 'Apps de transporte',
  'public transportation': 'Transporte público',
  'gas stations': 'Combustível',
  fuel: 'Combustível',
  parking: 'Estacionamento',
  'automotive': 'Automóvel',
  'car rental': 'Aluguel de carro',
  travel: 'Viagens',
  airport: 'Viagens',
  hotels: 'Hospedagem',
  shopping: 'Compras',
  'online shopping': 'Compras online',
  clothing: 'Vestuário',
  electronics: 'Eletrônicos',
  'video streaming': 'Streaming',
  'music streaming': 'Streaming',
  streaming: 'Streaming',
  entertainment: 'Lazer',
  leisure: 'Lazer',
  gaming: 'Jogos',
  health: 'Saúde',
  pharmacy: 'Farmácia',
  'health insurance': 'Plano de saúde',
  gyms: 'Academia',
  'gyms and fitness centers': 'Academia',
  education: 'Educação',
  'courses': 'Educação',
  housing: 'Moradia',
  rent: 'Aluguel',
  'utilities': 'Contas de casa',
  'electricity': 'Energia',
  water: 'Água',
  telecommunications: 'Telefonia e internet',
  'internet': 'Telefonia e internet',
  'mobile': 'Telefonia e internet',
  services: 'Serviços',
  'digital services': 'Serviços digitais',
  software: 'Assinaturas de software',
  'subscriptions': 'Assinaturas',
  insurance: 'Seguros',
  taxes: 'Impostos',
  'tax on financial operations': 'Impostos e tarifas',
  'bank fees': 'Tarifas bancárias',
  fees: 'Tarifas',
  'credit card fees': 'Tarifas do cartão',
  'interests charged': 'Juros pagos',
  'loans': 'Empréstimos',
  'loan payment': 'Empréstimos',
  'financing': 'Financiamentos',
  transfer: 'Transferências',
  transfers: 'Transferências',
  'pix': 'Pix',
  'transfers - pix': 'Pix',
  'same person transfer': 'Entre contas próprias',
  'credit card payment': 'Pagamento de fatura',
  investments: 'Investimentos',
  investment: 'Investimentos',
  'fixed income investment': 'Renda fixa',
  'variable income investment': 'Renda variável',
  'proceeds interests and dividends': 'Rendimentos e dividendos',
  salary: 'Salário',
  'income': 'Receitas',
  'wage': 'Salário',
  refund: 'Estornos',
  cashback: 'Cashback',
  donations: 'Doações',
  pets: 'Pets',
  'personal care': 'Cuidados pessoais',
  'beauty': 'Beleza',
  gifts: 'Presentes',
  'children': 'Filhos',
  cash: 'Saque',
  'cash withdrawal': 'Saque',
  'atm': 'Saque',
  other: 'Outros',
  others: 'Outros',
  uncategorized: 'Sem categoria',
};

export function categoryLabel(category: string | null | undefined): string {
  if (!category) return 'Sem categoria';
  return PT[category.trim().toLowerCase()] ?? category;
}
