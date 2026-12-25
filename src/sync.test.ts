import { describe, expect, it } from 'vitest';
import { createGame, drawWealthCard, seededRng } from './game/engine';
import { splitRoomForSync, mergeRemoteRoom } from './sync';
import type { Room } from './store';

function sampleRoom(): Room {
  const game = createGame(['Ana', 'Bia'], seededRng(7));
  const withCard = drawWealthCard(game, 'p1').state;
  const p1 = withCard.players[0];
  p1.money = 777000;
  p1.notas = [{ id: 'n1', valor: 25000, credito: 20000 }];
  p1.isencaoAtiva = true;
  return {
    code: 'TESTE', createdAt: 1, hostIdx: 0,
    opts: { roulette: 'app', bets: true },
    playersUI: [
      { name: 'Ana', color: 'vermelho', pin: 'azul' },
      { name: 'Bia', color: 'azul', pin: 'rosa' },
    ],
    started: true, game: withCard, turnIdx: 0,
    ledger: { p1: [{ id: 'l1', delta: 5000, label: 'salário', turn: 1 }] },
    feed: [{ id: 'f1', text: 'Ana parou em T3', color: '#e53935', ts: 1 }],
    bets: {}, flags: {}, history: ['{}'], finished: false, winnerText: null,
    salaId: 'sala-uuid', jogadorIds: ['uuid-a', 'uuid-b'],
  };
}

describe('splitRoomForSync', () => {
  it('remove saldo, cartões, extrato e isenção da projeção pública', () => {
    const { publico } = splitRoomForSync(sampleRoom());
    const json = JSON.stringify(publico);
    expect(publico.room.game!.players[0].money).toBe(0);
    expect(publico.room.game!.players[0].cartoes).toEqual([]);
    expect(publico.room.game!.players[0].isencaoAtiva).toBe(false);
    expect(publico.room.ledger).toEqual({});
    expect(publico.room.history).toEqual([]);
    expect(json).not.toContain('777000');
    expect(json).not.toContain('salário');
    // posição/profissão/contagem de promissórias seguem públicos:
    expect(publico.room.game!.players[0].notas.length).toBe(1);
    expect(publico.room.feed[0].text).toContain('Ana parou em T3');
  });

  it('privados[i] guarda a fatia secreta do jogador i', () => {
    const { privados } = splitRoomForSync(sampleRoom());
    expect(privados[0].saldo).toBe(777000);
    expect(privados[0].cartoes.length).toBe(1);
    expect(privados[0].promissorias.length).toBe(1);
    expect(privados[0].ledger.length).toBe(1);
    expect(privados[1].saldo).toBe(10000);
  });
});

describe('mergeRemoteRoom', () => {
  it('reconstrói só o meu saldo/cartões/extrato; os outros ficam em placeholder', () => {
    const room = sampleRoom();
    const { publico, privados } = splitRoomForSync(room);
    const merged = mergeRemoteRoom(null, publico.room, privados[1], 1);
    expect(merged.game!.players[1].money).toBe(10000);
    expect(merged.game!.players[0].money).toBe(0);
    expect(merged.game!.players[0].cartoes).toEqual([]);
    expect(merged.ledger['p2']).toEqual([]);
    expect(merged.ledger['p1']).toBeUndefined();
    expect(merged.salaId).toBe('sala-uuid');
  });

  it('autoridade (anfitrião) mantém saldo de todos do estado local', () => {
    const room = sampleRoom();
    const { publico, privados } = splitRoomForSync(room);
    const merged = mergeRemoteRoom(room, publico.room, privados[0], 0, { authority: true });
    expect(merged.game!.players[0].money).toBe(777000);
    expect(merged.game!.players[1].money).toBe(10000);
    expect(merged.game!.players[0].notas.length).toBe(1);
    expect(merged.ledger['p1']?.length).toBe(1);
  });

  it('preserva o histórico local de desfazer do aparelho', () => {
    const room = sampleRoom();
    const { publico, privados } = splitRoomForSync(room);
    const local = structuredClone(room);
    local.history = ['snap-local'];
    const merged = mergeRemoteRoom(local, publico.room, privados[0], 0);
    expect(merged.history).toEqual(['snap-local']);
    expect(merged.game!.players[0].money).toBe(777000);
  });
});
