import { BOARD } from '../game/board';
import { colorOf, SPACE_COLORS } from '../lib/format';
import type { Room } from '../store';

// Layout serpentina pensado para leitura na TV: cada segmento em fileiras próprias,
// com as rotas alternativas (F, B, X) logo abaixo da rota principal.

const CELL_W = 64, CELL_H = 46, GAP = 6;
const byId = new Map(BOARD.map((s) => [s.id, s]));

function layout(): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>();
  const groups: string[][] = [
    ['S0', 'S1'],
    ['N1', 'N2', 'N3', 'N4'],
    ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'],
    ...seqRows('T', 1, 35, 18),
    seqIds('A', 1, 6), seqIds('B', 1, 7),
    ...seqRows('U', 1, 30, 15),
    seqIds('X', 1, 4),
    ...seqRows('U', 31, 85, 15),
    ['M1', 'M2', 'M3', 'M4'],
  ];
  groups.forEach((row, ry) => {
    const dir = ry % 2 === 0 ? 1 : -1;
    const ordered = dir === 1 ? row : [...row].reverse();
    ordered.forEach((id, i) => {
      pos.set(id, { x: GAP + i * (CELL_W + GAP), y: GAP + ry * (CELL_H + GAP) });
    });
  });
  return pos;
}
function seqIds(prefix: string, from: number, to: number): string[] {
  const ids: string[] = [];
  for (let i = from; i <= to; i++) ids.push(`${prefix}${i}`);
  return ids;
}
function seqRows(prefix: string, from: number, to: number, perRow: number): string[][] {
  const ids = seqIds(prefix, from, to);
  const rows: string[][] = [];
  for (let i = 0; i < ids.length; i += perRow) rows.push(ids.slice(i, i + perRow));
  return rows;
}

export function TvMap({ room, focusId }: { room: Room; focusId?: string | null }) {
  const pos = layout();
  const maxX = Math.max(...[...pos.values()].map((p) => p.x)) + CELL_W + GAP;
  const maxY = Math.max(...[...pos.values()].map((p) => p.y)) + CELL_H + GAP;
  const playersAt = new Map<string, number[]>();
  room.game?.players.forEach((p, i) => {
    const arr = playersAt.get(p.pos) ?? [];
    arr.push(i);
    playersAt.set(p.pos, arr);
  });
  const focus = focusId ? pos.get(focusId) : undefined;
  // Mapa inteiro sempre visível (sem câmera): nada fica cortado nem pino some.
  // A casa da vez segue destacada com contorno branco.
  void focus;
  const vbW = maxX, vbH = maxY;
  const vbX = 0, vbY = 0;

  return (
    <svg viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`} style={{ width: '100%', height: '100%', display: 'block' }} role="img" aria-label="Mapa da partida">
      {BOARD.map((s) => {
        const p = pos.get(s.id);
        if (!p) return null;
        const here = playersAt.get(s.id) ?? [];
        const isFocus = focusId === s.id;
        return (
          <g key={s.id}>
            <rect
              x={p.x} y={p.y} width={CELL_W} height={CELL_H} rx={8}
              fill={SPACE_COLORS[s.cor] ?? '#e8dcc3'}
              stroke={isFocus ? '#ffffff' : 'rgba(0,0,0,.45)'}
              strokeWidth={isFocus ? 4 : 1.5}
            />
            <text x={p.x + 5} y={p.y + 16} fontSize={12} fontWeight={800} fill="#17301f">{s.id}</text>
            {s.pare && (
              <text x={p.x + CELL_W - 5} y={p.y + 16} fontSize={11} fontWeight={900} fill="#b71c1c" textAnchor="end">PARE</text>
            )}
            {here.map((pi, k) => {
              const ui = room.playersUI[pi];
              const gp = room.game?.players[pi];
              const cx = p.x + 14 + (k % 3) * 20;
              const cy = p.y + 33 + Math.floor(k / 3) * 20;
              return (
                <g key={pi}>
                  <circle cx={cx} cy={cy} r={11} fill={ui ? colorOf(ui.color).hex : '#888'} stroke="#ffffff" strokeWidth={3} />
                  <text x={cx} y={cy + 4} fontSize={11} fontWeight={900} fill="#ffffff" textAnchor="middle">
                    {(gp?.nome ?? ui?.name ?? '?').slice(0, 1).toUpperCase()}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

