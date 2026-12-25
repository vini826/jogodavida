import { useState } from 'react';
import { BOARD } from '../game/board';
import { SPACE_COLORS } from '../lib/format';

interface Override { texto?: string; prox?: string[]; dinV?: number; }
type Overrides = Record<string, Override>;

const KEY = 'jdv_board_overrides';
function loadOverrides(): Overrides {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Overrides; } catch { return {}; }
}
function saveOverrides(o: Overrides) {
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* sem storage */ }
}

const CROSS = ['T35 → A1/B1', 'A6 e B7 → U1', 'U23 → U24/X1', 'X4 e U30 → U31', 'U51 → U52', 'U59 → U60'];

export function BoardCheck() {
  const [overrides, setOverrides] = useState<Overrides>(loadOverrides);
  const [query, setQuery] = useState('__all__');

  const patched = BOARD.map((s) => {
    const o = overrides[s.id];
    const ef = s.ef.map((e) => (e.t === 'din' && o?.dinV !== undefined ? { ...e, v: o.dinV } : e));
    return { ...s, texto: o?.texto ?? s.texto, prox: o?.prox ?? s.prox, ef };
  });

  const shown = query === '__all__' ? patched : patched.filter((s) => s.id.startsWith(query.toUpperCase()));

  function setOverride(id: string, patch: Override) {
    const next = { ...overrides, [id]: { ...overrides[id], ...patch } };
    setOverrides(next);
    saveOverrides(next);
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(patched, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'board.json'; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="phone">
      <div className="topbar">
        <h1>Conferir tabuleiro</h1>
        <p className="sub">Casa por casa, para comparar com o papel. Correções ficam salvas neste aparelho e exportam um novo board.json.</p>
      </div>
      <div className="main main-wide">
        <button className="btn" onClick={() => { location.hash = '#/'; }}>← Voltar ao início</button>
        <div className="card stack">
          <h3 style={{ margin: 0 }}>Ligações para validar</h3>
          {CROSS.map((c) => <p key={c} className="small">• {c}</p>)}
          <div className="btn-row mt">
            <button className="btn btn-primary" onClick={exportJson}>Baixar board.json corrigido</button>
            <button className="btn" onClick={() => { setOverrides({}); saveOverrides({}); }}>Apagar correções</button>
          </div>
          <p className="small">{Object.keys(overrides).length} casa(s) com correção salva. Total: {BOARD.length} casas.</p>
        </div>

        <input className="input" placeholder="Filtrar por prefixo (S, N, F, T, A, B, U, X, M) ou casa (U59)"
          value={query === '__all__' ? '' : query}
          onChange={(e) => setQuery(e.target.value ? e.target.value.toUpperCase() : '__all__')} aria-label="Filtrar casas" />

        <div className="card" style={{ padding: 0 }}>
          {shown.map((s) => {
            const o = overrides[s.id];
            const din = s.ef.find((e) => e.t === 'din');
            return (
              <div key={s.id} className="bc-row">
                <div>
                  <div className="bc-swatch" style={{ background: SPACE_COLORS[s.cor] ?? '#e8dcc3' }}>{s.id}</div>
                  <p className="small center mt">{s.cor}{s.pare ? ' · PARE' : ''}{s.multi ? ' · multi' : ''}</p>
                </div>
                <div className="stack" style={{ gap: 6 }}>
                  <textarea className="input" rows={3} style={{ fontSize: 15 }} value={s.texto} aria-label={`Texto ${s.id}`}
                    onChange={(e) => setOverride(s.id, { texto: e.target.value })} />
                  <p className="small">Próximas: {s.prox.join(', ') || '—'}{s.ant ? ` · volta por: ${s.ant}` : ''}</p>
                  <input className="input" style={{ minHeight: 44 }} value={s.prox.join(',')} aria-label={`Próximas ${s.id}`}
                    onChange={(e) => setOverride(s.id, { prox: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                  {din && (
                    <label className="row small">Valor ($):{' '}
                      <input className="input" style={{ minHeight: 44, width: 140 }} inputMode="numeric"
                        value={din.v} aria-label={`Valor ${s.id}`}
                        onChange={(e) => setOverride(s.id, { dinV: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
                    </label>
                  )}
                  <p className="small">Efeitos: {s.ef.map((e) => e.t).join(', ') || 'nenhum (só passagem)'}{o ? ' · corrigido' : ''}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
