import { useCallback, useEffect, useRef, useState } from 'react';
import { fmt } from './lib/format';
import { soundEnabled, setSoundEnabled } from './lib/sound';
import {
  loadIdentity, loadRoom, saveRoom, subscribeRoom, type Room,
} from './store';
import { BoardCheck } from './screens/BoardCheck';
import { Final } from './screens/Final';
import { GameScreen } from './screens/Game';
import { Host } from './screens/Host';
import { Home } from './screens/Home';
import { Life } from './screens/Life';
import { Lobby } from './screens/Lobby';
import { Feed, Players } from './screens/Players';
import { Tv } from './screens/Tv';
import { supabase } from './lib/supabaseClient';
import {
  buscarJogadores, buscarMeuPrivado, buscarPublico, corIdFromHex,
  enviarPedidoTurno, escutarPedidosTurno, publicarSala, supabaseConfigured,
} from './supabaseSync';
import { mergeRemoteRoom } from './sync';
import { runInteractiveTurn } from './turn';
import { commitTurnToRoom } from './commit';

function useHash(): string {
  const [hash, setHash] = useState(() => location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function go(hash: string) { location.hash = hash; }

type Tab = 'jogo' | 'vida' | 'jogadores' | 'feed' | 'host';

function RoomShell({ code }: { code: string }) {
  const identity = loadIdentity();
  const meIdx = identity && identity.code === code ? identity.playerIdx : 0;
  const [room, setRoom] = useState<Room | null>(() => loadRoom(code));
  const roomRef = useRef<Room | null>(room);
  const [tab, setTab] = useState<Tab>('jogo');
  const [controlsAll, setControlsAllState] = useState(() =>
    (() => { try { return localStorage.getItem('jdv_controls_all') === '1'; } catch { return false; } })());
  const [soundOn, setSoundOn] = useState(soundEnabled());

  const setControlsAll = useCallback((v: boolean) => {
    setControlsAllState(v);
    try { localStorage.setItem('jdv_controls_all', v ? '1' : '0'); } catch { /* sem storage */ }
  }, []);

  useEffect(() => {
    const unsub = subscribeRoom(code, () => {
      const fresh = loadRoom(code);
      roomRef.current = fresh;
      setRoom(fresh);
    });
    return unsub;
  }, [code]);

  const remote = supabaseConfigured && !!identity?.salaId && !!identity?.jogadorId;
  const syncVersaoRef = useRef<number | null>(null);
  const publishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refetchRemoto = useCallback(async () => {
    const salaId = identity?.salaId;
    if (!salaId || !identity?.jogadorId) return;
    const pub = await buscarPublico(salaId);
    if (!pub) return;
    syncVersaoRef.current = pub.versao;
    const priv = await buscarMeuPrivado(identity.jogadorId);
    const merged = mergeRemoteRoom(roomRef.current, pub.room, priv, meIdx, { authority: !!identity.isHost });
    roomRef.current = merged;
    setRoom(merged);
    saveRoom(merged);
  }, [identity?.salaId, identity?.jogadorId, meIdx]);

  const schedulePublish = useCallback((r: Room) => {
    if (!remote || !r.salaId) return;
    if (publishTimerRef.current) clearTimeout(publishTimerRef.current);
    publishTimerRef.current = setTimeout(() => {
      publicarSala(r, syncVersaoRef.current)
        .then((v) => { if (v !== null) syncVersaoRef.current = v; })
        .catch(() => { void refetchRemoto(); });
    }, 250);
  }, [remote, refetchRemoto]);

  const update = useCallback((fn: (r: Room) => void) => {
    const base = roomRef.current ?? loadRoom(code);
    if (!base) return;
    const r = structuredClone(base);
    fn(r);
    roomRef.current = r;
    setRoom(r);
    saveRoom(r);
    schedulePublish(r);
  }, [code, schedulePublish]);

  // Assinatura remota: projeção pública (salas.dados) + meu privado (RLS).
  useEffect(() => {
    if (!remote || !identity?.salaId || !supabase) return;
    const salaId = identity.salaId;
    void refetchRemoto();
    const ch = supabase
      .channel(`sala-db-${salaId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'salas', filter: `id=eq.${salaId}` }, () => { void refetchRemoto(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'jogadores', filter: `sala_id=eq.${salaId}` }, () => {
        void (async () => {
          const rows = await buscarJogadores(salaId);
          const cur = roomRef.current;
          if (!cur || cur.started || rows.length === 0) return;
          const rebuilt = rows.map((row, i) => ({
            name: row.nome,
            color: corIdFromHex(row.cor),
            pin: cur.playersUI[i]?.pin ?? cur.playersUI.find((p) => p.name === row.nome)?.pin ?? 'azul' as const,
          }));
          const next = { ...cur, playersUI: rebuilt, jogadorIds: rows.map((r) => r.id) };
          roomRef.current = next;
          setRoom(next);
          saveRoom(next);
        })();
      })
      .subscribe();
    return () => { void supabase?.removeChannel(ch); };
  }, [remote, identity?.salaId, refetchRemoto]);

  const isHostMe = room ? meIdx === room.hostIdx : false;

  // Anfitrião = autoridade do motor: executa pedidos de turno dos outros aparelhos.
  useEffect(() => {
    if (!remote || !isHostMe) return;
    return escutarPedidosTurno(code, (p) => {
      const r = roomRef.current;
      if (!r?.game || r.turnIdx !== p.deIdx) return;
      const pid = r.game.players[p.deIdx].id;
      const orig = structuredClone(r.game);
      const locked = Object.entries(r.bets).flatMap(([bpid, bets]) =>
        bpid === pid ? [] : bets.map((b) => ({ playerId: bpid, n: b.n, amount: b.amount })));
      const { result } = runInteractiveTurn(r.game, pid, p.roll, p.seed, new Map(Object.entries(p.answers)));
      update((rr) => {
        commitTurnToRoom(rr, {
          finalGame: result.state, events: result.events, origGame: orig,
          lockedBets: locked, roll: p.roll, turnPlayerId: pid, turnIdx: p.deIdx,
        });
      });
    });
  }, [remote, isHostMe, code, update]);

  useEffect(() => {
    if (!room?.started) return;
    let lock: WakeLockSentinel | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<WakeLockSentinel> } };
    nav.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => { /* sem Wake Lock */ });
    return () => { lock?.release().catch(() => { /* noop */ }); };
  }, [room?.started]);

  if (!room) {
    return (
      <div className="phone">
        <div className="main">
          <h1>Sala {code}</h1>
          <p className="small">Esta sala não existe neste aparelho. Volte e use Criar partida ou Continuar.</p>
          <button className="btn btn-primary" onClick={() => go('#/')}>Ir para o início</button>
        </div>
      </div>
    );
  }

  const isHost = meIdx === room.hostIdx;
  const game = room.game;
  const me = game?.players[meIdx];
  const turnName = game?.players[room.turnIdx]?.nome;

  if (!room.started || !game) {
    return (
      <div className="phone">
        <div className="topbar">
          <p className="sub">Sala {room.code} · lobby</p>
          <h1 style={{ fontSize: 22 }}>Jogo da Vida</h1>
        </div>
        <div className="main">
          <Lobby room={room} meIdx={meIdx} goRoom={() => setTab('jogo')} remoteLobby={remote} onMutate={(r) => schedulePublish(r)} />
        </div>
      </div>
    );
  }

  return (
    <div className="phone">
      <div className="topbar">
        <div className="row-between">
          <span className="sub">Sala {room.code} · {game.players[meIdx]?.nome}</span>
          <button className="btn" style={{ minHeight: 40, padding: '6px 12px', fontSize: 14 }}
            aria-label={soundOn ? 'Desligar som' : 'Ligar som'}
            onClick={() => { const v = !soundOn; setSoundOn(v); setSoundEnabled(v); }}>
            Som {soundOn ? 'ligado' : 'desligado'}
          </button>
        </div>
        <div className="balance">{fmt(me?.money ?? 0)}</div>
        <p className="sub">{controlsAll ? `modo 1 aparelho: todos veem esta tela (saldo de ${me?.nome ?? ''})` : 'seu saldo (só você vê)'} · vez de {turnName}{room.finished ? ' · partida finalizada' : ''}</p>
      </div>

      <div className="main">
        {room.finished ? (
          <Final room={room} onRestart={() => update((r) => {
            r.started = false; r.game = null; r.finished = false; r.winnerText = null;
            r.turnIdx = 0; r.ledger = {}; r.feed = []; r.bets = {}; r.flags = {}; r.history = [];
          })} />
        ) : tab === 'jogo' ? (
          <GameScreen
            room={room} meIdx={meIdx}
            controlsAll={controlsAll && (!remote || isHost)}
            update={update}
            remotePedido={remote && !isHost && !controlsAll
              ? (p) => { void enviarPedidoTurno(code, p); }
              : undefined}
          />
        ) : tab === 'vida' ? (
          <Life room={room} meIdx={meIdx} />
        ) : tab === 'jogadores' ? (
          <Players room={room} />
        ) : tab === 'feed' ? (
          <Feed room={room} />
        ) : (
          <Host room={room} update={update} controlsAll={controlsAll} setControlsAll={setControlsAll} />
        )}
      </div>

      <nav className="tabbar" aria-label="Abas">
        <button className={`tab ${tab === 'jogo' && !room.finished ? 'active' : ''}`} onClick={() => setTab('jogo')}>Jogo</button>
        <button className={`tab ${tab === 'vida' ? 'active' : ''}`} onClick={() => setTab('vida')}>Minha vida</button>
        <button className={`tab ${tab === 'jogadores' ? 'active' : ''}`} onClick={() => setTab('jogadores')}>Jogadores</button>
        <button className={`tab ${tab === 'feed' ? 'active' : ''}`} onClick={() => setTab('feed')}>Feed</button>
        {(isHost || controlsAll) && (
          <button className={`tab ${tab === 'host' ? 'active' : ''}`} onClick={() => setTab('host')}>Anfitrião</button>
        )}
      </nav>
    </div>
  );
}

export default function App() {
  const hash = useHash();
  const roomMatch = hash.match(/^#\/room\/([A-Z0-9]+)/i);
  const tvMatch = hash.match(/^#\/tv\/([A-Z0-9]+)/i);
  const joinMatch = hash.match(/^#\/j\/([A-Z0-9]+)/i);

  if (tvMatch) return <Tv code={tvMatch[1].toUpperCase()} />;
  if (roomMatch) return <RoomShell code={roomMatch[1].toUpperCase()} />;
  if (hash === '#/board') return <BoardCheck />;
  return <Home go={go} initialCode={joinMatch?.[1]?.toUpperCase()} />;
}

