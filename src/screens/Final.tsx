import { fmt } from '../lib/format';
import { colorOf } from '../lib/format';
import type { Room } from '../store';

interface FinalRow {
  name: string;
  colorHex: string;
  money: number;
  stock: number;
  life: number;
  notesDebt: number;
  total: number;
  status: string;
  children: number;
  gained: number;
  paid: number;
}

export function finalRows(room: Room): FinalRow[] {
  const game = room.game!;
  return game.players.map((p, i) => {
    const entries = room.ledger[p.id] ?? [];
    const gained = entries.filter((e) => e.delta > 0).reduce((s, e) => s + e.delta, 0);
    const paid = -entries.filter((e) => e.delta < 0).reduce((s, e) => s + e.delta, 0);
    const stock = p.acoes > 0 ? 120000 : 0;
    const life = p.seguros.vida ? 8000 : 0;
    const notesDebt = p.notas.length * 25000;
    return {
      name: p.nome,
      colorHex: colorOf(room.playersUI[i]?.color ?? '').hex,
      money: p.money,
      stock, life, notesDebt,
      total: p.money + stock + life - notesDebt,
      status: p.status,
      children: p.filhos,
      gained, paid,
    };
  }).sort((a, b) => b.total - a.total);
}

export function Final({ room, onRestart }: { room: Room; onRestart: () => void }) {
  const rows = finalRows(room);
  const magnata = rows.find((r) => r.status === 'magnata');
  const mostGained = [...rows].sort((a, b) => b.gained - a.gained)[0];
  const mostPaid = [...rows].sort((a, b) => b.paid - a.paid)[0];
  const mostKids = [...rows].sort((a, b) => b.children - a.children)[0];
  const maxTotal = rows[0]?.total;
  const winners = magnata ? [magnata] : rows.filter((r) => r.total === maxTotal);

  return (
    <div className="stack">
      <div className="card center stack" style={{ alignItems: 'center' }}>
        <h2 style={{ margin: 0 }}>{room.winnerText ?? 'Fim de jogo!'}</h2>
        <p><b>{winners.map((w) => w.name).join(' e ')}</b>{winners.length > 1 ? ' venceram juntos!' : ' venceu!'}</p>
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Contagem final (saldos revelados só agora)</h3>
        {rows.map((r, i) => (
          <div key={r.name + i} className="stack" style={{ gap: 2, padding: '8px 0', borderBottom: '1px solid #e6efe2' }}>
            <div className="row-between">
              <b><span className="dot" style={{ background: r.colorHex, display: 'inline-block', marginRight: 8 }} />{i + 1}. {r.name}</b>
              <b className="big-num" style={{ fontSize: 20 }}>{fmt(r.total)}</b>
            </div>
            <p className="small">
              dinheiro {fmt(r.money)}{r.stock ? ` · ação ${fmt(r.stock)}` : ''}{r.life ? ` · seguro de vida ${fmt(r.life)}` : ''}
              {r.notesDebt ? ` · menos promissórias -${fmt(r.notesDebt)}` : ''} · {r.status}
            </p>
          </div>
        ))}
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Curiosidades</h3>
        {mostGained && <div className="kv"><span>Quem mais ganhou</span><b>{mostGained.name} ({fmt(mostGained.gained)})</b></div>}
        {mostPaid && <div className="kv"><span>Quem mais pagou</span><b>{mostPaid.name} ({fmt(mostPaid.paid)})</b></div>}
        {mostKids && <div className="kv"><span>Mais filhos</span><b>{mostKids.name} ({mostKids.children})</b></div>}
      </div>

      <button className="btn btn-primary btn-big" onClick={onRestart}>Jogar de novo (mesma sala)</button>
    </div>
  );
}
