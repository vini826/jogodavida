// Acesso tipado ao board.json (fonte da verdade, não alterar).
import boardData from "./board.json";
import type { BoardData, BoardSpace, SpaceId } from "./types";

export const BOARD: BoardSpace[] = boardData as unknown as BoardData;
export const START_ID = "S0";
export const TOLL_SPACE_ID = "U59";
export const IMPEDIDO_SPACE_ID = "X1";
export const IMPEDIDO_DEST_ID = "U24";
export const PAYMENT_SPACES = new Set(BOARD.filter((s) => s.ef.some((e) => e.t === "pagamento")).map((s) => s.id));
export const PARE_SPACES = new Set(BOARD.filter((s) => s.pare).map((s) => s.id));
/** Casas azuis de bolsa (ef vazio no board, texto "jogar na bolsa") */
export const BOLSA_SPACES = new Set(["B1", "U19", "U47"]);

export const BOARD_BY_ID: Map<string, BoardSpace> = new Map(BOARD.map((s) => [s.id, s]));

export function getSpace(id: SpaceId): BoardSpace {
  const sp = BOARD_BY_ID.get(id);
  if (!sp) throw new Error(`Casa inexistente no board: ${id}`);
  return sp;
}
export function hasSpace(id: SpaceId): boolean { return BOARD_BY_ID.has(id); }
export function proxOf(id: SpaceId): string[] { return getSpace(id).prox; }
export function isPare(id: SpaceId): boolean { return !!getSpace(id).pare; }
export function isMulti(id: SpaceId): boolean { return !!getSpace(id).multi; }

/** predecessores (quem aponta para id) */
export const PREDECESSORS: Map<string, string[]> = (() => {
  const m = new Map<string, string[]>();
  for (const s of BOARD) for (const p of s.prox) {
    const arr = m.get(p) ?? []; arr.push(s.id); m.set(p, arr);
  }
  return m;
})();

/** distância mínima (nº de arestas) de S0 a cada casa, seguindo prox */
export const DIST_FROM_START: Map<string, number> = (() => {
  const dist = new Map<string, number>([[START_ID, 0]]);
  const q = [START_ID];
  while (q.length) {
    const cur = q.shift() as string;
    const d = (dist.get(cur) as number) + 1;
    for (const n of proxOf(cur)) if (!dist.has(n)) { dist.set(n, d); q.push(n); }
  }
  return dist;
})();

export function reachableFrom(start: SpaceId): Set<string> {
  const seen = new Set<string>([start]); const q = [start];
  while (q.length) {
    const cur = q.shift() as string;
    for (const n of proxOf(cur)) if (!seen.has(n)) { seen.add(n); q.push(n); }
  }
  return seen;
}

/** predecessor canônico para andar para trás: `ant` se houver, senão único, senão o de menor distância a S0 */
export function backwardPredecessor(id: SpaceId): string | null {
  const sp = getSpace(id);
  if (sp.ant) { getSpace(sp.ant); return sp.ant; }
  const preds = PREDECESSORS.get(id) ?? [];
  if (preds.length === 0) return null;
  if (preds.length === 1) return preds[0];
  let best = preds[0]; let bestD = DIST_FROM_START.get(best) ?? Infinity;
  for (const p of preds) { const d = DIST_FROM_START.get(p) ?? Infinity; if (d < bestD) { best = p; bestD = d; } }
  return best;
}

/** menor caminho (BFS) de from a to seguindo prox; retorna lista de ids (inclui extremos) ou null */
export function shortestPath(from: SpaceId, to: SpaceId): string[] | null {
  if (from === to) return [from];
  const prev = new Map<string, string | null>([[from, null]]);
  const q = [from];
  while (q.length) {
    const cur = q.shift() as string;
    for (const n of proxOf(cur)) {
      if (!prev.has(n)) {
        prev.set(n, cur);
        if (n === to) {
          const path = [to]; let c: string | null = to;
          while ((c = prev.get(c) ?? null) !== null) path.unshift(c);
          return path;
        }
        q.push(n);
      }
    }
  }
  return null;
}
export function shortestPathLength(from: SpaceId, to: SpaceId): number {
  const p = shortestPath(from, to); return p ? p.length - 1 : -1;
}
