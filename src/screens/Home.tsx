import { useState } from 'react';
import { PLAYER_COLORS, colorOf } from '../lib/format';
import {
  listRooms, loadRoom, makeCode, saveIdentity, saveRoom, uid,
  type Room, type UiPlayer,
} from '../store';
import {
  criarSalaRemota, entrarSalaRemota, supabaseConfigured,
} from '../supabaseSync';

export function newRoom(host: UiPlayer): Room {
  return {
    code: makeCode(), createdAt: Date.now(), hostIdx: 0,
    opts: { roulette: 'app', bets: true },
    playersUI: [host], started: false, game: null, turnIdx: 0,
    ledger: {}, feed: [], bets: {}, flags: {}, history: [], finished: false, winnerText: null,
  };
}

function PlayerForm({
  takenColors, onSubmit, submitLabel,
}: {
  takenColors: string[];
  onSubmit: (p: UiPlayer) => void;
  submitLabel: string;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(
    PLAYER_COLORS.find((c) => !takenColors.includes(c.id))?.id ?? PLAYER_COLORS[0].id,
  );
  const [pin, setPin] = useState<'azul' | 'rosa'>('azul');
  return (
    <div className="stack">
      <input className="input" placeholder="Seu nome" value={name} maxLength={24}
        onChange={(e) => setName(e.target.value)} aria-label="Seu nome" />
      <div className="color-grid" role="radiogroup" aria-label="Cor do carrinho">
        {PLAYER_COLORS.map((c) => {
          const taken = takenColors.includes(c.id) && c.id !== color;
          return (
            <button key={c.id} type="button" role="radio" aria-checked={color === c.id}
              className={`color-opt ${color === c.id ? 'sel' : ''} ${taken ? 'taken' : ''}`}
              onClick={() => { if (!taken) setColor(c.id); }}>
              <span className="dot" style={{ background: c.hex }} /> {c.nome}
            </button>
          );
        })}
      </div>
      <div className="row">
        <span className="small">Pino do carro:</span>
        <button type="button" className={`btn ${pin === 'azul' ? 'btn-primary' : ''}`} onClick={() => setPin('azul')}>
          <span className="pin-dot pin-azul" /> Azul
        </button>
        <button type="button" className={`btn ${pin === 'rosa' ? 'btn-primary' : ''}`} onClick={() => setPin('rosa')}>
          <span className="pin-dot pin-rosa" /> Rosa
        </button>
      </div>
      <button type="button" className="btn btn-primary btn-big" disabled={!name.trim()}
        onClick={() => onSubmit({ name: name.trim(), color, pin })}>
        {submitLabel}
      </button>
    </div>
  );
}

export function Home({ go, initialCode }: { go: (hash: string) => void; initialCode?: string }) {
  const [mode, setMode] = useState<'menu' | 'create' | 'join'>(initialCode ? 'join' : 'menu');
  const [code, setCode] = useState(initialCode ?? '');
  const [joinError, setJoinError] = useState('');
  const [joinRoom, setJoinRoom] = useState<Room | null>(null);
  const rooms = listRooms();

  const create = async (host: UiPlayer) => {
    const room = newRoom(host);
    if (supabaseConfigured) {
      try {
        const rem = await criarSalaRemota(host.name, host.color, room.code);
        room.salaId = rem.salaId;
        room.jogadorIds = [rem.jogadorId];
        saveRoom(room);
        saveIdentity({ code: rem.codigo, playerIdx: 0, isHost: true, deviceId: uid('dev'), salaId: rem.salaId, jogadorId: rem.jogadorId });
        go(`#/room/${rem.codigo}`);
        return;
      } catch (e) {
        setJoinError(`Não consegui criar a sala online: ${e instanceof Error ? e.message : 'erro'} — crie o projeto no Supabase (SUPABASE-SETUP.md) ou rode sem VITE_SUPABASE_*.`);
        return;
      }
    }
    saveRoom(room);
    saveIdentity({ code: room.code, playerIdx: 0, isHost: true, deviceId: uid('dev') });
    go(`#/room/${room.code}`);
  };

  const lookUp = async () => {
    const c = code.trim().toUpperCase();
    if (supabaseConfigured) {
      // No modo online a sala é conferida no servidor; o formulário de
      // nome/cor abaixo cria o assento via RPC entrar_sala.
      setJoinError(''); setJoinRoom({ code: c } as Room);
      return;
    }
    const room = loadRoom(c);
    if (!room) { setJoinError('Sala não encontrada neste aparelho. Confira o código.'); return; }
    if (room.started) { setJoinError('Esta partida já começou. Se você já joga, use Continuar e toque no seu nome.'); return; }
    setJoinError(''); setJoinRoom(room);
  };

  const join = async (p: UiPlayer) => {
    if (!joinRoom) return;
    if (supabaseConfigured) {
      try {
        const rem = await entrarSalaRemota(joinRoom.code, p.name, p.color);
        const room: Room = {
          ...newRoom(p), code: rem.codigo, salaId: rem.salaId,
          jogadorIds: [], playersUI: [p], hostIdx: -1,
        };
        saveRoom(room);
        saveIdentity({ code: rem.codigo, playerIdx: rem.ordem, isHost: false, deviceId: uid('dev'), salaId: rem.salaId, jogadorId: rem.jogadorId });
        go(`#/room/${rem.codigo}`);
        return;
      } catch (e) {
        setJoinError(`Não consegui entrar: ${e instanceof Error ? e.message : 'erro'}`);
        return;
      }
    }
    if (joinRoom.playersUI.length >= 8) { setJoinError('Sala cheia (máx. 8).'); return; }
    if (joinRoom.playersUI.some((x) => x.color === p.color)) { setJoinError('Cor já ocupada.'); return; }
    const idx = joinRoom.playersUI.length;
    joinRoom.playersUI.push(p);
    saveRoom(joinRoom);
    saveIdentity({ code: joinRoom.code, playerIdx: idx, isHost: false, deviceId: uid('dev') });
    go(`#/room/${joinRoom.code}`);
  };

  const continueAs = (room: Room, idx: number) => {
    saveIdentity({ code: room.code, playerIdx: idx, isHost: idx === room.hostIdx, deviceId: uid('dev') });
    go(`#/room/${room.code}`);
  };

  return (
    <div className="phone">
      <div className="topbar">
        <h1>Jogo da Vida</h1>
        <p className="sub">Banco, regras e TV no celular. O tabuleiro e os carrinhos ficam na mesa.</p>
      </div>
      <div className="main">
        {mode === 'menu' && (
          <>
            <button className="btn btn-primary btn-big" onClick={() => setMode('create')}>Criar partida</button>
            <button className="btn btn-big" onClick={() => setMode('join')}>Entrar com código</button>
            <button className="btn btn-ghost" style={{ alignSelf: 'center', minHeight: 44, fontSize: 15 }} onClick={() => go('#/board')}>Conferir tabuleiro (ferramenta do anfitrião)</button>
            <p className="small center">Sem cadastro, sem senha. 2 a 8 jogadores, cada um no seu celular.</p>
          </>
        )}

        {mode === 'create' && (
          <div className="card stack">
            <h2>Você é o anfitrião</h2>
            <p className="small">Diga seu nome e escolha a cor do seu carrinho. Depois é só compartilhar o código (ou o QR) da sala.</p>
            <PlayerForm takenColors={[]} onSubmit={create} submitLabel="Criar sala" />
            <button className="btn btn-ghost" onClick={() => setMode('menu')}>Voltar</button>
          </div>
        )}

        {mode === 'join' && !joinRoom && (
          <div className="card stack">
            <h2>Entrar na sala</h2>
            <p className="small">Digite o código de 5 letras que o anfitrião mostrar (ou aponte o QR).</p>
            <input className="input" placeholder="CÓDIGO" value={code} maxLength={6}
              style={{ textTransform: 'uppercase', letterSpacing: '.15em', textAlign: 'center', fontWeight: 800 }}
              onChange={(e) => setCode(e.target.value.toUpperCase())} aria-label="Código da sala" />
            {joinError && <p className="small" style={{ color: '#b71c1c' }}>{joinError}</p>}
            <button className="btn btn-primary btn-big" disabled={code.trim().length < 4} onClick={lookUp}>Continuar</button>
            <button className="btn btn-ghost" onClick={() => setMode('menu')}>Voltar</button>
          </div>
        )}

        {mode === 'join' && joinRoom && (
          <div className="card stack">
            <h2>Sala {joinRoom.code}</h2>
            <p className="small">{(joinRoom.playersUI?.length ?? 0) > 0
              ? `Quem já está: ${joinRoom.playersUI.map((p) => p.name).join(', ')}`
              : 'Sala online — escolha nome e cor do seu carrinho.'}</p>
            <PlayerForm
              takenColors={(joinRoom.playersUI ?? []).map((p) => p.color)}
              onSubmit={join} submitLabel="Entrar na sala"
            />
            {joinError && <p className="small" style={{ color: '#b71c1c' }}>{joinError}</p>}
          </div>
        )}

        {rooms.length > 0 && (
          <div className="card stack">
            <h2>Continuar partida</h2>
            {rooms.map((room) => (
              <div key={room.code} className="row-between">
                <div>
                  <b>Sala {room.code}</b>
                  <div className="small">
                    {room.playersUI.map((p) => p.name).join(', ')}
                    {room.finished ? ' · finalizada' : room.started ? ' · em andamento' : ' · no lobby'}
                  </div>
                </div>
                <div className="stack" style={{ gap: 6 }}>
                  {room.playersUI.map((p, i) => (
                    <button key={i} className="btn" style={{ minHeight: 44, padding: '8px 12px' }}
                      onClick={() => continueAs(room, i)}>
                      <span className="dot" style={{ background: colorOf(p.color).hex, display: 'inline-block', verticalAlign: 'middle', marginRight: 6 }} />
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
