import { useEffect, useState } from 'react';
import { BOARD_BY_ID } from '../game/board';
import { TvMap } from '../components/TvMap';
import { SPACE_COLORS, colorOf } from '../lib/format';
import { loadRoom, subscribeRoom, type Room } from '../store';
import { supabase, supabaseConfigured } from '../lib/supabaseClient';

export function Tv({ code }: { code: string }) {
  const [room, setRoom] = useState<Room | null>(() => loadRoom(code));
  const [spin, setSpin] = useState<number | null>(null);

  useEffect(() => {
    // No modo online quem manda é a RPC (abaixo); o polling local sobrescreveria
    // o estado remoto com o localStorage vazio desta tela a cada 1,5s.
    if (supabaseConfigured) return;
    const unsub = subscribeRoom(code, () => setRoom(loadRoom(code)));
    const iv = setInterval(() => setRoom(loadRoom(code)), 1500);
    return () => { unsub(); clearInterval(iv); };
  }, [code]);

  // Online: a TV lê só a projeção pública via RPC (sem login, sem saldos).
  useEffect(() => {
    if (!supabaseConfigured || !supabase) return;
    const client = supabase;
    let alive = true;
    const fetchTv = async () => {
      const { data } = await client.rpc('obter_estado_tv', { p_codigo: code });
      const dados = (data as { sala?: { dados?: { room?: Room } } } | null)?.sala?.dados;
      if (alive && dados?.room) setRoom(dados.room);
    };
    void fetchTv();
    const iv = setInterval(() => { void fetchTv(); }, 2500);
    return () => { alive = false; clearInterval(iv); };
  }, [code]);

  useEffect(() => {
    if (!room?.feed[0]?.text.includes('giro')) return;
    const m = room.feed[0].text.match(/giro (\d+)/i);
    if (m) setSpin(Number(m[1]));
  }, [room?.feed]);

  if (!room) {
    return (
      <div className="tv-root">
        <div className="tv-head"><span className="tv-title">Sala {code}</span></div>
        <p style={{ padding: '0 22px' }}>Aguardando a partida começar neste aparelho… Abra a sala no celular do anfitrião e comece.</p>
      </div>
    );
  }

  const game = room.game;
  const turnP = game?.players[room.turnIdx];
  const turnUi = turnP ? room.playersUI[game!.players.indexOf(turnP)] : undefined;
  const space = turnP ? BOARD_BY_ID.get(turnP.pos) : undefined;

  return (
    <div className="tv-root">
      <div className="tv-head">
        <span className="tv-title">Jogo da Vida · Sala {room.code}</span>
        <span className="legend">
          {Object.entries({ verde: 'Pagamento', amarelo: 'Vingança', cinza: 'Seguros', azul: 'Ações', roxo: 'Família', laranja: 'Profissões/Juízo', bege: 'Comum' }).map(([k, label]) => (
            <span key={k}><i style={{ background: SPACE_COLORS[k] }} />{label}</span>
          ))}
        </span>
      </div>
      <div className="tv-body">
        <div className="tv-map">
          {game ? <TvMap room={room} focusId={turnP?.pos} /> : (
            <div style={{ padding: 24 }}>No lobby — jogadores: {room.playersUI.map((p) => p.name).join(', ')}</div>
          )}
        </div>
        <div className="tv-side">
          <div className="tv-card">
            <p className="small" style={{ color: '#9fd8b4' }}>É a vez de</p>
            <p style={{ fontSize: 30, fontWeight: 900, margin: '4px 0' }}>
              <span className="dot" style={{ background: colorOf(turnUi?.color ?? '').hex, display: 'inline-block', width: 22, height: 22, verticalAlign: 'middle', marginRight: 10 }} />
              {turnP?.nome ?? '—'}
            </p>
            {spin && <p className="small" style={{ color: '#d9f5e3' }}>Girou: <b style={{ fontSize: 22 }}>{spin}</b></p>}
            {room.finished && <p style={{ fontWeight: 800 }}>{room.winnerText}</p>}
          </div>
          {space && (
            <div className="tv-card">
              <p className="small" style={{ color: '#9fd8b4' }}>Casa {space.id}{space.pare ? ' · PARE' : ''}</p>
              <p className="tv-space">{space.texto}</p>
            </div>
          )}
          <div className="tv-card" style={{ flex: 1, minHeight: 0 }}>
            <p className="small" style={{ color: '#9fd8b4', marginBottom: 8 }}>Acontecendo na mesa</p>
            <div className="tv-feed">
              {room.feed.slice(0, 7).map((f) => <span key={f.id}>{f.text}</span>)}
              {room.feed.length === 0 && <span>Aguardando o primeiro giro…</span>}
            </div>
          </div>
          <div className="tv-card" style={{ fontSize: 14 }}>
            {game?.players.map((p, i) => (
              <div key={p.id} className="row-between" style={{ padding: '4px 0', borderBottom: '1px solid #2b5c3e' }}>
                <span><span className="dot" style={{ background: colorOf(room.playersUI[i]?.color ?? '').hex, display: 'inline-block', marginRight: 8 }} />{p.nome}</span>
                <span>{p.pos} · {p.profissao?.nome ?? '—'}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
