import { BOARD_BY_ID } from '../game/board';
import { colorOf } from '../lib/format';
import type { Room } from '../store';

export function Players({ room }: { room: Room }) {
  const game = room.game!;
  return (
    <div className="stack">
      <div className="card stack">
        <h3 style={{ margin: 0 }}>Jogadores na mesa <span className="small">(sem saldos — segredo até o final)</span></h3>
        <p className="small">Bolinha colorida = cor do carro · bolinha azul/rosa = pino (cônjuge/filhos) · “vez dele(a)” = quem joga agora.</p>
        {game.players.map((p, i) => {
          const ui = room.playersUI[i];
          const sp = BOARD_BY_ID.get(p.pos);
          return (
            <div key={p.id} className="kv" style={{ alignItems: 'center' }}>
              <span className="row" style={{ gap: 8 }}>
                <span className="dot" style={{ background: colorOf(ui?.color ?? '').hex }} />
                <span className="pin-dot" style={{ background: ui?.pin === 'rosa' ? '#f48fb1' : '#29b6f6' }} />
                <b>{p.nome}</b>
                {i === room.turnIdx && p.status === 'jogando' && <span className="chip">vez dele(a)</span>}
              </span>
              <span className="small" style={{ textAlign: 'right' }}>
                {p.pos} · {p.profissao?.nome ?? 'sem profissão'} · {p.filhos} filho(s)<br />
                <span style={{ color: '#5d7263' }}>{sp?.texto ?? ''}</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Feed({ room }: { room: Room }) {
  return (
    <div className="card">
      <h3 style={{ margin: '0 0 8px' }}>O que aconteceu na mesa</h3>
      {room.feed.length === 0 && <p className="small">Nada ainda. O primeiro giro vem aí…</p>}
      {room.feed.map((f) => (
        <div key={f.id} className="feed-item">
          <span className="dot" style={{ background: f.color || '#999', marginTop: 4 }} />
          <span style={{ fontSize: 15 }}>{f.text}</span>
        </div>
      ))}
    </div>
  );
}
