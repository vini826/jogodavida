import { useEffect, useMemo, useRef, useState } from 'react';
import { BOARD_BY_ID } from '../game/board';
import {
  buyOffer, type GameEvent, type GameState, type PendingDecision,
} from '../game/engine';
import type { DecisionChoice } from '../game/types';
import { colorOf, fmt, fmtSigned, ROULETTE_COLORS, SPACE_COLORS } from '../lib/format';
import { clickSound, loseSound, spinSound, vibrate, winSound } from '../lib/sound';
import { NumberGrid, WheelDisplay } from '../components/Roulette';
import { commitTurnToRoom, eventFeedLines } from '../commit';
import {
  appendFeed, appendLedger, pushSnapshot, type Room,
} from '../store';
import {
  consumeWealthCard, landingGainExpense, repayNote, runInteractiveTurn,
  takeNote, transferObligatory, type PendingPrompt,
} from '../turn';

interface TurnCtx {
  roll: number;
  seed: number;
  answers: Map<string, DecisionChoice>;
  origGame: GameState;
  lockedBets: { playerId: string; n: number; amount: number }[];
}

interface WealthStage {
  kind: 'lucros' | 'despesa' | 'isencao';
  holderId: string;
  targetId: string;
  amount: number;
  cardId: string;
  candidates: string[];
  deadline: number;
  prev?: WealthStage;
}

const CARD_LABEL: Record<string, string> = {
  dividindo_lucros: 'Dividindo os Lucros',
  dividendo_despesa: 'Dividindo a Despesa',
  isencao: 'Isenção',
};


export interface RemotePedido { deIdx: number; roll: number; seed: number; answers: Record<string, DecisionChoice>; }

export function GameScreen({
  room, meIdx, controlsAll, update, remotePedido,
}: {
  room: Room;
  meIdx: number;
  controlsAll: boolean;
  update: (fn: (r: Room) => void) => void;
  /** Modo online: envia o turno coletado para o anfitrião (autoridade) executar. */
  remotePedido?: (p: RemotePedido) => void;
}) {
  const game = room.game!;
  const turnPlayer = game.players[room.turnIdx];
  const uiTurn = room.playersUI[room.turnIdx];
  const isMyTurn = room.turnIdx === meIdx;
  const canAct = controlsAll || isMyTurn;

  const [phase, setPhase] = useState<'idle' | 'spinning' | 'deciding' | 'plasticoPick' | 'result' | 'waiting'>('idle');
  const sentTurnIdxRef = useRef<number | null>(null);
  const [rollShown, setRollShown] = useState<number | null>(null);
  const [prompt, setPrompt] = useState<PendingPrompt | null>(null);
  const [sorteNums, setSorteNums] = useState<number[]>([]);
  const [resultText, setResultText] = useState<string[]>([]);
  const [resultSpace, setResultSpace] = useState<string | null>(null);
  const [wealth, setWealth] = useState<WealthStage | null>(null);
  const [wealthSecs, setWealthSecs] = useState(10);
  const [juizoNum, setJuizoNum] = useState<number | null>(null);
  const [bettorIdx, setBettorIdx] = useState<number | null>(null);
  const [betMsg, setBetMsg] = useState('');
  const ctxRef = useRef<TurnCtx | null>(null);
  const [tick, setTick] = useState(0);

  const [dismissedNar, setDismissedNar] = useState<string | null>(null);
  const nar = room.lastTurn ?? null;
  const names = useMemo(() => Object.fromEntries(game.players.map((p) => [p.id, p.nome])), [game]);
  const flags = room.flags[turnPlayer.id] ?? { vidaOpen: false, acaoOpen: false, hasHouse: false, married: false };

  // relógio dos cartões de riqueza (10s)
  useEffect(() => {
    if (!wealth) return;
    const t = setInterval(() => {
      const left = Math.max(0, Math.ceil((wealth.deadline - Date.now()) / 1000));
      setWealthSecs(left);
      if (left <= 0) { clearInterval(t); declineWealth(); }
    }, 200);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wealth?.deadline]);

  function mutate(fn: (r: Room) => void) { update(fn); }

  function lockBets(current: Room): TurnCtx['lockedBets'] {
    if (!current.opts.bets) return [];
    const locked: TurnCtx['lockedBets'] = [];
    for (const p of current.game!.players) {
      if (p.id === turnPlayer.id) continue;
      for (const b of current.bets[p.id] ?? []) {
        if (b.amount > 0) locked.push({ playerId: p.id, n: b.n, amount: b.amount });
      }
    }
    return locked;
  }

  function prepareTurn(roll: number) {
    if (nar) setDismissedNar(nar.id);
    const seed = Math.floor(Math.random() * 2 ** 31);
    const lockedBets = lockBets(room);
    ctxRef.current = { roll, seed, answers: new Map(), origGame: structuredClone(game), lockedBets };
    setRollShown(roll);
    advanceInteractive(new Map(), lockedBets, roll, seed, structuredClone(game));
  }

  function advanceInteractive(
    answers: Map<string, DecisionChoice>,
    lockedBets: TurnCtx['lockedBets'],
    roll: number,
    seed: number,
    origGame: GameState,
  ) {
    const { result, pending } = runInteractiveTurn(origGame, turnPlayer.id, roll, seed, answers);
    if (pending) {
      setPrompt(pending);
      setPhase('deciding');
      if (ctxRef.current) ctxRef.current.answers = answers;
      return;
    }
    if (remotePedido) {
      // Online: quem executa é o anfitrião (estado completo). Envia as
      // decisões já coletadas nesta tela e aguarda a projeção voltar.
      sentTurnIdxRef.current = room.turnIdx;
      remotePedido({
        deIdx: room.turnIdx, roll, seed,
        answers: Object.fromEntries(answers),
      });
      setPrompt(null);
      setPhase('waiting');
      return;
    }
    commitTurn(result.state, result.events, lockedBets, origGame);
  }

  function answerPrompt(choice: DecisionChoice) {
    const ctx = ctxRef.current;
    if (!ctx || !prompt) return;
    clickSound();
    ctx.answers.set(prompt.key, choice);
    setPrompt(null);
    setSorteNums([]);
    advanceInteractive(new Map(ctx.answers), ctx.lockedBets, ctx.roll, ctx.seed, ctx.origGame);
  }

  function commitTurn(finalGame: GameState, events: GameEvent[], lockedBets: TurnCtx['lockedBets'], origGame: GameState) {
    let res: ReturnType<typeof commitTurnToRoom> | null = null;
    mutate((r) => {
      res = commitTurnToRoom(r, {
        finalGame, events, origGame, lockedBets,
        roll: ctxRef.current?.roll ?? 0,
        turnPlayerId: turnPlayer.id, turnIdx: room.turnIdx,
      });
    });
    const before = origGame.players.find((p) => p.id === turnPlayer.id)?.money ?? 0;
    const after = res ? (res as ReturnType<typeof commitTurnToRoom>).finalMoney[turnPlayer.id] ?? before : before;
    if (after > before) { winSound(); vibrate(80); } else if (after < before) { loseSound(); vibrate([40, 40, 40]); }
    setResultText(eventFeedLines(events, names).slice(0, 4));
    setResultSpace(res ? (res as ReturnType<typeof commitTurnToRoom>).landedSpaceId : null);
    setPhase('result');
    setPrompt(null);
    startWealthCheck(events);
    setTick((t) => t + 1);
  }

  function startWealthCheck(events: GameEvent[]) {
    const { gain, expense, spaceId } = landingGainExpense(events, turnPlayer.id);
    if (!spaceId) return;
    if (gain >= 10000) {
      const holders = game.players.filter(
        (p) => p.id !== turnPlayer.id && p.status === 'jogando' && p.cartoes.some((c) => c.tipo === 'dividindo_lucros'),
      );
      if (holders.length) {
        const h = holders[0];
        const card = h.cartoes.find((c) => c.tipo === 'dividindo_lucros')!;
        setWealth({ kind: 'lucros', holderId: h.id, targetId: turnPlayer.id, amount: gain, cardId: card.id, candidates: holders.slice(1).map((x) => x.id), deadline: Date.now() + 10000 });
        setWealthSecs(10);
        return;
      }
    }
    if (expense > 10000) {
      const card = turnPlayer.cartoes.find((c) => c.tipo === 'dividendo_despesa');
      if (card) {
        setWealth({ kind: 'despesa', holderId: turnPlayer.id, targetId: '', amount: expense, cardId: card.id, candidates: [], deadline: Date.now() + 10000 });
        setWealthSecs(10);
      }
    }
  }

  function declineWealth() {
    if (!wealth) return;
    if (wealth.candidates.length > 0) {
      const nextHolder = game.players.find((p) => p.id === wealth.candidates[0]);
      const card = nextHolder?.cartoes.find((c) => c.tipo === 'dividindo_lucros');
      if (nextHolder && card) {
        setWealth({ ...wealth, holderId: nextHolder.id, cardId: card.id, candidates: wealth.candidates.slice(1), deadline: Date.now() + 10000 });
        setWealthSecs(10);
        return;
      }
    }
    setWealth(null);
  }

  function useWealth(targetId?: string) {
    if (!wealth || !room.game) return;
    const target = targetId ?? wealth.targetId;
    if (!target) return;
    const isencaoCard = room.game.players.find((p) => p.id === target)?.cartoes.find((c) => c.tipo === 'isencao');
    if (isencaoCard) {
      setWealth({ kind: 'isencao', holderId: target, targetId: wealth.holderId, amount: wealth.amount, cardId: isencaoCard.id, candidates: wealth.candidates, deadline: Date.now() + 10000, prev: wealth });
      setWealthSecs(10);
      return;
    }
    applyWealthTransfer(target);
  }

  function applyWealthTransfer(targetId: string) {
    if (!wealth || !room.game) return;
    if (wealth.kind === 'isencao') {
      // consome só a Isenção e cancela a cobrança (a carta original volta à mão de quem ia usá-la)
      mutate((r) => {
        pushSnapshot(r);
        const consumed = consumeWealthCard(r.game!, wealth.holderId, wealth.cardId);
        if (consumed) r.game = consumed;
        appendFeed(r, `${names[wealth.holderId]} usou Isenção e não pagou nada.`, colorOf(uiTurn?.color ?? '').hex);
      });
      setWealth(null);
      setTick((t) => t + 1);
      return;
    }
    const half = Math.floor(wealth.amount / 2);
    mutate((r) => {
      pushSnapshot(r);
      const consumed = consumeWealthCard(r.game!, wealth.holderId, wealth.cardId);
      if (!consumed) return;
      r.game = consumed;
      const fromId = wealth.kind === 'lucros' ? wealth.targetId : targetId;
      const toId = wealth.kind === 'lucros' ? wealth.holderId : wealth.holderId;
      const res = transferObligatory(r.game, fromId, toId, half, 'cartao_riqueza');
      r.game = res.state;
      appendLedger(r, fromId, -half, `Cartão de riqueza (${CARD_LABEL[wealth.kind === 'lucros' ? 'dividindo_lucros' : 'dividendo_despesa']})`);
      appendLedger(r, toId, half, `Cartão de riqueza (${CARD_LABEL[wealth.kind === 'lucros' ? 'dividindo_lucros' : 'dividendo_despesa']})`);
      appendFeed(r, `${names[wealth.holderId]} usou ${CARD_LABEL[wealth.kind === 'lucros' ? 'dividindo_lucros' : 'dividendo_despesa']} contra ${names[fromId]}: ${fmt(half)}.`, colorOf(uiTurn?.color ?? '').hex);
    });
    setWealth(null);
    setTick((t) => t + 1);
  }

  function spin() {
    if (!canAct || phase !== 'idle') return;
    spinSound(); vibrate(50);
    if (room.opts.roulette === 'plastico') {
      setPhase('plasticoPick');
      return;
    }
    setPhase('spinning');
    let n = 0;
    const iv = setInterval(() => {
      setRollShown(1 + Math.floor(Math.random() * 10));
      n++;
      if (n >= 9) {
        clearInterval(iv);
        const roll = 1 + Math.floor(Math.random() * 10);
        setRollShown(roll);
        prepareTurn(roll);
      }
    }, 95);
  }

  function buy(item: 'seguro_carro' | 'seguro_vida' | 'seguro_casa' | 'acao', preco: number) {
    if (!room.game) return;
    const res = buyOffer(room.game, turnPlayer.id, item, preco);
    if (!res.bought) return;
    clickSound();
    mutate((r) => {
      pushSnapshot(r);
      r.game = res.state;
      appendLedger(r, turnPlayer.id, -preco, `Comprou ${item.replace('_', ' ')}`);
      appendFeed(r, `${turnPlayer.nome} comprou ${item.replace('_', ' ')} por ${fmt(preco)}.`, colorOf(uiTurn?.color ?? '').hex);
    });
    setTick((t) => t + 1);
  }

  function doTakeNote() {
    mutate((r) => {
      pushSnapshot(r);
      r.game = takeNote(r.game!, turnPlayer.id);
      appendLedger(r, turnPlayer.id, 20000, 'Promissória (+$20.000, deve $25.000)');
    });
    setBetMsg('Promissória pega: +$20.000 (deve $25.000).');
  }

  function doRepayNote() {
    const res = repayNote(game, turnPlayer.id);
    if (!res.ok) { setBetMsg('Não dá para quitar: precisa de $25.000 em caixa.'); return; }
    mutate((r) => {
      pushSnapshot(r);
      r.game = res.state;
      appendLedger(r, turnPlayer.id, -25000, 'Quitou uma promissória');
    });
  }

  function skipTurn() {
    if (remotePedido) {
      sentTurnIdxRef.current = room.turnIdx;
      remotePedido({ deIdx: room.turnIdx, roll: 1, seed: 1, answers: {} });
      setPhase('waiting');
      return;
    }
    const res = runInteractiveTurn(game, turnPlayer.id, 1, 1, new Map());
    commitTurn(res.result.state, res.result.events, [], structuredClone(game));
  }

  // Modo online: quando a projeção do anfitrião volta (vez avançou), mostra o resultado.
  useEffect(() => {
    if (phase !== 'waiting') return;
    if (sentTurnIdxRef.current !== null && room.turnIdx !== sentTurnIdxRef.current) {
      const landed = game.players[sentTurnIdxRef.current];
      setResultSpace(landed?.pos ?? null);
      setResultText(room.lastTurn?.lines?.length ? room.lastTurn.lines.slice(0, 4) : room.feed.slice(0, 3).map((f) => f.text));
      setPhase('result');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.turnIdx, phase]);

  const myBets = room.bets[turnPlayer.id] ?? [];
  const betTotalFor = (pid: string) => (room.bets[pid] ?? []).reduce((s, b) => s + b.amount, 0);

  function setBet(playerId: string, n: number, amount: number) {
    if (!room.opts.bets) return;
    setBetMsg('');
    mutate((r) => {
      const list = (r.bets[playerId] ?? []).filter((b) => b.n !== n);
      if (amount > 0) list.push({ n, amount });
      r.bets[playerId] = list;
    });
  }

  const decisionSheet = prompt && (
    <div className="sheet">
      <h2>{decisionTitle(prompt.decision)}</h2>
      {renderDecisionBody(prompt.decision)}
    </div>
  );

  function decisionTitle(d: PendingDecision): string {
    switch (d.kind) {
      case 'fork': return d.at === 'S1' ? 'Negócios ou Faculdade?' : 'Qual caminho?';
      case 'oferta': return `Comprar ${offerLabel(d.item)}?`;
      case 'bolsa': return 'Jogar na bolsa?';
      case 'sorte': return 'Dia de Sorte!';
      case 'vinganca_alvo': return 'Vingança: quem paga?';
      case 'juizo': return 'Dia do Juízo — tudo ou nada';
      case 'milionario_numero': return 'Seu número da sorte';
      case 'casa_andar1': return 'Andar 1 casa até o seguro de casa?';
      default: return 'Sua decisão';
    }
  }

  function offerLabel(item: string): string {
    return { seguro_carro: 'seguro de carro', seguro_vida: 'seguro de vida', seguro_casa: 'seguro de casa', acao: 'ação' }[item] ?? item;
  }

  function renderDecisionBody(d: PendingDecision) {
    if (d.kind === 'fork') {
      const prevByOpt = new Map((d.preview ?? []).map((pv) => [pv.option, pv]));
      return (
        <div className="stack">
          <p className="small">Com este giro, cada caminho cai numa casa diferente — escolha sabendo o destino:</p>
          <div className="choice-grid">
            {d.options.map((opt) => {
              const pv = prevByOpt.get(opt);
              const label = d.at === 'S1'
                ? (opt === 'N1' ? 'Negócios' : 'Faculdade')
                : opt === 'U24' ? 'Caminho longo (Polo Norte)'
                : opt === 'X1' ? 'Atalho do IMPEDIDO'
                : opt === 'A1' ? 'Rota A'
                : opt === 'B1' ? 'Rota B' : opt;
              const sub = d.at === 'S1'
                ? (opt === 'N1' ? 'Assistente · $12.000 já' : 'Profissões maiores · diploma $16.000')
                : null;
              const blocked = !!pv?.blocked;
              return (
                <button key={opt} className={`choice-card${blocked ? ' choice-blocked' : ''}`} disabled={blocked} onClick={() => answerPrompt(opt)}>
                  <span>{label}</span>
                  {sub && <small>{sub}</small>}
                  {pv && (() => {
                    const landSp = BOARD_BY_ID.get(pv.landingId);
                    const pillBg = landSp ? (SPACE_COLORS[landSp.cor] ?? '#e8dcc3') : '#e8dcc3';
                    return (
                      <small className="fork-land">
                        Para em <span className="fork-pill" style={{ background: pillBg, color: landSp?.cor === 'azul' || landSp?.cor === 'roxo' ? '#fff' : '#17301f' }}>{pv.landingId}</span>: {pv.landingTexto}
                        {pv.stoppedEarly ? ' (PARE: para aqui mesmo)' : ''}
                      </small>
                    );
                  })()}
                  {pv?.viaProfissao && <small>Profissão: {pv.viaProfissao} — anda mais casas</small>}
                  {pv?.occupiedPush && <small>Casa ocupada: segue até a próxima livre</small>}
                  {blocked && <small className="fork-blocked-note">Bloqueada — {pv?.blockedNote}</small>}
                </button>
              );
            })}
          </div>
        </div>
      );
    }
    if (d.kind === 'oferta') {
      const p = game.players.find((x) => x.id === d.playerId)!;
      const canAfford = p.money >= d.preco;
      return (
        <>
          <p className="small">{offerLabel(d.item)} por {fmt(d.preco)}.{canAfford ? '' : ' Sem saldo suficiente agora.'}</p>
          <div className="btn-row">
            <button className="btn btn-primary" disabled={!canAfford} onClick={() => answerPrompt(true)}>Comprar</button>
            <button className="btn" onClick={() => answerPrompt(false)}>Passar</button>
          </div>
        </>
      );
    }
    if (d.kind === 'bolsa') {
      return (
        <>
          <p className="small">1–3 paga $60.000 · 4–6 nada · 7–10 recebe $120.000. A ação continua sua.</p>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => answerPrompt(true)}>Jogar na bolsa</button>
            <button className="btn" onClick={() => answerPrompt(false)}>Não jogar</button>
          </div>
        </>
      );
    }
    if (d.kind === 'sorte') {
      return (
        <>
          <p className="small">Guarde $20.000 ou aposte $10.000 em dois números diferentes: acertar um paga $300.000.</p>
          {sorteNums.length === 0 ? (
            <div className="btn-row">
              <button className="btn btn-primary" onClick={() => answerPrompt('guardar')}>Guardar $20.000</button>
              <button className="btn btn-amber" onClick={() => setSorteNums([-1])}>Apostar em 2 números</button>
            </div>
          ) : (
            <>
              <p className="small">Toque nos dois números{sorteNums[0] > 0 ? ` (primeiro: ${sorteNums[0]})` : ''}:</p>
              <NumberGrid marked={sorteNums.filter((n) => n > 0)} onPick={(n) => {
                const cur = sorteNums.filter((x) => x > 0);
                if (cur.includes(n)) { setSorteNums([-1]); return; }
                const next = [...cur, n];
                if (next.length === 2) answerPrompt(`apostar:${next[0]},${next[1]}`);
                else setSorteNums(next);
              }} />
            </>
          )}
        </>
      );
    }
    if (d.kind === 'vinganca_alvo') {
      return (
        <>
          <p className="small">Receber $200.000 de alguém — ou, se a pessoa não tiver, ela volta 10 casas. Saldos são secretos!</p>
          <div className="stack">
            {d.candidates.map((cid) => {
              const cp = game.players.find((x) => x.id === cid)!;
              const cui = room.playersUI[game.players.indexOf(cp)];
              return (
                <button key={cid} className="btn" onClick={() => answerPrompt(cid)}>
                  <span className="dot" style={{ background: colorOf(cui?.color ?? '').hex, display: 'inline-block', marginRight: 8 }} />
                  {cp.nome}
                </button>
              );
            })}
            <button className="btn btn-ghost" onClick={() => answerPrompt('none')}>Não usar</button>
          </div>
        </>
      );
    }
    if (d.kind === 'juizo') {
      return (
        <>
          <p className="small">Seja Milionário com segurança ou arrisque tudo no Magnata: aposte o que restou num número. Acertou, vence o jogo; errou, falência.</p>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => answerPrompt('milionario')}>Ser Milionário</button>
          </div>
          <p className="small">Magnata — escolha seu número:</p>
          <NumberGrid marked={juizoNum ? [juizoNum] : []} onPick={(n) => { setJuizoNum(n); answerPrompt(`magnata:${n}`); }} />
        </>
      );
    }
    if (d.kind === 'milionario_numero') {
      return (
        <>
          <p className="small">Escolha o número da sorte: quem tirar esse número pagará $24.000 a você até o fim.</p>
          <NumberGrid onPick={(n) => answerPrompt(n)} />
        </>
      );
    }
    if (d.kind === 'casa_andar1') {
      return (
        <>
          <p className="small">Ande 1 casa para a oferta do seguro de casa ($10.000)?</p>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => answerPrompt(true)}>Andar 1</button>
            <button className="btn" onClick={() => answerPrompt(false)}>Ficar aqui</button>
          </div>
        </>
      );
    }
    return null;
  }

  const wealthSheet = wealth && (
    <div className="sheet">
      <p className="count-ring">{wealthSecs}s</p>
      {wealth.kind === 'lucros' && (
        <>
          <h2 className="center">{names[wealth.holderId]}: usar Dividindo os Lucros?</h2>
          <p className="small center">{names[wealth.targetId]} ganhou {fmt(wealth.amount)} nesta casa. Metade ({fmt(Math.floor(wealth.amount / 2))}) vai para {names[wealth.holderId]}.</p>
          <button className="btn btn-primary btn-big" onClick={() => useWealth()}>Usar carta</button>
          <button className="btn btn-big" onClick={declineWealth}>Passar</button>
        </>
      )}
      {wealth.kind === 'despesa' && !wealth.targetId && (
        <>
          <h2 className="center">Dividindo a Despesa</h2>
          <p className="small center">Você pagou {fmt(wealth.amount)} nesta casa. Escolha quem paga metade ({fmt(Math.floor(wealth.amount / 2))}):</p>
          <div className="stack">
            {game.players.filter((p) => p.id !== wealth.holderId && p.status === 'jogando').map((p) => (
              <button key={p.id} className="btn" onClick={() => useWealth(p.id)}>{p.nome}</button>
            ))}
          </div>
          <button className="btn btn-ghost" onClick={() => setWealth(null)}>Passar</button>
        </>
      )}
      {wealth.kind === 'isencao' && (
        <>
          <h2 className="center">{names[wealth.holderId]}: usar Isenção?</h2>
          <p className="small center">Você não paga nada desta cobrança.</p>
          <button className="btn btn-primary btn-big" onClick={() => applyWealthTransfer(wealth.holderId)}>Usar Isenção</button>
          <button className="btn btn-big" onClick={() => { if (wealth.prev) { setWealth({ ...wealth.prev, deadline: Date.now() + 10000 }); setWealthSecs(10); } else setWealth(null); }}>Não usar</button>
        </>
      )}
    </div>
  );

  const landSpace = resultSpace ? BOARD_BY_ID.get(resultSpace) : undefined;
  const effectiveBettor = bettorIdx ?? game.players.findIndex((p) => p.id !== turnPlayer.id);

  return (
    <div className="stack" key={tick}>
      <div className="banner-turn" role="status">
        Vez de <span className="dot" style={{ background: colorOf(uiTurn?.color ?? '').hex, display: 'inline-block', verticalAlign: 'middle' }} /> {turnPlayer.nome}
        {' '}· casa {turnPlayer.pos}{turnPlayer.skipNext ? ' (sem jogar)' : ''}
      </div>

      {phase === 'idle' && nar && nar.id !== dismissedNar && nar.playerId !== turnPlayer.id && (
        <div className="card stack narr-card" style={{ borderColor: nar.color }}>
          <div className="row-between">
            <b><span className="dot" style={{ background: nar.color, display: 'inline-block', verticalAlign: 'middle', marginRight: 8 }} />{nar.name} jogou{nar.roll ? ` · giro ${nar.roll}` : ''}</b>
            <button className="btn btn-ghost" onClick={() => setDismissedNar(nar.id)}>Entendi</button>
          </div>
          {nar.toPos && <p className="small">Saiu de {nar.fromPos} e parou em <b>{nar.toPos}</b>: {nar.toTexto}</p>}
          <div className="stack narr-lines">
            {nar.lines.slice(0, 6).map((l, i) => <p key={i} className="small narr-line" style={{ animationDelay: `${i * 0.35}s` }}>{l}</p>)}
          </div>
        </div>
      )}

      {phase === 'result' && landSpace && (
        <div className="card space-card stack" style={{ borderColor: colorOf(uiTurn?.color ?? '').hex }}>
          <p className="small">Você andou {rollShown} e parou em <b>{landSpace.id}</b></p>
          <p className="space-txt">{landSpace.texto}</p>
          {resultText.map((l, i) => <p key={i} className="small">{l}</p>)}
          <button className="btn btn-primary" onClick={() => { setPhase('idle'); }}>
            {room.finished ? 'Ver resultado final' : 'Continuar'}
          </button>
        </div>
      )}

      {phase !== 'result' && (
        <>
          <WheelDisplay value={rollShown} spinning={phase === 'spinning'} />

          {turnPlayer.skipNext && phase === 'idle' && canAct && (
            <button className="btn btn-amber btn-big" onClick={skipTurn}>Você está sem jogar — tocar para passar</button>
          )}

          {phase === 'idle' && canAct && !turnPlayer.skipNext && (
            <div className="stack">
              <div className="card stack">
                <h3 style={{ margin: 0 }}>Antes de girar (opcional)</h3>
                {!turnPlayer.seguros.carro && (
                  <button className="btn" onClick={() => buy('seguro_carro', 1000)}>Seguro de carro · $1.000</button>
                )}
                {flags.vidaOpen && !turnPlayer.seguros.vida && (
                  <button className="btn" onClick={() => buy('seguro_vida', 10000)}>Seguro de vida · $10.000</button>
                )}
                {flags.hasHouse && !turnPlayer.seguros.casa && (
                  <button className="btn" onClick={() => buy('seguro_casa', 10000)}>Seguro de casa · $10.000</button>
                )}
                {flags.acaoOpen && turnPlayer.acoes === 0 && (
                  <button className="btn" onClick={() => buy('acao', 50000)}>Ação · $50.000</button>
                )}
                <div className="btn-row">
                  <button className="btn" onClick={doTakeNote}>Promissória +$20.000</button>
                  <button className="btn" disabled={turnPlayer.notas.length === 0} onClick={doRepayNote}>
                    Quitar $25.000 ({turnPlayer.notas.length})
                  </button>
                </div>
                {betMsg && <p className="small">{betMsg}</p>}
              </div>

              {room.opts.roulette === 'app' ? (
                <button className="btn btn-primary btn-big" onClick={spin}>GIRAR</button>
              ) : (
                <button className="btn btn-primary btn-big" onClick={spin}>Vou girar (trava as apostas)</button>
              )}
            </div>
          )}

          {phase === 'plasticoPick' && canAct && (
            <div className="card stack">
              <h3 style={{ margin: 0 }}>Gire a roleta de plástico e toque no número:</h3>
              <NumberGrid big onPick={(n) => { setRollShown(n); setPhase('idle'); prepareTurn(n); }} />
            </div>
          )}

          {phase === 'idle' && room.opts.bets && game.players.some((p) => p.id !== turnPlayer.id && p.status === 'jogando') && (
            <div className="card stack">
              <h3 style={{ margin: 0 }}>Apostas — até $24.000, em 1 ou 2 números</h3>
              <p className="small">Quem não está jogando aposta. Acertar paga 10×. Trava quando {turnPlayer.nome} gira.</p>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {game.players.map((p, i) => p.id === turnPlayer.id || p.status !== 'jogando' ? null : (
                  <button key={p.id} className={`btn ${effectiveBettor === i ? 'btn-primary' : ''}`}
                    style={{ minHeight: 46 }}
                    onClick={() => setBettorIdx(i)}>
                    {p.nome} · {fmt(betTotalFor(p.id))}
                  </button>
                ))}
              </div>
              {effectiveBettor >= 0 && game.players[effectiveBettor] && (
                <div className="stack">
                  <p className="small">Apostando por <b>{game.players[effectiveBettor].nome}</b> — toque num número e escolha o valor:</p>
                  <NumberGrid
                    marked={(room.bets[game.players[effectiveBettor].id] ?? []).map((b) => b.n)}
                    onPick={(n) => {
                      const pid = game.players[effectiveBettor].id;
                      const cur = (room.bets[pid] ?? []).find((b) => b.n === n)?.amount ?? 0;
                      const next = cur === 0 ? 6000 : cur === 6000 ? 12000 : cur === 12000 ? 24000 : 0;
                      const others = (room.bets[pid] ?? []).filter((b) => b.n !== n);
                      if (others.length >= 2 && cur === 0) { setBetMsg('Máximo de 2 números por aposta.'); return; }
                      if (others.reduce((s, b) => s + b.amount, 0) + next > 24000) {
                        setBetMsg('Máximo de $24.000 no total.');
                        return;
                      }
                      setBet(playerIdSafe(game, effectiveBettor), n, next);
                    }}
                  />
                  <p className="small">Toque de novo no mesmo número para aumentar ($6k → $12k → $24k → tirar).</p>
                  {betMsg && <p className="small">{betMsg}</p>}
                </div>
              )}
            </div>
          )}

          {!canAct && phase === 'idle' && (
            <p className="small center">Aguardando {turnPlayer.nome} jogar… (seu palpite de aposta pode ficar marcado acima)</p>
          )}
          {phase === 'spinning' && <p className="small center">Girando…</p>}
        </>
      )}

      {(phase === 'deciding' || wealth) && (decisionSheet || wealthSheet) && (
        <div className="sheet-backdrop">{wealth ? wealthSheet : decisionSheet}</div>
      )}

      {myBets.length > 0 && <p className="small">Seus palpites: {myBets.map((b) => `${b.n} (${fmt(b.amount)})`).join(' · ')}</p>}
      <p className="small">Número da sorte do 1º Milionário: <b>{room.game?.luckyNumber ?? '—'}</b>{room.game?.luckyNumber ? ` (vale ${fmt(24000)})` : ''}</p>
    </div>
  );
}

function playerIdSafe(game: GameState, idx: number): string {
  return game.players[idx].id;
}

export { ROULETTE_COLORS, fmtSigned };
