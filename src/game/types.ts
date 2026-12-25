// Tipos públicos do motor puro do Jogo da Vida.
// Dinheiro é sempre inteiro (unidades de $1). Sem React, sem rede.
import type boardJson from "./board.json";

export type SpaceId = string;
export type PlayerId = string;

export type SeguroTipo = "carro" | "vida" | "casa";
export type OfertaItem = "seguro_carro" | "seguro_vida" | "seguro_casa" | "acao";

export interface Seguros { carro: boolean; vida: boolean; casa: boolean; }

export interface Profissao { nome: string; salario: number; }

export interface PromissoryNote {
  id: string;
  /** valor devido (dívida): 25000 */
  valor: number;
  /** crédito recebido ao emitir: 20000 */
  credito: number;
}

export type WealthTipo = "dividindo_lucros" | "dividendo_despesa" | "isencao";
export interface WealthCard { id: string; tipo: WealthTipo; }

export type PlayerStatus = "jogando" | "milionario" | "magnata" | "falido";

export interface Player {
  id: PlayerId;
  nome: string;
  /** casa atual (id do board) */
  pos: SpaceId;
  money: number;
  profissao: Profissao | null;
  seguros: Seguros;
  /** 0 ou 1 (máx. 1 ação) */
  acoes: number;
  filhos: number;
  notas: PromissoryNote[];
  cartoes: WealthCard[];
  skipNext: boolean;
  isencaoAtiva: boolean;
  status: PlayerStatus;
}

export interface GameState {
  players: Player[];
  /** ordem de sucessão do pedágio U59: índice 0 = dono atual */
  tollOwnerQueue: PlayerId[];
  firstMillionaireId: PlayerId | null;
  luckyNumber: number | null;
  wealthDeck: WealthCard[];
  noteCounter: number;
  turnCount: number;
}

// ---- board.json ----
export type BoardEffect =
  | { t: "din"; v: number }
  | { t: "pagamento"; juros: boolean }
  | { t: "prof"; nome: string; salario: number; andar: number }
  | { t: "oferta"; item: OfertaItem; preco: number }
  | { t: "sem_seguro"; s: SeguroTipo; v: number }
  | { t: "com_seguro"; s: SeguroTipo; v: number }
  | { t: "perde_seguro"; s: SeguroTipo }
  | { t: "acoes"; v: number }
  | { t: "pular" }
  | { t: "girar_de_novo" }
  | { t: "girar_x"; v: number }
  | { t: "se_girou"; n: number; v: number }
  | { t: "meio_salario" }
  | { t: "filhos"; n: number }
  | { t: "aniversario" }
  | { t: "sorte" }
  | { t: "casamento" }
  | { t: "casa"; preco: number }
  | { t: "enchente" }
  | { t: "voltar"; n: number }
  | { t: "impedido"; vai: string }
  | { t: "pedagio"; v: number }
  | { t: "vinganca" }
  | { t: "juizo" }
  | { t: "milionario" };

export interface BoardSpace {
  id: string;
  texto: string;
  cor: string;
  ef: BoardEffect[];
  prox: string[];
  ant?: string;
  pare?: boolean;
  multi?: boolean;
}
export type BoardData = BoardSpace[];
export type BoardJsonData = typeof boardJson;

// ---- decisões interativas / política automática ----
export type DecisionChoice = string | number | boolean;

export interface ForkOptionPreview {
  option: SpaceId;
  landingId: SpaceId;
  landingTexto: string;
  stepsPlanned: number;
  /** parou num PARE antes de gastar os passos */
  stoppedEarly: boolean;
  /** terminaria exatamente no IMPEDIDO (X1): o carro é desviado para U24 */
  blocked?: boolean;
  blockedNote?: string;
  /** pouso numa profissão que disparou o andar extra */
  viaProfissao?: string;
  /** casa de pouso ocupada: empurra até a próxima livre */
  occupiedPush?: boolean;
}

export type PendingDecision =
  | { kind: "fork"; playerId: PlayerId; at: SpaceId; options: SpaceId[]; stepsRemaining?: number; preview?: ForkOptionPreview[] }
  | { kind: "prof_extra"; playerId: PlayerId; space: SpaceId; steps: number }
  | { kind: "girar_de_novo"; playerId: PlayerId; space: SpaceId }
  | { kind: "oferta"; playerId: PlayerId; space: SpaceId; item: OfertaItem; preco: number }
  | { kind: "casa_andar1"; playerId: PlayerId; space: SpaceId }
  | { kind: "bolsa"; playerId: PlayerId; space: SpaceId }
  | { kind: "sorte"; playerId: PlayerId; space: SpaceId }
  | { kind: "casamento"; playerId: PlayerId; space: SpaceId }
  | { kind: "vinganca_alvo"; playerId: PlayerId; space: SpaceId; candidates: PlayerId[] }
  | { kind: "juizo"; playerId: PlayerId; space: SpaceId }
  | { kind: "milionario_numero"; playerId: PlayerId; space: SpaceId };

export type Rng = () => number;
export type AutoDecide = (decision: PendingDecision, rng: Rng) => DecisionChoice;

export interface ApplyTurnOptions { autoDecide?: AutoDecide; }

export interface GameEvent {
  /** tipo livre, ex.: "step", "pagamento", "din", "pedagio", "impedido", "pare" */
  type: string;
  playerId?: PlayerId;
  spaceId?: string;
  amount?: number;
  toId?: PlayerId;
  note?: string;
  roll?: number;
  [key: string]: unknown;
}

export interface TurnResult { state: GameState; events: GameEvent[]; }
export interface PayObligatoryOptions {
  toId?: PlayerId | null;
  /** default true. false = proibido emitir promissória (vingança/aposta) */
  allowNotes?: boolean;
  reason?: string;
  /** default true: consome isenção ativa se houver */
  waiveByIsencao?: boolean;
}
export interface WealthUseOptions { reason?: string; }

