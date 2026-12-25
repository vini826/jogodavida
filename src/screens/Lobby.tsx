import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { createGame, drawWealthCard, seededRng } from '../game/engine';
import { colorOf, PLAYER_COLORS } from '../lib/format';
import { saveRoom, type Room } from '../store';

export function Lobby({ room, meIdx, goRoom, remoteLobby, onMutate }: {
  room: Room; meIdx: number; goRoom: () => void;
  remoteLobby?: boolean;
  onMutate?: (r: Room) => void;
}) {
  const isHost = meIdx === room.hostIdx;
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const joinUrl = `${location.origin}${location.pathname}#/j/${room.code}`;
  const tvUrl = `${location.origin}${location.pathname}#/tv/${room.code}`;

  useEffect(() => {
    QRCode.toDataURL(joinUrl, { width: 360, margin: 1 })
      .then(setQr)
      .catch(() => setQr(''));
  }, [joinUrl]);

  const mutate = (fn: (r: Room) => void) => {
    const r = structuredClone(room);
    fn(r);
    saveRoom(r);
    onMutate?.(r);
  };

  const addPlayer = () => {
    const used = room.playersUI.map((p) => p.color);
    const color = PLAYER_COLORS.find((c) => !used.includes(c.id))?.id;
    if (!color || room.playersUI.length >= 8) return;
    mutate((r) => {
      r.playersUI.push({ name: `Jogador ${r.playersUI.length + 1}`, color, pin: 'azul' });
    });
  };

  const start = () => {
    mutate((r) => {
      r.game = createGame(r.playersUI.map((p) => p.name), seededRng(Date.now() % 2147483647));
      // spec 3.1/3.9: cada jogador começa com $10.000 (motor) + 1 cartão de riqueza
      for (const gp of [...r.game.players]) {
        r.game = drawWealthCard(r.game, gp.id).state;
      }
      r.started = true;
      r.turnIdx = 0;
      r.ledger = {};
      r.feed = [{
        id: `f-start-${Date.now()}`, color: r.playersUI[0]?.color ?? '', ts: Date.now(),
        text: `A partida começou! Vez de ${r.playersUI[0]?.name}. Boa sorte!`,
      }];
      r.flags = {};
      r.bets = {};
      r.history = [];
    });
    goRoom();
  };

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* sem clipboard */ }
  };

  return (
    <div className="stack">
      <div className="card center stack" style={{ alignItems: 'center' }}>
        <p className="small">Código da sala</p>
        <p className="code-big">{room.code}</p>
        {qr && <img className="qr-img" src={qr} alt="QR para entrar na sala" />}
        <button className="btn" onClick={() => copy(joinUrl)}>{copied ? 'Link copiado!' : 'Copiar link para entrar'}</button>
        <button className="btn btn-ghost" onClick={() => copy(tvUrl)}>Copiar link da TV</button>
        <p className="small">Na mesma rede local ou pela internet (modo local: aparelhos na mesma rede/abrir como telas deste navegador).</p>
      </div>

      <div className="card stack">
        <div className="row-between">
          <h3 style={{ margin: 0 }}>Jogadores ({room.playersUI.length}/8)</h3>
          {isHost && !remoteLobby && room.playersUI.length < 8 && (
            <button className="btn" style={{ minHeight: 44 }} onClick={addPlayer}>+ Jogador</button>
          )}
        </div>
        {room.playersUI.map((p, i) => (
          <div key={i} className="row-between">
            <span className="row">
              <span className="dot" style={{ background: colorOf(p.color).hex }} />
              <span className="pin-dot pin-azul" style={{ background: p.pin === 'azul' ? '#29b6f6' : '#f48fb1' }} />
              {i === room.hostIdx && <span className="chip">anfitrião</span>}
              {isHost && !remoteLobby && i !== room.hostIdx ? (
                <input className="input" style={{ minHeight: 44, padding: '8px 10px', width: 150 }}
                  value={p.name} maxLength={24} aria-label={`Nome do jogador ${i + 1}`}
                  onChange={(e) => mutate((r) => { r.playersUI[i].name = e.target.value; })} />
              ) : (
                <b>{p.name}</b>
              )}
            </span>
            {isHost && !remoteLobby && room.playersUI.length > 2 && (
              <button className="btn btn-ghost" style={{ minHeight: 44 }} aria-label={`Remover ${p.name}`}
                onClick={() => mutate((r) => { r.playersUI.splice(i, 1); if (r.hostIdx >= i) r.hostIdx = Math.max(0, r.hostIdx - 1); })}>
                Remover
              </button>
            )}
          </div>
        ))}
        <p className="small">{remoteLobby
          ? 'Cada pessoa entra no seu próprio celular com o código/QR — a lista atualiza sozinha. A ordem é a de entrada.'
          : 'A ordem de jogo é a da lista (quem senta à esquerda joga em seguida). Para mudar, renomeie/remova e adicione de novo.'}</p>
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Opções da sala</h3>
        <label className="small">Roleta</label>
        <div className="btn-row">
          <button className={`btn ${room.opts.roulette === 'app' ? 'btn-primary' : ''}`} disabled={!isHost}
            onClick={() => mutate((r) => { r.opts.roulette = 'app'; })}>No app</button>
          <button className={`btn ${room.opts.roulette === 'plastico' ? 'btn-primary' : ''}`} disabled={!isHost}
            onClick={() => mutate((r) => { r.opts.roulette = 'plastico'; })}>De plástico (digitar)</button>
        </div>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={room.opts.bets} disabled={!isHost}
            onChange={(e) => mutate((r) => { r.opts.bets = e.target.checked; })} />
          <span><b>Apostas na roleta</b> <span className="small">(ligadas por padrão)</span></span>
        </label>
      </div>

      {isHost ? (
        <button className="btn btn-primary btn-big" disabled={room.playersUI.length < 2}
          onClick={start}>
          Começar ({room.playersUI.length} jogadores)
        </button>
      ) : (
        <p className="small center">Aguardando o anfitrião começar…</p>
      )}
      {isHost && room.playersUI.length < 2 && <p className="small center">Precisa de pelo menos 2 jogadores.</p>}
    </div>
  );
}
