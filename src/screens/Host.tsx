import { useState } from 'react';
import { BOARD } from '../game/board';
import { colorOf, fmt } from '../lib/format';
import { appendFeed, appendLedger, popSnapshot, pushSnapshot, type Room } from '../store';
import { takeNote, repayNote } from '../turn';

export function Host({
  room, update, controlsAll, setControlsAll,
}: {
  room: Room;
  update: (fn: (r: Room) => void) => void;
  controlsAll: boolean;
  setControlsAll: (v: boolean) => void;
}) {
  const game = room.game!;
  const [targetIdx, setTargetIdx] = useState(1 % game.players.length);
  const [amount, setAmount] = useState('10000');
  const [reason, setReason] = useState('');
  const [spaceId, setSpaceId] = useState(game.players[targetIdx]?.pos ?? 'S0');
  const [msg, setMsg] = useState('');

  const p = game.players[targetIdx];

  function adjust(sign: 1 | -1) {
    const val = Math.abs(parseInt(amount.replace(/\D/g, ''), 10) || 0);
    if (!val || !p) return;
    update((r) => {
      pushSnapshot(r);
      const pl = r.game!.players[targetIdx];
      pl.money += sign * val;
      appendLedger(r, pl.id, sign * val, `Correção do anfitrião: ${reason.trim() || 'acerto de mesa'}`);
      appendFeed(r, `Anfitrião ajustou ${fmt(val)} de ${pl.nome} (${reason.trim() || 'acerto de mesa'}).`, colorOf(room.playersUI[targetIdx]?.color ?? '').hex);
    });
    setMsg(`Ok: ${sign > 0 ? '+' : '-'}${fmt(val)} para ${p.nome} (saldo não exibido).`);
  }

  function moveCar() {
    update((r) => {
      pushSnapshot(r);
      r.game!.players[targetIdx].pos = spaceId;
      appendFeed(r, `Anfitrião moveu ${r.game!.players[targetIdx].nome} para ${spaceId}.`, colorOf(room.playersUI[targetIdx]?.color ?? '').hex);
    });
    setMsg(`${p?.nome} movido para ${spaceId}.`);
  }

  function toggle(field: 'seguro_carro' | 'seguro_vida' | 'seguro_casa' | 'acao' | 'filho' | 'promissoria' | 'skip') {
    update((r) => {
      pushSnapshot(r);
      const pl = r.game!.players[targetIdx];
      if (field === 'seguro_carro') pl.seguros.carro = !pl.seguros.carro;
      if (field === 'seguro_vida') pl.seguros.vida = !pl.seguros.vida;
      if (field === 'seguro_casa') pl.seguros.casa = !pl.seguros.casa;
      if (field === 'acao') pl.acoes = pl.acoes > 0 ? 0 : 1;
      if (field === 'filho') pl.filhos = Math.max(0, pl.filhos + 1);
      if (field === 'skip') pl.skipNext = !pl.skipNext;
      if (field === 'promissoria') {
        r.game = takeNote(r.game!, pl.id);
        appendLedger(r, pl.id, 20000, 'Promissória (anfitrião)');
      }
      appendFeed(r, `Anfitrião mexeu em ${pl.nome}: ${field.replace('_', ' ')}.`, colorOf(room.playersUI[targetIdx]?.color ?? '').hex);
    });
  }

  function giveCard(tipo: 'dividindo_lucros' | 'dividendo_despesa' | 'isencao') {
    update((r) => {
      pushSnapshot(r);
      const pl = r.game!.players[targetIdx];
      pl.cartoes.push({ id: `wc-host-${Date.now()}`, tipo });
    });
    setMsg(`Carta dada a ${p?.nome} (segredo).`);
  }

  function undo() {
    const ok = updateWithResult((r) => popSnapshot(r));
    setMsg(ok ? 'Última jogada desfeita.' : 'Nada para desfazer.');
  }

  function updateWithResult(fn: (r: Room) => boolean): boolean {
    let res = false;
    update((r) => { res = fn(r); });
    return res;
  }

  return (
    <div className="stack">
      <div className="card stack">
        <h3 style={{ margin: 0 }}>Anfitrião — correções de mesa</h3>
        <p className="small">Errou um toque? Desfaz. Ajustes de dinheiro não mostram o saldo de ninguém.</p>
        <button className="btn btn-danger btn-big" onClick={undo}>Desfazer última jogada</button>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={controlsAll} onChange={(e) => setControlsAll(e.target.checked)} />
          <span>Modo 1 aparelho: este celular age por todos (para testar na mesma tela)</span>
        </label>
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Jogador</h3>
        <select className="input" value={targetIdx} onChange={(e) => { setTargetIdx(Number(e.target.value)); setSpaceId(game.players[Number(e.target.value)]?.pos ?? 'S0'); }} aria-label="Jogador">
          {game.players.map((x, i) => <option key={x.id} value={i}>{x.nome} · casa {x.pos}</option>)}
        </select>

        <label className="small">Somar ou tirar dinheiro (motivo vai para o extrato dele)</label>
        <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Valor" />
        <input className="input" placeholder="Motivo (ex.: errei o salário)" value={reason} maxLength={60}
          onChange={(e) => setReason(e.target.value)} aria-label="Motivo" />
        <div className="btn-row">
          <button className="btn btn-primary" onClick={() => adjust(1)}>Somar</button>
          <button className="btn btn-danger" onClick={() => adjust(-1)}>Tirar</button>
        </div>

        <label className="small">Mover o carrinho para a casa:</label>
        <select className="input" value={spaceId} onChange={(e) => setSpaceId(e.target.value)} aria-label="Casa de destino">
          {BOARD.map((s) => <option key={s.id} value={s.id}>{s.id} — {s.texto}</option>)}
        </select>
        <button className="btn" onClick={moveCar}>Mover {p?.nome} para {spaceId}</button>

        <div className="btn-row">
          <button className="btn" onClick={() => toggle('seguro_carro')}>Seguro carro: {p?.seguros.carro ? 'tirar' : 'dar'}</button>
          <button className="btn" onClick={() => toggle('seguro_vida')}>Seguro vida: {p?.seguros.vida ? 'tirar' : 'dar'}</button>
        </div>
        <div className="btn-row">
          <button className="btn" onClick={() => toggle('seguro_casa')}>Seguro casa: {p?.seguros.casa ? 'tirar' : 'dar'}</button>
          <button className="btn" onClick={() => toggle('acao')}>Ação: {p && p.acoes > 0 ? 'tirar' : 'dar'}</button>
        </div>
        <div className="btn-row">
          <button className="btn" onClick={() => toggle('filho')}>+1 filho (agora {p?.filhos})</button>
          <button className="btn" onClick={() => toggle('promissoria')}>Dar promissória</button>
        </div>
        <div className="btn-row">
          <button className="btn" onClick={() => {
            const res = repayNote(game, p.id);
            if (res.ok) update((r) => { pushSnapshot(r); r.game = res.state; appendLedger(r, p.id, -25000, 'Quitou promissória (anfitrião)'); });
            else setMsg('Sem saldo/nota para quitar.');
          }}>Quitar promissória</button>
          <button className="btn" onClick={() => toggle('skip')}>Pular próxima vez</button>
        </div>
        <div className="btn-row">
          <button className="btn" onClick={() => giveCard('dividindo_lucros')}>Carta: Lucros</button>
          <button className="btn" onClick={() => giveCard('dividendo_despesa')}>Carta: Despesa</button>
          <button className="btn" onClick={() => giveCard('isencao')}>Carta: Isenção</button>
        </div>
        <div className="btn-row">
          <button className="btn" onClick={() => update((r) => {
            pushSnapshot(r);
            let next = r.turnIdx;
            for (let i = 0; i < r.game!.players.length; i++) {
              next = (next + 1) % r.game!.players.length;
              if (r.game!.players[next].status === 'jogando') break;
            }
            r.turnIdx = next;
            appendFeed(r, `Anfitrião pulou a vez. Agora é ${r.game!.players[next].nome}.`, '#f2b705');
          })}>Pular a vez atual</button>
          <button className="btn btn-danger" onClick={() => update((r) => {
            pushSnapshot(r);
            r.finished = true;
            r.winnerText = 'O anfitrião encerrou a partida.';
          })}>Encerrar partida</button>
        </div>
        {msg && <p className="small">{msg}</p>}
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Reconectar outro aparelho</h3>
        <p className="small">No modo local, a pessoa abre o link da sala, toca em “Continuar” e no próprio nome. Com o Supabase ligado, essa troca pede sua aprovação aqui (aparelho antigo desconecta). Anote seu código de recuperação da sala {room.code} para reassumir o papel de anfitrião em outro aparelho.</p>
      </div>
    </div>
  );
}
