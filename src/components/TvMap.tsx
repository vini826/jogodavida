import { BOARD } from '../game/board';
import { colorOf, SPACE_COLORS } from '../lib/format';
import type { Room } from '../store';

// Mapa da TV no espírito do tabuleiro físico: fundo verde de grama, estrada de
// areia por fileira, casas com volume (sombra + brilho), conectores nas
// bifurcações e carrinhos como peças. Layout em fileiras serpenteantes com
// colunas pensadas para as junções ficarem próximas (N4/F12→T1, T35→A1/B1,
// A6/B7→U1, U23→U24/X1, X4/U30→U31, U85→M1).

const CELL_W = 58, CELL_H = 40, STEP_X = 66, STEP_Y = 54, OX = 12, OY = 22;

export interface Pt { x: number; y: number }

function seq(prefix: string, from: number, to: number): string[] {
  const ids: string[] = [];
  for (let i = from; i <= to; i++) ids.push(`${prefix}${i}`);
  return ids;
}

interface RowDef { ids: string[]; col: number; dir: 1 | -1; label?: string }

const ROWS: RowDef[] = [
  { ids: ['S0', 'S1'], col: 0, dir: 1, label: 'Saída' },
  { ids: seq('N', 1, 4), col: 2, dir: 1, label: 'Negócios' },
  { ids: seq('F', 1, 12), col: 1, dir: 1, label: 'Faculdade' },
  { ids: seq('T', 1, 18), col: 5, dir: 1 },
  { ids: seq('T', 19, 35), col: 22, dir: -1 },
  { ids: seq('A', 1, 6), col: 6, dir: 1, label: 'Rota A' },
  { ids: seq('B', 1, 7), col: 6, dir: 1, label: 'Rota B' },
  { ids: seq('U', 1, 15), col: 12, dir: 1 },
  { ids: seq('U', 16, 23), col: 26, dir: -1 },
  { ids: seq('U', 24, 30), col: 19, dir: 1, label: 'Caminho longo' },
  { ids: seq('X', 1, 4), col: 19, dir: 1, label: 'Atalho do IMPEDIDO' },
  { ids: seq('U', 31, 46), col: 24, dir: -1 },
  { ids: seq('U', 47, 62), col: 9, dir: 1 },
  { ids: seq('U', 63, 74), col: 24, dir: -1 },
  { ids: seq('U', 75, 85), col: 13, dir: 1 },
  { ids: ['M1', 'M2', 'M3', 'M4'], col: 23, dir: 1, label: 'Milionário' },
];

const POS = new Map<string, Pt>();
const ROW_RECTS: Array<{ x: number; y: number; w: number }> = [];
ROWS.forEach((row, ry) => {
  const y = OY + ry * STEP_Y;
  row.ids.forEach((id, i) => {
    const col = row.dir === 1 ? row.col + i : row.col - i;
    POS.set(id, { x: OX + col * STEP_X, y });
  });
  const first = POS.get(row.ids[0])!;
  const last = POS.get(row.ids[row.ids.length - 1])!;
  ROW_RECTS.push({ x: Math.min(first.x, last.x) - 7, y: y - 6, w: Math.abs(last.x - first.x) + CELL_W + 14 });
});

export const MAP_W = OX + 26 * STEP_X + CELL_W + OX + 8;
export const MAP_H = OY + (ROWS.length - 1) * STEP_Y + CELL_H + OY + 4;

export function cellCenter(id: string): Pt | null {
  const p = POS.get(id);
  return p ? { x: p.x + CELL_W / 2, y: p.y + CELL_H / 2 } : null;
}

const CONNECTORS: Array<[string, string]> = [
  ['S1', 'N1'], ['S1', 'F1'], ['N4', 'T1'], ['F12', 'T1'],
  ['T35', 'A1'], ['T35', 'B1'], ['A6', 'U1'], ['B7', 'U1'],
  ['U23', 'U24'], ['U23', 'X1'], ['U30', 'U31'], ['X4', 'U31'], ['U85', 'M1'],
];

export interface AnimToken { idx: number; x: number; y: number }

function CarToken({ x, y, color, letter, scale = 1, bob = false }: { x: number; y: number; color: string; letter: string; scale?: number; bob?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <g className={bob ? 'tv-token-bob' : undefined}>
      <ellipse cx={0} cy={14} rx={19} ry={5.5} fill="rgba(0,0,0,.4)" />
      <rect x={-19} y={-8} width={38} height={19} rx={9} fill={color} stroke="#ffffff" strokeWidth={2.5} />
      <rect x={-9} y={-14} width={18} height={11} rx={5} fill={color} stroke="#ffffff" strokeWidth={2} />
      <rect x={-5} y={-11} width={10} height={6} rx={2.5} fill="#dff3ff" opacity={0.9} />
      <circle cx={-11} cy={11} r={4.6} fill="#1c1c1c" stroke="#ffffff" strokeWidth={1.4} />
      <circle cx={11} cy={11} r={4.6} fill="#1c1c1c" stroke="#ffffff" strokeWidth={1.4} />
      <circle cx={16} cy={-13} r={9} fill="#17301f" stroke="#ffffff" strokeWidth={2} />
      <text x={16} y={-9} fontSize={11} fontWeight={900} fill="#ffffff" textAnchor="middle">{letter}</text>
      </g>
    </g>
  );
}

export function TvMap({ room, focusId, anim, viewBox }: { room: Room; focusId?: string | null; anim?: AnimToken | null; viewBox?: string }) {
  const playersAt = new Map<string, number[]>();
  room.game?.players.forEach((p, i) => {
    const arr = playersAt.get(p.pos) ?? [];
    arr.push(i);
    playersAt.set(p.pos, arr);
  });

  return (
    <svg viewBox={viewBox ?? `0 0 ${MAP_W} ${MAP_H}`} style={{ width: '100%', height: '100%', display: 'block' }} role="img" aria-label="Mapa da partida">
      <defs>
        <linearGradient id="tv-grass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#20603a" />
          <stop offset="100%" stopColor="#0d2a1a" />
        </linearGradient>
      </defs>
      <rect x={-900} y={-900} width={MAP_W + 1800} height={MAP_H + 1800} fill="url(#tv-grass)" />
      <ellipse cx={MAP_W - 190} cy={150} rx={150} ry={62} fill="#2f6fb3" opacity={0.5} />
      <ellipse cx={MAP_W - 230} cy={138} rx={86} ry={34} fill="#57a7dd" opacity={0.45} />
      <ellipse cx={120} cy={MAP_H - 90} rx={170} ry={56} fill="#c9a86a" opacity={0.28} />
      <circle cx={MAP_W - 90} cy={MAP_H - 120} r={26} fill="#2f6fb3" opacity={0.4} />

      {CONNECTORS.map(([a, b]) => {
        const pa = cellCenter(a), pb = cellCenter(b);
        if (!pa || !pb) return null;
        const midY = (pa.y + pb.y) / 2;
        const pts = `${pa.x},${pa.y} ${pa.x},${midY} ${pb.x},${midY} ${pb.x},${pb.y}`;
        const key = `${a}-${b}`;
        return (
          <g key={key}>
            <polyline points={pts} fill="none" stroke="#7a5c2e" strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" opacity={0.55} />
            <polyline points={pts} fill="none" stroke="#f5eeda" strokeWidth={2.5} strokeDasharray="7 6" strokeLinecap="round" opacity={0.85} />
          </g>
        );
      })}

      {ROW_RECTS.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={CELL_H + 12} rx={14} fill="#dcc79d" opacity={0.92} />
      ))}

      {BOARD.map((s) => {
        const p = POS.get(s.id);
        if (!p) return null;
        const here = playersAt.get(s.id) ?? [];
        const isFocus = focusId === s.id;
        const c = cellCenter(s.id)!;
        return (
          <g key={s.id}>
            <rect x={p.x} y={p.y + 4} width={CELL_W} height={CELL_H} rx={9} fill="rgba(0,0,0,.38)" />
            <rect
              x={p.x} y={p.y} width={CELL_W} height={CELL_H} rx={9}
              fill={SPACE_COLORS[s.cor] ?? '#e8dcc3'}
              stroke={isFocus ? '#ffffff' : 'rgba(23,32,15,.55)'}
              strokeWidth={isFocus ? 3 : 1.5}
            />
            <rect x={p.x + 3} y={p.y + 2.5} width={CELL_W - 6} height={7} rx={3.5} fill="#ffffff" opacity={0.28} />
            <text x={p.x + 6} y={p.y + 18} fontSize={12.5} fontWeight={800} fill="#17301f">{s.id}</text>
            {s.pare && (
              <text x={p.x + CELL_W - 5} y={p.y + 18} fontSize={11} fontWeight={900} fill="#b71c1c" textAnchor="end">PARE</text>
            )}
            {s.id === 'M4' && (
              <text x={p.x + CELL_W - 7} y={p.y + 33} fontSize={15} fontWeight={900} fill="#7a4d00" textAnchor="end">★</text>
            )}
            {isFocus && (
              <>
                <rect className="tv-focus-ring" x={p.x - 4} y={p.y - 4} width={CELL_W + 8} height={CELL_H + 8} rx={13} fill="none" stroke="#ffffff" strokeWidth={3.5} />
                <rect className="tv-focus-ring tv-focus-ring-2" x={p.x - 4} y={p.y - 4} width={CELL_W + 8} height={CELL_H + 8} rx={13} fill="none" stroke="#ffd54f" strokeWidth={2} />
              </>
            )}
            {here.map((pi, k) => {
              if (anim && pi === anim.idx) return null;
              const ui = room.playersUI[pi];
              const gp = room.game?.players[pi];
              const dx = ((k % 3) - 1) * 19;
              const dy = k < 3 ? 3 : 17;
              return (
                <g key={pi}>
                  <CarToken
                    x={c.x + dx} y={c.y + dy}
                    color={ui ? colorOf(ui.color).hex : '#888'}
                    letter={(gp?.nome ?? ui?.name ?? '?').slice(0, 1).toUpperCase()}
                  />
                </g>
              );
            })}
          </g>
        );
      })}

      {ROWS.map((row, ry) => row.label ? (
        <text key={`lbl-${ry}`} x={POS.get(row.ids[0])!.x - 2} y={OY + ry * STEP_Y - 3} fontSize={12} fontWeight={900} fill="#fff7dd" style={{ paintOrder: 'stroke' }} stroke="rgba(10,40,22,.85)" strokeWidth={3.5}>
          {row.label}
        </text>
      ) : null)}

      {anim && (() => {
        const ui = room.playersUI[anim.idx];
        const gp = room.game?.players[anim.idx];
        return (
          <CarToken
            x={anim.x} y={anim.y}
            color={ui ? colorOf(ui.color).hex : '#888'}
            letter={(gp?.nome ?? ui?.name ?? '?').slice(0, 1).toUpperCase()}
            scale={1.3}
            bob
          />
        );
      })()}
    </svg>
  );
}
