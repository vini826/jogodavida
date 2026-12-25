import { BOARD_BY_ID } from '../game/board';
import { fmt, fmtSigned } from '../lib/format';
import type { Room } from '../store';

const CARD_LABEL: Record<string, string> = {
  dividindo_lucros: 'Dividindo os Lucros',
  dividendo_despesa: 'Dividindo a Despesa',
  isencao: 'Isenção',
};

export function Life({ room, meIdx }: { room: Room; meIdx: number }) {
  const game = room.game!;
  const me = game.players[meIdx];
  const ui = room.playersUI[meIdx];
  const entries = [...(room.ledger[me.id] ?? [])].reverse();
  const flags = room.flags[me.id];
  return (
    <div className="stack">
      <div className="card stack">
        <h2 style={{ margin: 0 }}>Minha vida — {me.nome}</h2>
        <div className="kv"><span>Profissão</span><b>{me.profissao ? `${me.profissao.nome} · ${fmt(me.profissao.salario)}` : 'ainda sem profissão'}</b></div>
        <div className="kv"><span>Casa no tabuleiro</span><b>{me.pos} — {BOARD_BY_ID.get(me.pos)?.texto ?? ''}</b></div>
        <div className="kv"><span>Filhos (pinos)</span><b>{me.filhos} filho(s){me.filhos > 4 ? ' — pinos: 4 no carro, resto com você' : ''}</b></div>
        <div className="kv"><span>Casado(a) (pino no carro)</span><b>{flags?.married ? 'sim' : 'não'}</b></div>
        <div className="kv"><span>Casa própria</span><b>{flags?.hasHouse ? 'sim' : 'não'}</b></div>
        <div className="kv"><span>Seguro de carro</span><b>{me.seguros.carro ? 'sim' : 'não'}</b></div>
        <div className="kv"><span>Seguro de vida</span><b>{me.seguros.vida ? 'sim (vale $8.000 no fim)' : 'não'}</b></div>
        <div className="kv"><span>Seguro de casa</span><b>{me.seguros.casa ? 'sim' : 'não'}</b></div>
        <div className="kv"><span>Ação</span><b>{me.acoes > 0 ? 'sim (vale $120.000 no fim)' : 'não'}</b></div>
        <div className="kv"><span>Promissórias</span><b>{me.notas.length} × $25.000 = {fmt(me.notas.length * 25000)}</b></div>
        <div className="kv"><span>Status</span><b>{me.status}</b></div>
        <p className="small">Cor {ui?.color} · pino {ui?.pin}. Seu saldo e seus cartões só aparecem aqui, para você.</p>
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Meus cartões de riqueza ({me.cartoes.length})</h3>
        {me.cartoes.length === 0 && <p className="small">Nenhum cartão agora. Parar exatamente num Dia do Pagamento dá +1.</p>}
        {me.cartoes.map((c) => (
          <div key={c.id} className="kv"><span>{CARD_LABEL[c.tipo] ?? c.tipo}</span><b>secreto</b></div>
        ))}
        <p className="small">Dividindo os Lucros: quando outro ganha $10.000+ numa casa, fica com metade. Dividindo a Despesa: quando você paga mais de $10.000 numa casa, outro paga metade. Isenção: cancela a cobrança contra você.</p>
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Extrato</h3>
        {entries.length === 0 && <p className="small">Nenhum lançamento ainda. Você começou com $10.000.</p>}
        {entries.map((e) => (
          <div key={e.id} className="ledger-item">
            <span>{e.label}</span>
            <span className={`amt ${e.delta >= 0 ? 'pos' : 'neg'}`}>{fmtSigned(e.delta)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
