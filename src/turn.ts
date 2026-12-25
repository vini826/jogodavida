import {
  applyTurn, defaultAutoDecide, payObligatory, seededRng,
  type GameEvent, type GameState, type PendingDecision, type TurnResult,
} from './game/engine';
import type { AutoDecide, DecisionChoice } from './game/types';

const PROMPT_KINDS = new Set([
  'fork', 'oferta', 'bolsa', 'sorte', 'vinganca_alvo', 'juizo', 'milionario_numero', 'casa_andar1',
]);

export interface PendingPrompt { decision: PendingDecision; key: string; }

export interface InteractiveResult {
  result: TurnResult;
  pending: PendingPrompt | null;
}

function decisionKey(d: PendingDecision, counts: Map<string, number>): string {
  const base = `${d.kind}:${d.playerId}:${'space' in d ? d.space : ''}`;
  const n = (counts.get(base) ?? 0) + 1;
  counts.set(base, n);
  return `${base}#${n}`;
}

/**
 * Roda o turno de forma especulativa: decisões ainda não respondidas pelo
 * usuário são resolvidas pela política padrão e a primeira decisão que exige
 * toque é devolvida como `pending`. Ao responder (answers) e reexecutar com a
 * mesma seed, o turno inteiro é recalculado do estado original — o motor é
 * puro/clona o estado, então nada é aplicado duas vezes.
 */
export function runInteractiveTurn(
  state: GameState,
  playerId: string,
  roll: number,
  seed: number,
  answers: Map<string, DecisionChoice>,
): InteractiveResult {
  const counts = new Map<string, number>();
  const encountered: PendingPrompt[] = [];
  const policy: AutoDecide = (d, rng) => {
    const key = decisionKey(d, counts);
    encountered.push({ decision: d, key });
    if (answers.has(key)) return answers.get(key)!;
    return defaultAutoDecide(d, rng);
  };
  const result = applyTurn(state, playerId, roll, seededRng(seed), { autoDecide: policy });
  const pending = encountered.find((e) => PROMPT_KINDS.has(e.decision.kind) && !answers.has(e.key)) ?? null;
  return { result, pending };
}

/** Pega uma promissória: +$20.000 de crédito, dívida de $25.000. */
export function takeNote(state: GameState, playerId: string): GameState {
  const s = structuredClone(state);
  const p = s.players.find((x) => x.id === playerId);
  if (!p) throw new Error('jogador inexistente');
  p.notas.push({ id: `n${++s.noteCounter}`, valor: 25000, credito: 20000 });
  p.money += 20000;
  return s;
}

/** Quita uma promissória por $25.000 (só com saldo). */
export function repayNote(state: GameState, playerId: string): { state: GameState; ok: boolean } {
  const s = structuredClone(state);
  const p = s.players.find((x) => x.id === playerId);
  if (!p || p.notas.length === 0 || p.money < 25000) return { state, ok: false };
  p.money -= 25000;
  p.notas.shift();
  return { state: s, ok: true };
}

/** Consome um cartão de riqueza (volta ao fim do baralho) e devolve o novo estado. */
export function consumeWealthCard(state: GameState, playerId: string, cardId: string): GameState | null {
  const s = structuredClone(state);
  const p = s.players.find((x) => x.id === playerId);
  if (!p) return null;
  const i = p.cartoes.findIndex((c) => c.id === cardId);
  if (i < 0) return null;
  const [card] = p.cartoes.splice(i, 1);
  s.wealthDeck.push(card);
  return s;
}

/** Transfere obrigação de um jogador para outro (com promissória se preciso). */
export function transferObligatory(
  state: GameState, fromId: string, toId: string, amount: number, reason: string,
): TurnResult {
  return payObligatory(state, fromId, amount, { toId, reason });
}

export function landingGainExpense(events: GameEvent[], playerId: string): { spaceId: string | null; gain: number; expense: number } {
  const lands = events.filter((e) => e.type === 'land' && e.playerId === playerId);
  const spaceId = lands.length ? (lands[lands.length - 1].spaceId ?? null) : null;
  if (!spaceId) return { spaceId: null, gain: 0, expense: 0 };
  let gain = 0, expense = 0;
  for (const e of events) {
    if (e.playerId !== playerId || e.spaceId !== spaceId) continue;
    if (!['din', 'acoes', 'com_seguro', 'sem_seguro', 'girar_x', 'se_girou', 'meio_salario'].includes(e.type)) continue;
    const amt = typeof e.amount === 'number' ? e.amount : 0;
    if (amt > 0) gain += amt; else expense += -amt;
  }
  return { spaceId, gain, expense };
}
