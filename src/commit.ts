import { BOARD_BY_ID } from './game/board';
import type { GameEvent, GameState } from './game/engine';
import { colorOf, fmt } from './lib/format';
import { appendFeed, appendLedger, pushSnapshot, type Room } from './store';

export interface LockedBet { playerId: string; n: number; amount: number; }

/** Linhas públicas do feed (sem saldos; valores impressos das casas são públicos). */
export function eventFeedLines(events: GameEvent[], names: Record<string, string>): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  const push = (s: string) => { if (!seen.has(s)) { seen.add(s); lines.push(s); } };
  for (const e of events) {
    const who = e.playerId ? (names[e.playerId] ?? '') : '';
    switch (e.type) {
      case 'land': {
        const sp = e.spaceId ? BOARD_BY_ID.get(e.spaceId) : undefined;
        if (sp) push(`${who} parou em: ${sp.texto}`);
        break;
      }
      case 'pagamento': push(`${who} recebeu o salário${e.note ? ' e pagou juros de promissória' : ''}.`); break;
      case 'filhos': push(`${who} teve ${e.amount === 2 ? 'gêmeos' : 'um filho'}! Os presentes chegaram.`); break;
      case 'aniversario': push(`Aniversário de ${who}: $1.000 de cada jogador!`); break;
      case 'casamento_spin': push(`${who} casou! Presentes pelo giro ${e.roll}.`); break;
      case 'vinganca_paid': push(`${who} exigiu $200.000 de ${names[e.toId ?? '']} (Vingança).`); break;
      case 'vinganca_back': push(`${who} mandou ${names[e.toId ?? '']} voltar 10 casas (Vingança).`); break;
      case 'sorte_win': push(`${who} acertou no Dia de Sorte e ganhou $300.000!`); break;
      case 'sorte_safe': push(`${who} guardou os $20.000 do Dia de Sorte.`); break;
      case 'bolsa_gain': push(`${who} lucrou na bolsa!`); break;
      case 'din': case 'acoes': case 'com_seguro': case 'girar_x': case 'se_girou': {
        const amt = Number(e.amount ?? 0);
        if (amt > 0) push(e.type === 'girar_x' ? `${who} girou e recebeu ${fmt(amt)}.` : e.type === 'acoes' ? `${who} recebeu ${fmt(amt)} das ações.` : `${who} recebeu ${fmt(amt)}.`);
        break;
      }
      case 'pay': {
        const amt = Number(e.amount ?? 0);
        if (amt > 0) push(e.toId ? `${who} pagou ${fmt(amt)} para ${names[e.toId] ?? ''}.` : `${who} pagou ${fmt(amt)}.`);
        break;
      }
      case 'sorte_bet': {
        const nums = Array.isArray(e.numbers) ? (e.numbers as unknown[]).join(' e ') : '';
        if (nums) push(`${who} apostou nos números ${nums} no Dia de Sorte.`);
        break;
      }
      case 'pedagio_paid': push(`${who} pagou $24.000 de pedágio.`); break;
      case 'note_issued': push(`${who} pegou uma promissória.`); break;
      case 'wealth_draw': push(`${who} ganhou um cartão de riqueza (segredo!).`); break;
      case 'oferta_bought': case 'offer_bought': push(`${who} comprou ${e.note}.`); break;
      case 'pular': push(`${who} perde a próxima rodada.`); break;
      case 'enchente': push(`${who} voltou para a Saída (enchente), mantendo tudo.`); break;
      case 'turn_skipped': push(`${who} está sem jogar nesta rodada.`); break;
      case 'milionario_first': push(`${who} é o primeiro Milionário! +$240.000. Número da sorte: ${e.roll}.`); break;
      case 'milionario_later': push(`${who} chegou ao Milionário!`); break;
      case 'magnata_win': push(`${who} acertou tudo e virou MAGNATA! Fim de jogo!`); break;
      case 'magnata_lose_bankrupt': push(`${who} errou no tudo-ou-nada e faliu!`); break;
      case 'lucky_number_charge': push(`${who} tirou o número da sorte e pagou $24.000 ao 1º Milionário.`); break;
      case 'prof': push(`${who} virou ${e.note} — salário ${fmt(Number(e.amount ?? 0))}.`); break;
      default: break;
    }
  }
  return lines.slice(0, 10);
}

export interface CommitResult {
  /** saldo final por jogador (para sons/efeitos na tela de quem agiu) */
  finalMoney: Record<string, number>;
  landedSpaceId: string | null;
  lines: string[];
}

/**
 * Aplica o fim de um turno na sala (muta `room`): snapshot de desfazer,
 * apostas (débito travado + prêmio 10×), extrato por diferença de saldo,
 * bandeiras (casa própria, casado, aberturas de seguro/ação), feed público,
 * avanço da vez e fim de jogo. Usado pela tela local e pelo executor
 * remoto na autoridade (anfitrião) — mesma regra nos dois caminhos.
 */
export function commitTurnToRoom(
  room: Room,
  opts: {
    finalGame: GameState;
    events: GameEvent[];
    origGame: GameState;
    lockedBets: LockedBet[];
    roll: number;
    turnPlayerId: string;
    turnIdx: number;
  },
): CommitResult {
  const { finalGame, events, origGame, lockedBets, roll, turnPlayerId, turnIdx } = opts;
  const adj = structuredClone(finalGame);
  const names = Object.fromEntries(adj.players.map((p) => [p.id, p.nome]));
  const betLines: string[] = [];
  for (const b of lockedBets) {
    const bettor = adj.players.find((p) => p.id === b.playerId);
    if (!bettor) continue;
    const stake = Math.min(b.amount, Math.max(0, bettor.money));
    bettor.money -= stake;
    if (stake > 0) betLines.push(`${bettor.nome} apostou ${fmt(stake)} no ${b.n}`);
    if (b.n === roll && stake > 0) {
      bettor.money += stake * 10;
      betLines.push(`${bettor.nome} ACERTOU a aposta e recebeu ${fmt(stake * 10)}!`);
    }
  }

  pushSnapshot(room);
  const beforeById = new Map(origGame.players.map((p) => [p.id, p.money]));
  for (const p of adj.players) {
    const diff = p.money - (beforeById.get(p.id) ?? p.money);
    if (diff !== 0) appendLedger(room, p.id, diff, `${p.nome}: giro do turno`);
  }

  const baseFlags = room.flags[turnPlayerId] ?? { vidaOpen: false, acaoOpen: false, hasHouse: false, married: false };
  const visited = new Set(events.flatMap((e) => (e.spaceId ? [e.spaceId] : [])));
  room.flags[turnPlayerId] = {
    vidaOpen: baseFlags.vidaOpen || visited.has('T6'),
    acaoOpen: baseFlags.acaoOpen || visited.has('T34'),
    hasHouse: baseFlags.hasHouse || visited.has('T22'),
    married: baseFlags.married || visited.has('T11'),
  };

  room.game = adj;
  room.bets = {};
  const lines = [...betLines, ...eventFeedLines(events, names)];
  const colorHex = colorOf(room.playersUI[turnIdx]?.color ?? '').hex;
  for (const line of [...lines].reverse()) appendFeed(room, line, colorHex);

  const magnata = adj.players.find((p) => p.status === 'magnata');
  const allDone = adj.players.every((p) => p.status !== 'jogando');
  if (magnata) {
    room.finished = true;
    room.winnerText = `${magnata.nome} virou Magnata e venceu o jogo!`;
  } else if (allDone) {
    room.finished = true;
    room.winnerText = 'Todos chegaram ao fim. Vejam a contagem final!';
  } else {
    let next = turnIdx;
    for (let i = 0; i < adj.players.length; i++) {
      next = (next + 1) % adj.players.length;
      if (adj.players[next].status === 'jogando') break;
    }
    room.turnIdx = next;
  }

  const landEv = [...events].reverse().find((e) => e.type === 'land' && e.playerId === turnPlayerId);
  const landedId = landEv?.spaceId ?? adj.players.find((p) => p.id === turnPlayerId)?.pos ?? null;
  const landedSpace = landedId ? BOARD_BY_ID.get(landedId) : undefined;
  room.lastTurn = {
    id: `nar-${adj.turnCount}-${Date.now()}`,
    playerId: turnPlayerId,
    name: names[turnPlayerId] ?? '',
    color: colorHex,
    roll: roll >= 1 && roll <= 10 ? roll : null,
    fromPos: origGame.players.find((p) => p.id === turnPlayerId)?.pos ?? '',
    toPos: landedId,
    toTexto: landedSpace?.texto ?? null,
    path: events.filter((e) => e.type === 'step' && e.playerId === turnPlayerId).map((e) => e.spaceId ?? '').filter(Boolean),
    lines,
    ts: Date.now(),
  };
  return {
    finalMoney: Object.fromEntries(adj.players.map((p) => [p.id, p.money])),
    landedSpaceId: landEv?.spaceId ?? adj.players.find((p) => p.id === turnPlayerId)?.pos ?? null,
    lines,
  };
}
