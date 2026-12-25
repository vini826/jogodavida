import type { GameState } from './game/engine';

export interface UiPlayer { name: string; color: string; pin: 'azul' | 'rosa'; }
export interface LedgerEntry { id: string; delta: number; label: string; turn: number; }
export interface FeedItem { id: string; text: string; color: string; ts: number; }
export interface Bet { n: number; amount: number; }

/** Narração pública da última rodada: roleta, caminho e efeitos — sem saldos nem cartas. */
export interface TurnNarration {
  id: string;
  playerId: string;
  name: string;
  color: string;
  roll: number | null;
  fromPos: string;
  toPos: string | null;
  toTexto: string | null;
  path: string[];
  lines: string[];
  ts: number;
}

export interface Room {
  code: string;
  createdAt: number;
  hostIdx: number;
  opts: { roulette: 'app' | 'plastico'; bets: boolean };
  playersUI: UiPlayer[];
  started: boolean;
  game: GameState | null;
  turnIdx: number;
  ledger: Record<string, LedgerEntry[]>;
  feed: FeedItem[];
  bets: Record<string, Bet[]>;
  flags: Record<string, { vidaOpen: boolean; acaoOpen: boolean; hasHouse: boolean; married: boolean }>;
  history: string[];
  finished: boolean;
  winnerText: string | null;
  /** Supabase (quando configurado): id da sala e dos assentos por ordem. */
  salaId?: string;
  jogadorIds?: string[];
  /** última rodada narrada para todos os aparelhos e para a TV */
  lastTurn?: TurnNarration | null;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export function makeCode(): string {
  let s = '';
  for (let i = 0; i < 5; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}

export function roomKey(code: string) { return `jdv_room_${code}`; }

export function loadRoom(code: string): Room | null {
  try {
    const raw = localStorage.getItem(roomKey(code));
    return raw ? (JSON.parse(raw) as Room) : null;
  } catch { return null; }
}

export function saveRoom(room: Room) {
  try { localStorage.setItem(roomKey(room.code), JSON.stringify(room)); } catch { /* quota */ }
  try {
    const ch = new BroadcastChannel(`jdv-${room.code}`);
    ch.postMessage({ type: 'room', code: room.code });
    ch.close();
  } catch { /* BroadcastChannel indisponível */ }
}

export function listRooms(): Room[] {
  const out: Room[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith('jdv_room_')) {
      const r = loadRoom(k.slice('jdv_room_'.length));
      if (r) out.push(r);
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function subscribeRoom(code: string, cb: () => void): () => void {
  let ch: BroadcastChannel | null = null;
  try {
    ch = new BroadcastChannel(`jdv-${code}`);
    ch.onmessage = () => cb();
  } catch { /* fallback storage */ }
  const onStorage = (e: StorageEvent) => { if (e.key === roomKey(code)) cb(); };
  window.addEventListener('storage', onStorage);
  return () => { ch?.close(); window.removeEventListener('storage', onStorage); };
}

export interface Identity {
  code: string; playerIdx: number; isHost: boolean; deviceId: string;
  salaId?: string; jogadorId?: string;
}

export function loadIdentity(): Identity | null {
  try {
    const raw = localStorage.getItem('jdv_identity');
    return raw ? (JSON.parse(raw) as Identity) : null;
  } catch { return null; }
}
export function saveIdentity(id: Identity) {
  try { localStorage.setItem('jdv_identity', JSON.stringify(id)); } catch { /* sem storage */ }
}

export function pushSnapshot(room: Room) {
  const snap = JSON.stringify({
    game: room.game, turnIdx: room.turnIdx, ledger: room.ledger, feed: room.feed,
    bets: room.bets, flags: room.flags, finished: room.finished, winnerText: room.winnerText,
    lastTurn: room.lastTurn ?? null,
  });
  room.history = [...room.history.slice(-49), snap];
}

export function popSnapshot(room: Room): boolean {
  const snap = room.history[room.history.length - 1];
  if (!snap) return false;
  const s = JSON.parse(snap);
  room.game = s.game; room.turnIdx = s.turnIdx; room.ledger = s.ledger; room.feed = s.feed;
  room.bets = s.bets; room.flags = s.flags; room.finished = s.finished; room.winnerText = s.winnerText;
  room.lastTurn = s.lastTurn ?? null;
  room.history = room.history.slice(0, -1);
  return true;
}

let uidCounter = 0;
export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${(++uidCounter).toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function appendLedger(room: Room, playerId: string, delta: number, label: string) {
  if (!room.game) return;
  const list = room.ledger[playerId] ?? [];
  list.push({ id: uid('l'), delta, label, turn: room.game.turnCount });
  room.ledger[playerId] = list;
}

export function appendFeed(room: Room, text: string, color: string) {
  room.feed = [{ id: uid('f'), text, color, ts: Date.now() }, ...room.feed].slice(0, 200);
}
