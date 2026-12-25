import { describe, expect, it } from 'vitest';
import { applyTurn, createGame, defaultAutoDecide, seededRng } from './game/engine';
import { commitTurnToRoom } from './commit';
import { splitRoomForSync } from './sync';
import { popSnapshot, type Room } from './store';

function sampleRoom(): Room {
  return {
    code: 'TESTE', createdAt: 1, hostIdx: 0,
    opts: { roulette: 'app', bets: true },
    playersUI: [
      { name: 'Ana', color: 'vermelho', pin: 'azul' },
      { name: 'Bia', color: 'azul', pin: 'rosa' },
    ],
    started: true, game: createGame(['Ana', 'Bia'], seededRng(7)), turnIdx: 0,
    ledger: {}, feed: [], bets: {}, flags: {}, history: [], finished: false, winnerText: null,
  };
}

describe('narração pública da rodada (lastTurn)', () => {
  it('registra giro, caminho e casa de pouso sem vazar saldo', () => {
    const room = sampleRoom();
    const orig = structuredClone(room.game!);
    const res = applyTurn(room.game!, 'p1', 8, () => 0.45, {
      autoDecide: (d, rng) => {
        if (d.kind === 'fork') return 'F1';
        if (d.kind === 'oferta') return false;
        return defaultAutoDecide(d, rng);
      },
    });
    commitTurnToRoom(room, {
      finalGame: res.state, events: res.events, origGame: orig,
      lockedBets: [{ playerId: 'p2', n: 8, amount: 6000 }],
      roll: 8, turnPlayerId: 'p1', turnIdx: 0,
    });

    const nar = room.lastTurn!;
    expect(nar).toBeTruthy();
    expect(nar.name).toBe('Ana');
    expect(nar.roll).toBe(8);
    expect(nar.fromPos).toBe('S0');
    expect(nar.toPos).toBe(res.state.players[0].pos);
    expect(nar.path.length).toBeGreaterThanOrEqual(8);
    expect(nar.lines.some((l) => l.includes('Bia apostou'))).toBe(true);
    expect(nar.lines.some((l) => l.includes('ACERTOU a aposta'))).toBe(true);

    const { publico, privados } = splitRoomForSync(room);
    expect(publico.room.lastTurn?.id).toBe(nar.id);
    expect(publico.room.game!.players[0].money).toBe(0);
    expect(JSON.stringify(publico.room.lastTurn)).not.toContain(String(privados[0].saldo));
    expect(JSON.stringify(publico.room.lastTurn)).not.toContain('cartoes');
  });

  it('desfazer (snapshot) restaura a narração anterior', () => {
    const room = sampleRoom();
    const orig = structuredClone(room.game!);
    const res = applyTurn(room.game!, 'p1', 3, () => 0.45, {
      autoDecide: (d, rng) => (d.kind === 'fork' ? 'N1' : d.kind === 'oferta' ? false : defaultAutoDecide(d, rng)),
    });
    commitTurnToRoom(room, {
      finalGame: res.state, events: res.events, origGame: orig,
      lockedBets: [], roll: 3, turnPlayerId: 'p1', turnIdx: 0,
    });
    expect(room.lastTurn?.roll).toBe(3);
    expect(popSnapshot(room)).toBe(true);
    expect(room.lastTurn ?? null).toBeNull();
  });
});
