/**
 * Motor puro de regras do Jogo da Vida (sem React/rede). Dinheiro inteiro.
 *
 * API pública:
 * - createGame(names, rng): GameState  (saldo inicial $10.000 em S0)
 * - applyTurn(state, playerId, roll, rng, opts?): { state, events }
 *     roll = giro principal 1..10. Decisões interativas (fork de rota, passos
 *     extra de profissão, girar_de_novo, oferta, casa+1, bolsa, sorte,
 *     casamento, alvo de vingança, juízo, número do milionário) são resolvidas
 *     pela política injetável `opts.autoDecide(decision, rng)`; sem ela vale
 *     `defaultAutoDecide`. A UI pode injetar uma política que consulta o
 *     usuário. Toda decisão resolvida vira evento em `events`.
 * - payObligatory(state, id, amount, opts?): { state, events }
 *     Paga obrigação ao banco (ou a `toId`). Se o saldo não basta e
 *     `allowNotes` (default), emite promissórias: +$20.000 de crédito em caixa
 *     por nota de $25.000 de dívida, até cobrir. `allowNotes:false` (vingança
 *     e aposta) paga só o que o saldo cobre, nunca emite nota.
 * - buyOffer(state, id, item, preco): compra direta (ofertas) sem promissória.
 * - createWealthDeck(rng) / drawWealthCard(state, rng) / useWealthCard(state, id, cardId, rng)
 *     Deck 8+8+8 embaralhado via rng. Usar devolve a carta ao FIM do deck.
 *     - dividindo_lucros: cada adversário ativo paga $12.000 a você
 *     - dividendo_despesa: banco paga $36.000 a você
 *     - isencao: cancela a próxima obrigação sua (consumida em payObligatory)
 * - seededRng(seed), rollDie(rng), defaultAutoDecide
 *
 * Regras numéricas adotadas onde o resumo era omisso (documentado):
 * - Pagamento passando ou parando: +salário. Se juros=true: -$1.000 por
 *   promissória em aberto (spec 3.4). Parando exatamente: +1 carta de riqueza.
 * - Bolsa (B1/U19/U47 passando ou parando, se tiver ação): giro 1-3 paga
 *   $60.000; 7-10 recebe $120.000; 4-6 nada.
 * - Sorte: guardar = +$20.000. Apostar = -$20.000 (2 números x $10.000) e giro
 *   imediato; acertar um dos números paga $300.000. Sem saldo p/ aposta (e sem
 *   promissória p/ aposta) cai no seguro. Política pode devolver "apostar:3,7".
 * - Casamento (spec 3.11): presente por adversário conforme o giro —
 *   1-3: $2.000; 4-6: $1.000; 7-10: nada. Lua de mel anda o giro de novo.
 * - Vingança: alvo com saldo >= $200.000 paga $200.000 a você; sem saldo
 *   (promissória proibida) volta 10 casas sem cumprir efeitos.
 * - Juízo (U85): +$48.000/filho. Milionário: paga todas as notas ($25.000
 *   cada) e percorre M1..M4 cumprindo efeitos. Magnata: aposta tudo no número
 *   escolhido ("magnata:N", default 10); acertou = magnata, errou = falido
 *   sem saldo (spec 3.18). 1º em M4: +$240.000 e define o número da
 *   sorte (giro principal igual cobra $24.000 dele aos demais).
 * - Profissões: `andar` só dispara ao PARAR na casa; passar por profissão não
 *   dispara. F12 tem andar=0 no board (fica em F12, 1 passo de T1).
 * - U59: passando cobra pedágio do dono (1º que passou vira dono, fila de
 *   sucessão em tollOwnerQueue); parando volta 15 sem pedágio e sem cumprir
 *   a casa de destino. Enchente volta a S0 mantendo tudo (profissão, seguros,
 *   ações, filhos, notas, cartas) e reescolhe o caminho.
 */
import {
  BOARD_BY_ID, BOLSA_SPACES, IMPEDIDO_DEST_ID, IMPEDIDO_SPACE_ID, PAYMENT_SPACES,
  START_ID, TOLL_SPACE_ID, backwardPredecessor, getSpace, isMulti, proxOf, shortestPathLength,
} from "./board";
import type {
  ApplyTurnOptions, AutoDecide, BoardEffect, ForkOptionPreview, GameEvent, GameState, OfertaItem,
  PayObligatoryOptions, PendingDecision, Player, PlayerId, PromissoryNote, Rng, SeguroTipo,
  TurnResult, WealthCard, WealthTipo,
} from "./types";

export type { ApplyTurnOptions, AutoDecide, ForkOptionPreview, GameEvent, GameState, PendingDecision, Player, PlayerId, Rng, TurnResult, WealthCard };

export function seededRng(seed: number): Rng {
  let a = seed >>> 0 || 1;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function rollDie(rng: Rng): number { return 1 + Math.floor(rng() * 10); }
function clone(s: GameState): GameState { return structuredClone(s); }
function playerOf(s: GameState, id: PlayerId): Player {
  const p = s.players.find((x) => x.id === id);
  if (!p) throw new Error(`Jogador inexistente: ${id}`);
  return p;
}
export function activeOpponents(s: GameState, id: PlayerId): Player[] {
  return s.players.filter((p) => p.id !== id && p.status === "jogando");
}
function occupiedByOther(s: GameState, spaceId: string, selfId: PlayerId): boolean {
  if (isMulti(spaceId)) return false;
  return s.players.some((p) => p.id !== selfId && p.status === "jogando" && p.pos === spaceId);
}
const SEGURO_OF_ITEM: Record<string, SeguroTipo> = { seguro_carro: "carro", seguro_vida: "vida", seguro_casa: "casa" };
const NOTE_CREDIT = 20000; const NOTE_DEBT = 25000; const NOTE_INTEREST = 1000; // spec 3.4: $1.000 por nota nos dias "pague dívida com juros"

// ---------- baralho de riqueza ----------
export function createWealthDeck(rng: Rng): WealthCard[] {
  const tipos: WealthTipo[] = ["dividindo_lucros", "dividendo_despesa", "isencao"];
  const deck: WealthCard[] = [];
  let n = 0;
  for (const t of tipos) for (let i = 0; i < 8; i++) deck.push({ id: `wc-${++n}`, tipo: t });
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck;
}
function drawCardDraft(s: GameState, p: Player, ev: GameEvent[]): WealthCard | null {
  const card = s.wealthDeck.shift() ?? null;
  if (card) { p.cartoes.push(card); ev.push({ type: "wealth_draw", playerId: p.id, note: card.tipo }); }
  return card;
}
export function drawWealthCard(state: GameState, playerId: PlayerId): TurnResult {
  const s = clone(state); const ev: GameEvent[] = [];
  drawCardDraft(s, playerOf(s, playerId), ev);
  return { state: s, events: ev };
}
function useCardDraft(s: GameState, pid: PlayerId, cardId: string, ev: GameEvent[]): void {
  const p = playerOf(s, pid);
  const idx = p.cartoes.findIndex((c) => c.id === cardId);
  if (idx < 0) throw new Error(`Carta não está com o jogador: ${cardId}`);
  const [card] = p.cartoes.splice(idx, 1);
  s.wealthDeck.push(card); // volta ao fim do deck
  ev.push({ type: "wealth_use", playerId: pid, note: card.tipo });
  if (card.tipo === "isencao") { p.isencaoAtiva = true; }
  else if (card.tipo === "dividendo_despesa") { p.money += 36000; ev.push({ type: "wealth_paid", playerId: pid, amount: 36000 }); }
  else { for (const o of activeOpponents(s, pid)) payDraft(s, o.id, 12000, { toId: pid, reason: "dividindo_lucros" }, ev); }
}
export function useWealthCard(state: GameState, playerId: PlayerId, cardId: string): TurnResult {
  const s = clone(state); const ev: GameEvent[] = [];
  useCardDraft(s, playerId, cardId, ev);
  return { state: s, events: ev };
}

// ---------- promissórias / pagamentos obrigatórios ----------
function issueNoteDraft(s: GameState, p: Player, ev: GameEvent[]): void {
  const note: PromissoryNote = { id: `n${++s.noteCounter}`, valor: NOTE_DEBT, credito: NOTE_CREDIT };
  p.notas.push(note); p.money += NOTE_CREDIT;
  ev.push({ type: "note_issued", playerId: p.id, amount: NOTE_CREDIT, note: `${note.id}:${NOTE_DEBT}` });
}
function payDraft(s: GameState, pid: PlayerId, amount: number, opts: PayObligatoryOptions, ev: GameEvent[]): number {
  amount = Math.trunc(amount);
  if (amount <= 0) return 0;
  const p = playerOf(s, pid);
  if (p.isencaoAtiva && opts.waiveByIsencao !== false) {
    p.isencaoAtiva = false;
    ev.push({ type: "isencao_used", playerId: pid, amount, note: opts.reason ?? "" });
    return 0;
  }
  const allowNotes = opts.allowNotes !== false;
  let guard = 0;
  while (p.money < amount && allowNotes && guard++ < 10000) issueNoteDraft(s, p, ev);
  const paid = Math.min(Math.max(p.money, 0), amount);
  p.money -= paid;
  if (opts.toId) playerOf(s, opts.toId).money += paid;
  ev.push({ type: "pay", playerId: pid, toId: opts.toId ?? undefined, amount: paid, note: opts.reason ?? "" });
  if (paid < amount) ev.push({ type: "pay_shortfall", playerId: pid, amount: amount - paid, note: opts.reason ?? "" });
  return paid;
}
export function payObligatory(state: GameState, playerId: PlayerId, amount: number, opts: PayObligatoryOptions = {}): TurnResult {
  const s = clone(state); const ev: GameEvent[] = [];
  payDraft(s, playerId, amount, opts, ev);
  return { state: s, events: ev };
}
export function buyOffer(state: GameState, playerId: PlayerId, item: OfertaItem, preco: number): { state: GameState; events: GameEvent[]; bought: boolean } {
  const s = clone(state); const ev: GameEvent[] = [];
  const bought = buyOfferDraft(s, playerOf(s, playerId), item, preco, undefined, ev);
  return { state: s, events: ev, bought };
}
function buyOfferDraft(s: GameState, p: Player, item: OfertaItem, preco: number, spaceId: string | undefined, ev: GameEvent[]): boolean {
  if (item === "acao") { if (p.acoes >= 1) { ev.push({ type: "offer_declined_max", playerId: p.id, spaceId, note: item }); return false; } }
  else { const seg = SEGURO_OF_ITEM[item]; if (p.seguros[seg]) { ev.push({ type: "offer_declined_max", playerId: p.id, spaceId, note: item }); return false; } }
  if (p.money < preco) { ev.push({ type: "offer_declined_funds", playerId: p.id, spaceId, note: item }); return false; }
  p.money -= preco;
  if (item === "acao") p.acoes = 1; else p.seguros[SEGURO_OF_ITEM[item]] = true;
  ev.push({ type: "offer_bought", playerId: p.id, spaceId, amount: preco, note: item });
  return true;
}

// ---------- criação / política padrão ----------
export function createGame(names: string[], rng: Rng): GameState {
  if (names.length < 2 || names.length > 8) throw new Error("O jogo exige 2 a 8 jogadores");
  return {
    players: names.map((nome, i) => ({
      id: `p${i + 1}`, nome, pos: START_ID, money: 10000, profissao: null,
      seguros: { carro: false, vida: false, casa: false }, acoes: 0, filhos: 0,
      notas: [], cartoes: [], skipNext: false, isencaoAtiva: false, status: "jogando",
    })),
    tollOwnerQueue: [], firstMillionaireId: null, luckyNumber: null,
    wealthDeck: createWealthDeck(rng), noteCounter: 0, turnCount: 0,
  };
}
function defaultForkChoice(at: string, options: string[]): string {
  void at;
  // menor caminho restante até a casa de reconvergência mais próxima adiante:
  // usa distância até o fim comum conhecido (U31 p/ o fork U23; T1 p/ S1)
  let best = options[0]; let bestD = Infinity;
  for (const o of options) {
    const cand = [shortestPathLength(o, "U31"), shortestPathLength(o, "T1")].filter((x) => x >= 0);
    const dist = cand.length ? Math.min(...cand) : Infinity;
    if (dist < bestD) { bestD = dist; best = o; }
  }
  return best;
}
export const defaultAutoDecide: AutoDecide = (d, rng) => {
  switch (d.kind) {
    case "fork": return defaultForkChoice(d.at, d.options);
    case "prof_extra": case "girar_de_novo": case "casamento": case "casa_andar1": return true;
    case "oferta": return true;
    case "bolsa": return true;
    case "sorte": return rng() < 0.5 ? "apostar" : "guardar";
    case "vinganca_alvo": return d.candidates[0] ?? "none";
    case "juizo": return "milionario";
    case "milionario_numero": return rollDie(rng);
  }
};

// ---------- contexto interno do turno ----------
interface Ctx {
  rng: Rng; decide: AutoDecide; events: GameEvent[];
  lastRoll: number; depth: number; stepsTraveled: number;
}
function decide(ctx: Ctx, d: PendingDecision): unknown {
  const c = ctx.decide(d, ctx.rng);
  ctx.events.push({ type: "decision", playerId: d.playerId, note: d.kind, amount: typeof c === "number" ? c : undefined, decision: String(c) });
  return c;
}
function truthy(v: unknown): boolean { return v === true || v === "sim" || v === "yes" || v === "true"; }

// ---------- pagamento / bolsa / pedágio ----------
function applyPagamento(s: GameState, p: Player, spaceId: string, ctx: Ctx): void {
  const sp = getSpace(spaceId);
  const ef = sp.ef.find((e) => e.t === "pagamento");
  const juros = ef && ef.t === "pagamento" ? ef.juros : false;
  const salario = p.profissao?.salario ?? 0;
  if (salario > 0) p.money += salario;
  let jurosPago = 0;
  if (juros && p.notas.length > 0) {
    jurosPago = payDraft(s, p.id, NOTE_INTEREST * p.notas.length, { reason: "juros" }, ctx.events);
    // payDraft pode emitir notas p/ juros; as novas não entram no cálculo acima
  }
  ctx.events.push({ type: "pagamento", playerId: p.id, spaceId, amount: salario, note: juros ? `juros:${jurosPago}` : "" });
}
function applyBolsa(s: GameState, p: Player, spaceId: string, ctx: Ctx): void {
  if (p.acoes <= 0) { ctx.events.push({ type: "bolsa_skip_no_stock", playerId: p.id, spaceId }); return; }
  if (!truthy(decide(ctx, { kind: "bolsa", playerId: p.id, space: spaceId }))) return;
  const roll = rollDie(ctx.rng);
  ctx.events.push({ type: "bolsa_roll", playerId: p.id, spaceId, roll });
  if (roll <= 3) payDraft(s, p.id, 60000, { reason: "bolsa" }, ctx.events);
  else if (roll >= 7) { p.money += 120000; ctx.events.push({ type: "bolsa_gain", playerId: p.id, spaceId, amount: 120000 }); }
}
function pruneTollQueue(s: GameState): void {
  while (s.tollOwnerQueue.length) {
    const head = s.players.find((x) => x.id === s.tollOwnerQueue[0]);
    if (head && head.status === "jogando") break;
    s.tollOwnerQueue.shift();
  }
}
function applyTollPass(s: GameState, p: Player, ctx: Ctx): void {
  pruneTollQueue(s);
  const ownerId = s.tollOwnerQueue[0] ?? null;
  if (ownerId === p.id) { ctx.events.push({ type: "pedagio_owner_pass", playerId: p.id, spaceId: TOLL_SPACE_ID }); return; }
  if (!s.tollOwnerQueue.includes(p.id)) s.tollOwnerQueue.push(p.id); // entra na fila de sucessão
  if (ownerId) {
    const paid = payDraft(s, p.id, 24000, { toId: ownerId, reason: "pedagio" }, ctx.events);
    ctx.events.push({ type: "pedagio", playerId: p.id, toId: ownerId, spaceId: TOLL_SPACE_ID, amount: paid });
  } else {
    ctx.events.push({ type: "pedagio_becomes_owner", playerId: p.id, spaceId: TOLL_SPACE_ID });
  }
}
function backwardMove(s: GameState, p: Player, steps: number, ctx: Ctx, reason: string): string {
  const path: string[] = [];
  let left = steps;
  while (left > 0 && p.pos !== START_ID) {
    const prev = backwardPredecessor(p.pos);
    if (!prev) break;
    p.pos = prev; path.push(prev); left--;
  }
  // ocupada não-multi: continua para trás até casa livre (ou S0)
  let guard = 0;
  while (occupiedByOther(s, p.pos, p.id) && p.pos !== START_ID && guard++ < 1000) {
    const prev = backwardPredecessor(p.pos); if (!prev) break;
    p.pos = prev; path.push(prev);
  }
  ctx.events.push({ type: "backward_move", playerId: p.id, spaceId: p.pos, amount: steps, note: reason, path });
  return p.pos;
}

// ---------- resolução de pouso ----------
function gain(s: GameState, p: Player, v: number, ctx: Ctx, spaceId: string, why = "din"): void {
  if (v > 0) { p.money += v; ctx.events.push({ type: why, playerId: p.id, spaceId, amount: v }); }
  else if (v < 0) payDraft(s, p.id, -v, { reason: why }, ctx.events);
}
function parseSorteChoice(c: unknown, ctx: Ctx): { apostar: boolean; numbers: number[] } {
  const str = String(c ?? "");
  if (!str.startsWith("apostar")) return { apostar: false, numbers: [] };
  const m = str.match(/apostar:([\d,\s]+)/);
  if (m) {
    const nums = m[1].split(",").map((x) => parseInt(x.trim(), 10));
    const valid = nums.length >= 1 && nums.length <= 2 && new Set(nums).size === nums.length && nums.every((n) => n >= 1 && n <= 10);
    if (!valid) { ctx.events.push({ type: "sorte_invalid_bet", note: str }); return { apostar: false, numbers: [] }; }
    return { apostar: true, numbers: nums };
  }
  const a = rollDie(ctx.rng); let b = rollDie(ctx.rng); let g = 0;
  while (b === a && g++ < 100) b = rollDie(ctx.rng);
  return { apostar: true, numbers: [a, b] };
}
function applySorte(s: GameState, p: Player, spaceId: string, ctx: Ctx): void {
  const choice = decide(ctx, { kind: "sorte", playerId: p.id, space: spaceId });
  const { apostar, numbers } = parseSorteChoice(choice, ctx);
  if (!apostar || p.money < 20000) {
    if (apostar) ctx.events.push({ type: "sorte_no_funds_no_notes", playerId: p.id, spaceId });
    p.money += 20000; ctx.events.push({ type: "sorte_safe", playerId: p.id, spaceId, amount: 20000 });
    return;
  }
  p.money -= 20000; // 2 números x $10.000, sem promissória para aposta
  const roll = rollDie(ctx.rng);
  ctx.events.push({ type: "sorte_bet", playerId: p.id, spaceId, roll, numbers });
  if (numbers.includes(roll)) { p.money += 300000; ctx.events.push({ type: "sorte_win", playerId: p.id, spaceId, amount: 300000 }); }
}
function applyVinganca(s: GameState, p: Player, spaceId: string, ctx: Ctx): void {
  const cands = activeOpponents(s, p.id).map((o) => o.id);
  if (!cands.length) { ctx.events.push({ type: "vinganca_none", playerId: p.id, spaceId }); return; }
  const choice = decide(ctx, { kind: "vinganca_alvo", playerId: p.id, space: spaceId, candidates: cands });
  const targetId = String(choice ?? "none");
  const target = s.players.find((o) => o.id === targetId);
  if (!target || target.id === p.id) { ctx.events.push({ type: "vinganca_declined", playerId: p.id, spaceId }); return; }
  if (target.money >= 200000) {
    target.money -= 200000; p.money += 200000; // sem promissória: saldo direto
    ctx.events.push({ type: "vinganca_paid", playerId: p.id, toId: target.id, spaceId, amount: 200000 });
  } else {
    ctx.events.push({ type: "vinganca_back", playerId: p.id, toId: target.id, spaceId, note: "alvo sem $200.000" });
    backwardMove(s, target, 10, ctx, "vinganca");
  }
}
function applyMilionario(s: GameState, p: Player, spaceId: string, ctx: Ctx): void {
  if (s.firstMillionaireId === null) {
    s.firstMillionaireId = p.id; p.money += 240000;
    const c = decide(ctx, { kind: "milionario_numero", playerId: p.id, space: spaceId });
    const n = typeof c === "number" ? c : parseInt(String(c), 10);
    s.luckyNumber = Number.isFinite(n) && n >= 1 && n <= 10 ? Math.trunc(n) : rollDie(ctx.rng);
    ctx.events.push({ type: "milionario_first", playerId: p.id, spaceId, amount: 240000, roll: s.luckyNumber });
  } else {
    ctx.events.push({ type: "milionario_later", playerId: p.id, spaceId });
  }
  p.status = "milionario";
}
function retirementWalk(s: GameState, p: Player, ctx: Ctx): void {
  // U85 -> M1 -> M2 -> M3 -> M4 cumprindo os efeitos de cada casa
  for (const mid of ["M1", "M2", "M3"]) {
    p.pos = mid;
    for (const ef of getSpace(mid).ef) applySimpleEffect(s, p, ef, mid, ctx);
  }
  p.pos = "M4"; applyMilionario(s, p, "M4", ctx);
}
function applyJuizo(s: GameState, p: Player, spaceId: string, ctx: Ctx): void {
  const gift = 48000 * p.filhos;
  if (gift > 0) { p.money += gift; ctx.events.push({ type: "juizo_children", playerId: p.id, spaceId, amount: gift }); }
  const choice = String(decide(ctx, { kind: "juizo", playerId: p.id, space: spaceId }) ?? "milionario");
  if (choice.startsWith("magnata")) {
    // spec 3.18: aposta tudo num número ("magnata:7"); sem número vale 10 (política automática)
    const chosen = Number.parseInt(choice.split(":")[1] ?? "", 10);
    const target = Number.isInteger(chosen) && chosen >= 1 && chosen <= 10 ? chosen : 10;
    const roll = rollDie(ctx.rng);
    ctx.events.push({ type: "juizo_magnata_roll", playerId: p.id, spaceId, roll, note: `numero:${target}` });
    if (roll === target) { p.status = "magnata"; ctx.events.push({ type: "magnata_win", playerId: p.id, spaceId }); }
    else { p.status = "falido"; p.money = 0; ctx.events.push({ type: "magnata_lose_bankrupt", playerId: p.id, spaceId }); }
    return;
  }
  const total = NOTE_DEBT * p.notas.length;
  if (total > 0) {
    p.notas = [];
    payDraft(s, p.id, total, { reason: "juizo_notas", waiveByIsencao: false }, ctx.events);
  }
  ctx.events.push({ type: "juizo_milionario", playerId: p.id, spaceId });
  retirementWalk(s, p, ctx);
}
/** efeitos sem movimento (usados tb. na trilha M1..M3) */
function applySimpleEffect(s: GameState, p: Player, ef: BoardEffect, spaceId: string, ctx: Ctx): void {
  switch (ef.t) {
    case "din": gain(s, p, ef.v, ctx, spaceId); break;
    case "acoes": if (p.acoes > 0) gain(s, p, ef.v, ctx, spaceId, "acoes"); break;
    case "sem_seguro": if (!p.seguros[ef.s]) gain(s, p, ef.v, ctx, spaceId, "sem_seguro"); break;
    case "com_seguro": if (p.seguros[ef.s]) gain(s, p, ef.v, ctx, spaceId, "com_seguro"); break;
    case "perde_seguro": p.seguros[ef.s] = false; ctx.events.push({ type: "perde_seguro", playerId: p.id, spaceId, note: ef.s }); break;
    case "meio_salario": { const v = Math.floor((p.profissao?.salario ?? 0) / 2); if (v > 0) payDraft(s, p.id, v, { reason: "meio_salario" }, ctx.events); break; }
    case "girar_x": { const roll = rollDie(ctx.rng); ctx.lastRoll = roll; p.money += ef.v * roll; ctx.events.push({ type: "girar_x", playerId: p.id, spaceId, roll, amount: ef.v * roll }); break; }
    case "se_girou": if (ctx.lastRoll === ef.n) { p.money += ef.v; ctx.events.push({ type: "se_girou", playerId: p.id, spaceId, amount: ef.v }); } break;
    default: break;
  }
}
/**
 * Resolve os efeitos da casa onde parou. `pagamentoAlreadyPaid` evita pagar
 * salário 2x quando o pagamento já foi aplicado ao pisar (passando/parando).
 * Retorna true se o turno deve terminar aqui (movimento consumido).
 */
function resolveLanding(s: GameState, p: Player, ctx: Ctx, pagamentoAlreadyPaid: boolean): void {
  if (ctx.depth++ > 100 || ctx.stepsTraveled > 10000) throw new Error("Trava de passos excedida no turno");
  const spaceId = p.pos; const sp = getSpace(spaceId);
  ctx.events.push({ type: "land", playerId: p.id, spaceId });
  if (PAYMENT_SPACES.has(spaceId)) {
    if (!pagamentoAlreadyPaid) applyPagamento(s, p, spaceId, ctx);
    drawCardDraft(s, p, ctx.events); // parando exatamente no pagamento: +1 carta
  }
  for (const ef of sp.ef) {
    switch (ef.t) {
      case "pagamento": break; // tratada acima
      case "din": case "acoes": case "sem_seguro": case "com_seguro": case "perde_seguro": case "meio_salario": case "girar_x": case "se_girou":
        applySimpleEffect(s, p, ef, spaceId, ctx); break;
      case "prof": {
        p.profissao = { nome: ef.nome, salario: ef.salario };
        ctx.events.push({ type: "prof", playerId: p.id, spaceId, note: ef.nome, amount: ef.salario });
        if (ef.andar > 0 && truthy(decide(ctx, { kind: "prof_extra", playerId: p.id, space: spaceId, steps: ef.andar }))) {
          moveForward(s, p, ef.andar, ctx, ctx.lastRoll);
        }
        break;
      }
      case "oferta": {
        if (truthy(decide(ctx, { kind: "oferta", playerId: p.id, space: spaceId, item: ef.item, preco: ef.preco }))) {
          buyOfferDraft(s, p, ef.item, ef.preco, spaceId, ctx.events);
        } else ctx.events.push({ type: "offer_declined", playerId: p.id, spaceId, note: ef.item });
        break;
      }
      case "pular": p.skipNext = true; ctx.events.push({ type: "pular", playerId: p.id, spaceId }); break;
      case "girar_de_novo": {
        if (truthy(decide(ctx, { kind: "girar_de_novo", playerId: p.id, space: spaceId }))) {
          const roll = rollDie(ctx.rng); ctx.lastRoll = roll;
          ctx.events.push({ type: "girar_de_novo_roll", playerId: p.id, spaceId, roll });
          moveForward(s, p, roll, ctx, roll);
        }
        break;
      }
      case "filhos": {
        p.filhos += ef.n;
        for (const o of activeOpponents(s, p.id)) payDraft(s, o.id, 1000 * ef.n, { toId: p.id, reason: "filhos_presente" }, ctx.events);
        ctx.events.push({ type: "filhos", playerId: p.id, spaceId, amount: ef.n });
        break;
      }
      case "aniversario": {
        for (const o of activeOpponents(s, p.id)) payDraft(s, o.id, 1000, { toId: p.id, reason: "aniversario" }, ctx.events);
        ctx.events.push({ type: "aniversario", playerId: p.id, spaceId, amount: 1000 });
        break;
      }
      case "sorte": applySorte(s, p, spaceId, ctx); break;
      case "vinganca": applyVinganca(s, p, spaceId, ctx); break;
      case "casamento": {
        if (truthy(decide(ctx, { kind: "casamento", playerId: p.id, space: spaceId }))) {
          const roll = rollDie(ctx.rng);
          ctx.events.push({ type: "casamento_spin", playerId: p.id, spaceId, roll });
          const gift = roll <= 3 ? 2000 : roll <= 6 ? 1000 : 0; // spec 3.11: faixas do presente
          for (const o of activeOpponents(s, p.id)) payDraft(s, o.id, gift, { toId: p.id, reason: "casamento_presente" }, ctx.events);
          moveForward(s, p, roll, ctx, roll); // lua de mel: anda de novo
        }
        break;
      }
      case "casa": {
        payDraft(s, p.id, ef.preco, { reason: "casa" }, ctx.events);
        if (truthy(decide(ctx, { kind: "casa_andar1", playerId: p.id, space: spaceId }))) moveForward(s, p, 1, ctx, ctx.lastRoll);
        break;
      }
      case "enchente": {
        ctx.events.push({ type: "enchente", playerId: p.id, spaceId, note: "volta S0 mantendo tudo" });
        p.pos = START_ID; // sem cumprir S0/oferta de novo; mantém profissão/seguros/ações/filhos/notas/cartas
        break;
      }
      case "voltar": ctx.events.push({ type: "pedagio_skip_on_land", playerId: p.id, spaceId }); backwardMove(s, p, ef.n, ctx, "voltar15"); break; // U59 parando: sem pedágio, sem destino cumprir
      case "pedagio": ctx.events.push({ type: "pedagio_skip_on_land", playerId: p.id, spaceId }); break;
      case "impedido": break; // tratado no movimento (nunca para aqui)
      case "juizo": applyJuizo(s, p, spaceId, ctx); break;
      case "milionario": applyMilionario(s, p, spaceId, ctx); break;
    }
    if (p.pos !== spaceId) break; // movimento aninhado mudou a posição: encerra efeitos desta casa
  }
}

// ---------- movimento para frente ----------
/**
 * Prévia do destino de cada opção de bifurcação, dados os passos que restam
 * NESTE movimento (inclui o passo para a própria opção). Bifurcações seguintes
 * são resolvidas pela política padrão; pouso em profissão soma o andar extra;
 * PARE interrompe; casa ocupada empurra até a livre; terminar exatamente no
 * IMPEDIDO marca `blocked` e cai em U24 (spec 3.16).
 */
export function previewForkOptions(s: GameState, p: Player, options: string[], stepsRemaining: number): ForkOptionPreview[] {
  const nextAfter = (pos: string): string => {
    const px = proxOf(pos);
    if (px.length === 0) return pos;
    if (px.length === 1) return px[0];
    return defaultForkChoice(pos, px);
  };
  return options.map((option) => {
    let pos = option;
    let left = Math.max(0, stepsRemaining - 1);
    let stoppedEarly = false;
    let blocked = false;
    let viaProfissao: string | undefined;
    let occupiedPush = false;
    let profRounds = 0;
    for (let guard = 0; guard < 300; guard++) {
      if (left > 0) {
        if (getSpace(pos).pare) { stoppedEarly = true; break; }
        const nx = nextAfter(pos);
        if (nx === pos) break;
        pos = nx; left--;
        continue;
      }
      if (pos === IMPEDIDO_SPACE_ID) { blocked = true; pos = IMPEDIDO_DEST_ID; }
      let pushGuard = 0;
      while (occupiedByOther(s, pos, p.id) && pushGuard++ < 300) {
        occupiedPush = true;
        const nx = nextAfter(pos);
        if (nx === pos) break;
        pos = nx;
        if (getSpace(pos).pare) { stoppedEarly = true; break; }
        if (pos === IMPEDIDO_SPACE_ID) { blocked = true; pos = IMPEDIDO_DEST_ID; }
      }
      if (stoppedEarly) break;
      const prof = getSpace(pos).ef.find((e) => e.t === "prof");
      if (prof && prof.t === "prof" && prof.andar > 0 && profRounds++ < 4) {
        viaProfissao = prof.nome;
        left = prof.andar;
        continue;
      }
      break;
    }
    return {
      option,
      landingId: pos,
      landingTexto: getSpace(pos).texto,
      stepsPlanned: stepsRemaining,
      stoppedEarly,
      blocked: blocked || undefined,
      blockedNote: blocked ? `Terminaria no IMPEDIDO — o carro vai para ${IMPEDIDO_DEST_ID} (Expedição ao Polo Norte).` : undefined,
      viaProfissao,
      occupiedPush: occupiedPush || undefined,
    };
  });
}
function chooseNext(s: GameState, p: Player, ctx: Ctx, stepsRemaining = 1): string {
  const options = proxOf(p.pos);
  if (options.length === 0) return p.pos;
  if (options.length === 1) return options[0];
  const c = decide(ctx, { kind: "fork", playerId: p.id, at: p.pos, options: [...options], stepsRemaining, preview: previewForkOptions(s, p, options, stepsRemaining) });
  const chosen = String(c ?? options[0]);
  const picked = options.includes(chosen) ? chosen : options[0];
  // spec 3.3: Negócios já sai como Assistente ($12.000) mesmo sem parar em N2
  if (p.pos === "S1" && picked === "N1" && !p.profissao) {
    p.profissao = { nome: "Assistente administrativo", salario: 12000 };
    ctx.events.push({ type: "prof", playerId: p.id, spaceId: "S1", note: "Assistente administrativo", amount: 12000 });
  }
  return picked;
}
/** 1 passo à frente aplicando efeitos de passagem (pagamento/bolsa/pedágio). Retorna "pare" se parou num PARE. */
function stepForward(s: GameState, p: Player, ctx: Ctx, isFinalPlanned: boolean, paidPagamento: Set<string>, stepsRemaining = 1): "moved" | "pare" {
  const next = chooseNext(s, p, ctx, stepsRemaining);
  if (next === p.pos) return "moved";
  p.pos = next; ctx.stepsTraveled++;
  if (ctx.stepsTraveled > 10000) throw new Error("Trava de passos excedida no turno");
  ctx.events.push({ type: "step", playerId: p.id, spaceId: next });
  // spec 3.3: sair da faculdade sem profissão = Diploma universitário ($16.000)
  if (next === "F12" && !p.profissao) {
    p.profissao = { nome: "Diploma universitário", salario: 16000 };
    ctx.events.push({ type: "prof", playerId: p.id, spaceId: "F12", note: "Diploma universitário", amount: 16000 });
  }
  if (PAYMENT_SPACES.has(next) && !paidPagamento.has(next)) { paidPagamento.add(next); applyPagamento(s, p, next, ctx); }
  if (BOLSA_SPACES.has(next)) applyBolsa(s, p, next, ctx);
  if (next === TOLL_SPACE_ID && !isFinalPlanned) applyTollPass(s, p, ctx);
  if (getSpace(next).pare) { ctx.events.push({ type: "pare_stop", playerId: p.id, spaceId: next }); return "pare"; }
  return "moved";
}
function impedidoTeleportResolve(s: GameState, p: Player, ctx: Ctx): void {
  ctx.events.push({ type: "impedido", playerId: p.id, spaceId: IMPEDIDO_SPACE_ID, note: `vai ${IMPEDIDO_DEST_ID}` });
  p.pos = IMPEDIDO_DEST_ID;
  // ocupada (não-multi): empurra para frente até livre, cumprindo a casa final
  const paid = new Set<string>();
  let guard = 0;
  while (occupiedByOther(s, p.pos, p.id) && guard++ < 1000) {
    if (stepForward(s, p, ctx, true, paid) === "pare") { resolveLanding(s, p, ctx, paid.has(p.pos)); return; }
  }
  resolveLanding(s, p, ctx, paid.has(p.pos));
}
function moveForward(s: GameState, p: Player, steps: number, ctx: Ctx, rollForThisMove: number): void {
  ctx.lastRoll = rollForThisMove;
  const paidPagamento = new Set<string>();
  let stoppedAtPare = false;
  for (let i = 1; i <= steps; i++) {
    const isFinal = i === steps;
    if (stepForward(s, p, ctx, isFinal, paidPagamento, steps - i + 1) === "pare") { stoppedAtPare = true; break; }
    if (p.pos === IMPEDIDO_SPACE_ID && isFinal) { impedidoTeleportResolve(s, p, ctx); return; }
    if (proxOf(p.pos).length === 0) break; // M4
  }
  if (stoppedAtPare) { resolveLanding(s, p, ctx, paidPagamento.has(p.pos)); return; }
  // ocupação: empurra para a próxima livre à frente (nunca para em X1)
  let guard = 0;
  while (occupiedByOther(s, p.pos, p.id) && guard++ < 1000) {
    ctx.events.push({ type: "occupied_push", playerId: p.id, spaceId: p.pos });
    const wasX1 = p.pos === IMPEDIDO_SPACE_ID;
    if (stepForward(s, p, ctx, true, paidPagamento) === "pare") { resolveLanding(s, p, ctx, paidPagamento.has(p.pos)); return; }
    if (p.pos === IMPEDIDO_SPACE_ID) { impedidoTeleportResolve(s, p, ctx); return; }
    if (wasX1) break;
  }
  if (p.pos === IMPEDIDO_SPACE_ID) { impedidoTeleportResolve(s, p, ctx); return; }
  resolveLanding(s, p, ctx, paidPagamento.has(p.pos));
}

// ---------- turno ----------
export function applyTurn(state: GameState, playerId: PlayerId, roll: number, rng: Rng, opts: ApplyTurnOptions = {}): TurnResult {
  if (!Number.isInteger(roll) || roll < 1 || roll > 10) throw new RangeError(`Giro inválido: ${roll} (esperado inteiro 1..10)`);
  const s = clone(state); const ev: GameEvent[] = [];
  const p = playerOf(s, playerId);
  if (p.status !== "jogando") { ev.push({ type: "turn_inactive", playerId, note: p.status }); return { state: s, events: ev }; }
  if (p.skipNext) {
    p.skipNext = false; s.turnCount++;
    ev.push({ type: "turn_skipped", playerId, spaceId: p.pos });
    return { state: s, events: ev };
  }
  const ctx: Ctx = { rng, decide: opts.autoDecide ?? defaultAutoDecide, events: ev, lastRoll: roll, depth: 0, stepsTraveled: 0 };
  // número da sorte do 1º milionário cobra $24.000 de quem tirar esse número no giro principal
  if (s.luckyNumber !== null && roll === s.luckyNumber && s.firstMillionaireId && s.firstMillionaireId !== playerId) {
    payDraft(s, playerId, 24000, { toId: s.firstMillionaireId, reason: "numero_da_sorte" }, ev);
    ev.push({ type: "lucky_number_charge", playerId, toId: s.firstMillionaireId, amount: 24000, roll });
  }
  moveForward(s, p, roll, ctx, roll);
  s.turnCount++;
  return { state: s, events: ev };
}
export { BOARD_BY_ID };





