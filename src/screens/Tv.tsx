import { useEffect, useRef, useState } from 'react';
import { BOARD_BY_ID } from '../game/board';
import { TvMap, cellCenter, MAP_W, MAP_H, type AnimToken, type Pt } from '../components/TvMap';
import { ROULETTE_COLORS, SPACE_COLORS, colorOf } from '../lib/format';
import { loadRoom, subscribeRoom, type Room } from '../store';
import { supabase, supabaseConfigured } from '../lib/supabaseClient';

// A proporção da câmera é a do próprio mapa; o container (.tv-map) usa a
// mesma aspect-ratio no CSS, então nunca há corte nem faixa vazia.
const ASPECT = MAP_H / MAP_W;

interface Cam { x: number; y: number; w: number }

function camFor(cx: number, cy: number, w: number): Cam {
  const ww = Math.min(w, MAP_W);
  const hh = ww * ASPECT;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, Math.max(0, max)));
  return { x: clamp(cx - ww / 2, MAP_W - ww), y: clamp(cy - hh / 2, MAP_H - hh), w: ww };
}

const FULL_CAM: Cam = { x: 0, y: 0, w: MAP_W };

function buildWaypoints(pathIds: string[], fromPos: string): Pt[] {
  const pts: Pt[] = [];
  const push = (p: Pt | null) => {
    if (!p) return;
    const last = pts[pts.length - 1];
    if (last && last.x === p.x && last.y === p.y) return;
    if (last && last.x !== p.x && last.y !== p.y) pts.push({ x: last.x, y: p.y });
    pts.push(p);
  };
  push(cellCenter(fromPos));
  for (const id of pathIds) push(cellCenter(id));
  return pts;
}

type TvPhase = 'idle' | 'moving' | 'landed' | 'away';

export function Tv({ code }: { code: string }) {
  const [room, setRoom] = useState<Room | null>(() => loadRoom(code));
  const [cam, setCam] = useState<Cam>(FULL_CAM);
  const [anim, setAnim] = useState<AnimToken | null>(null);
  const [phase, setPhase] = useState<TvPhase>('idle');
  const camRef = useRef<Cam>(FULL_CAM);
  const rafRef = useRef<number | null>(null);
  const lastNarRef = useRef<string | null>(null);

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

  // Animação da rodada narrada: a câmera segue o carro casa a casa, pousa com
  // zoom na casa sorteada e depois abre de volta.
  useEffect(() => {
    const nar = room?.lastTurn;
    if (!nar || nar.id === lastNarRef.current) return;
    lastNarRef.current = nar.id;
    const game = room?.game;
    if (!game) return;
    const idx = game.players.findIndex((p) => p.id === nar.playerId);
    if (idx < 0) return;

    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const pts = buildWaypoints(nar.path, nar.fromPos);
    const landPt = nar.toPos ? cellCenter(nar.toPos) : null;
    if (reduced || pts.length < 2 || !landPt) {
      if (landPt) { const c = camFor(landPt.x, landPt.y, 1100); camRef.current = c; setCam(c); }
      setPhase('idle');
      return;
    }

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const segLens: number[] = [];
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      segLens.push(len);
      totalLen += len;
    }
    const moveMs = Math.min(3800, Math.max(1000, totalLen * 2.4));
    const segEnds: number[] = [];
    let acc = 0;
    for (const len of segLens) { acc += (len / Math.max(1, totalLen)) * moveMs; segEnds.push(acc); }
    const LANDED_HOLD_MS = 1900;
    const AWAY_HOLD_MS = 2800;
    const totalMs = moveMs + LANDED_HOLD_MS + AWAY_HOLD_MS;
    const start = performance.now();

    const ptAt = (t: number): Pt => {
      if (t <= 0) return pts[0];
      for (let i = 0; i < segEnds.length; i++) {
        if (t <= segEnds[i]) {
          const prevEnd = i === 0 ? 0 : segEnds[i - 1];
          const f = (t - prevEnd) / Math.max(1, segEnds[i] - prevEnd);
          return {
            x: pts[i].x + (pts[i + 1].x - pts[i].x) * f,
            y: pts[i].y + (pts[i + 1].y - pts[i].y) * f,
          };
        }
      }
      return pts[pts.length - 1];
    };

    const easeCam = (cur: Cam, target: Cam): Cam => ({
      x: cur.x + (target.x - cur.x) * 0.09,
      y: cur.y + (target.y - cur.y) * 0.09,
      w: cur.w + (target.w - cur.w) * 0.09,
    });

    setPhase('moving');
    const tick = (now: number) => {
      const t = now - start;
      let target: Cam;
      let isFinal = false;
      if (t < moveMs) {
        const pt = ptAt(t);
        setAnim({ idx, x: pt.x, y: pt.y });
        setPhase('moving');
        target = camFor(pt.x, pt.y, 580);
      } else if (t < moveMs + LANDED_HOLD_MS) {
        setAnim({ idx, x: landPt.x, y: landPt.y });
        setPhase('landed');
        target = camFor(landPt.x, landPt.y, 390);
      } else if (t < totalMs) {
        setAnim({ idx, x: landPt.x, y: landPt.y });
        setPhase('away');
        target = camFor(landPt.x, landPt.y, 1150);
      } else {
        setAnim(null);
        setPhase('idle');
        target = FULL_CAM;
        isFinal = true;
      }
      const next = easeCam(camRef.current, target);
      const settled = Math.abs(next.x - target.x) < 1 && Math.abs(next.y - target.y) < 1 && Math.abs(next.w - target.w) < 1;
      camRef.current = settled ? target : next;
      setCam(camRef.current);
      if (settled && isFinal) { rafRef.current = null; return; }
      if (t >= totalMs && settled) { rafRef.current = null; return; }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.lastTurn?.id]);

  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);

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
  const nar = room.lastTurn ?? null;
  const narSpace = nar?.toPos ? BOARD_BY_ID.get(nar.toPos) : undefined;
  const focusId = phase !== 'idle' && nar?.toPos ? nar.toPos : turnP?.pos;
  const spinning = phase === 'moving';
  const wheelBg = `conic-gradient(${Array.from({ length: 10 }, (_, i) => `${ROULETTE_COLORS[i + 1]} ${(i * 36)}deg ${((i + 1) * 36)}deg`).join(', ')})`;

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
          {game ? (
            <TvMap
              room={room}
              focusId={focusId}
              anim={anim}
              viewBox={`${cam.x} ${cam.y} ${cam.w} ${cam.w * ASPECT}`}
            />
          ) : (
            <div style={{ padding: 24 }}>No lobby — jogadores: {room.playersUI.map((p) => p.name).join(', ')}</div>
          )}
        </div>
        <div className="tv-side">
          {nar && (
            <div className="tv-card tv-nar-card" style={{ borderColor: nar.color }}>
              <div className="tv-nar-top">
                <div className={`tv-wheel${spinning ? ' is-spinning' : ''}`} aria-label={nar.roll ? `Girou ${nar.roll}` : 'Rodada'}>
                  <div className="tv-wheel-disc" style={{ background: wheelBg }} />
                  <div className="tv-wheel-center" style={{ background: nar.roll ? ROULETTE_COLORS[nar.roll] : '#2b5c3e' }}>{nar.roll ?? '–'}</div>
                </div>
                <div>
                  <p className="small" style={{ color: '#9fd8b4' }}>{spinning ? 'Girando e andando…' : 'Última rodada'}</p>
                  <p style={{ fontSize: 26, fontWeight: 900, margin: '2px 0' }}>
                    <span className="dot" style={{ background: nar.color, display: 'inline-block', width: 20, height: 20, verticalAlign: 'middle', marginRight: 8 }} />
                    {nar.name}
                  </p>
                  {nar.roll && <p className="small" style={{ color: '#d9f5e3' }}>Girou <b style={{ fontSize: 24, color: ROULETTE_COLORS[nar.roll] }}>{nar.roll}</b> · {nar.fromPos} → {nar.toPos}</p>}
                </div>
              </div>
              {narSpace && (
                <>
                  <p className="small" style={{ color: '#9fd8b4', marginTop: 8 }}>Parou em {narSpace.id}{narSpace.pare ? ' · PARE' : ''}</p>
                  <p className="tv-space" style={{ fontSize: 'clamp(18px, 1.8vw, 25px)' }}>{narSpace.texto}</p>
                </>
              )}
              <div className="tv-nar-lines">
                {nar.lines.slice(0, 4).map((l, i) => <p key={i} className="narr-line" style={{ animationDelay: `${0.3 + i * 0.45}s` }}>{l}</p>)}
              </div>
            </div>
          )}
          <div className="tv-card">
            <p className="small" style={{ color: '#9fd8b4' }}>É a vez de</p>
            <p style={{ fontSize: 30, fontWeight: 900, margin: '4px 0' }}>
              <span className="dot" style={{ background: colorOf(turnUi?.color ?? '').hex, display: 'inline-block', width: 22, height: 22, verticalAlign: 'middle', marginRight: 10 }} />
              {turnP?.nome ?? '—'}
            </p>
            {room.finished && <p style={{ fontWeight: 800 }}>{room.winnerText}</p>}
          </div>
          {space && phase === 'idle' && (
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
