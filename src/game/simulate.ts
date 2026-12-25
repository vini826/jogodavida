// Simulação automática: N partidas com rng semeado até o fim
// (um Magnata, ou todos Milionário/Falido), com trava de turnos.
import { applyTurn, createGame, rollDie, seededRng } from "./engine";
import type { AutoDecide, GameState, PlayerStatus } from "./types";

export interface SimulationOptions {
  players?: number;
  games?: number;
  seed?: number;
  maxTurnsPerGame?: number;
  autoDecide?: AutoDecide;
}
export interface GameSimulationResult {
  game: number;
  winnerId: string | null;
  finished: boolean;
  turns: number;
  statuses: Record<PlayerStatus, number>;
  finalMoney: number[];
}
export interface SimulationSummary {
  games: number;
  players: number;
  seed: number;
  finishedGames: number;
  magnataWins: number;
  totalTurns: number;
  maxTurnsInGame: number;
  results: GameSimulationResult[];
  state?: GameState;
}

export function runGameSimulation(opts: SimulationOptions & { gameIndex?: number } = {}): GameSimulationResult & { state: GameState } {
  const players = opts.players ?? 4;
  const seed = (opts.seed ?? 1) + (opts.gameIndex ?? 0) * 1000003;
  const maxTurns = opts.maxTurnsPerGame ?? 100000;
  const rng = seededRng(seed);
  let state = createGame(Array.from({ length: players }, (_, i) => `Jogador ${i + 1}`), rng);
  let turns = 0;
  let cursor = 0;
  while (turns < maxTurns) {
    if (state.players.every((p) => p.status !== "jogando")) break;
    if (state.players.some((p) => p.status === "magnata")) break;
    let current = state.players[cursor % state.players.length];
    let guard = 0;
    while (current.status !== "jogando" && guard++ < state.players.length * 2) {
      cursor++; current = state.players[cursor % state.players.length];
    }
    cursor++;
    const roll = rollDie(rng);
    const res = applyTurn(state, current.id, roll, rng, opts.autoDecide ? { autoDecide: opts.autoDecide } : {});
    state = res.state;
    turns++;
  }
  const statuses: Record<PlayerStatus, number> = { jogando: 0, milionario: 0, magnata: 0, falido: 0 };
  for (const p of state.players) statuses[p.status]++;
  const winner = state.players.find((p) => p.status === "magnata") ?? null;
  const finished = winner !== null || state.players.every((p) => p.status !== "jogando");
  return {
    game: (opts.gameIndex ?? 0) + 1, winnerId: winner?.id ?? null, finished, turns,
    statuses, finalMoney: state.players.map((p) => p.money), state,
  };
}

export function runSimulation(opts: SimulationOptions = {}): SimulationSummary {
  const players = opts.players ?? 4;
  if (players < 2 || players > 8) throw new Error("A simulação exige 2 a 8 jogadores");
  const games = opts.games ?? 10;
  const seed = opts.seed ?? 1;
  const results: GameSimulationResult[] = [];
  let lastState: GameState | undefined;
  for (let i = 0; i < games; i++) {
    const r = runGameSimulation({ ...opts, players, seed, gameIndex: i });
    const { state, ...summary } = r;
    lastState = state;
    results.push(summary);
  }
  return {
    games, players, seed,
    finishedGames: results.filter((r) => r.finished).length,
    magnataWins: results.filter((r) => r.winnerId).length,
    totalTurns: results.reduce((a, r) => a + r.turns, 0),
    maxTurnsInGame: results.reduce((a, r) => Math.max(a, r.turns), 0),
    results, state: lastState,
  };
}
