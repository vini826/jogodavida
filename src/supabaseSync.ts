import { supabase, supabaseConfigured } from './lib/supabaseClient';
import { PLAYER_COLORS, colorOf } from './lib/format';
import type { PrivadoSync } from './sync';
import { splitRoomForSync } from './sync';
import type { Room } from './store';

export { supabaseConfigured };

export async function ensureAnonSession(): Promise<string> {
  if (!supabase) throw new Error('Supabase não configurado (VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY).');
  const { data } = await supabase.auth.getSession();
  if (data.session?.user?.id) return data.session.user.id;
  const { data: signed, error } = await supabase.auth.signInAnonymously();
  if (error || !signed.user) {
    throw new Error('Login anônimo recusado. No painel do Supabase: Authentication → Providers → Anonymous sign-ins.');
  }
  return signed.user.id;
}

export interface SalaRemota { salaId: string; codigo: string; jogadorId: string; ordem: number; }

export async function criarSalaRemota(nome: string, corId: string, codigo: string): Promise<SalaRemota> {
  if (!supabase) throw new Error('Supabase não configurado.');
  await ensureAnonSession();
  const { data, error } = await supabase.rpc('criar_sala', {
    p_nome: nome, p_cor: colorOf(corId).hex, p_codigo: codigo,
  });
  if (error) throw new Error(error.message);
  const r = data as { sala_id: string; codigo: string; jogador_id: string };
  return { salaId: r.sala_id, codigo: r.codigo, jogadorId: r.jogador_id, ordem: 0 };
}

export async function entrarSalaRemota(codigo: string, nome: string, corId: string): Promise<SalaRemota> {
  if (!supabase) throw new Error('Supabase não configurado.');
  await ensureAnonSession();
  const { data, error } = await supabase.rpc('entrar_sala', {
    p_codigo: codigo, p_nome: nome, p_cor: colorOf(corId).hex,
  });
  if (error) throw new Error(error.message);
  const r = data as { sala_id: string; codigo: string; jogador_id: string };
  const { data: row } = await supabase
    .from('jogadores').select('ordem').eq('id', r.jogador_id).maybeSingle();
  return { salaId: r.sala_id, codigo: r.codigo, jogadorId: r.jogador_id, ordem: Number(row?.ordem ?? 0) };
}

export interface JogadorRemoto { id: string; nome: string; cor: string; ordem: number; }

export async function buscarJogadores(salaId: string): Promise<JogadorRemoto[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from('jogadores').select('id, nome, cor, ordem')
    .eq('sala_id', salaId).eq('ativo', true).order('ordem');
  return (data ?? []) as JogadorRemoto[];
}

export function corIdFromHex(hex: string): string {
  return PLAYER_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.id ?? 'vermelho';
}

/** Publica a projeção pública (+ privados se for o anfitrião) via Edge Function. */
export async function publicarSala(room: Room, versaoBase: number | null): Promise<number | null> {
  if (!supabase || !room.salaId) return null;
  const { publico, privados } = splitRoomForSync(room);
  const { data, error } = await supabase.functions.invoke('sync-room', {
    body: {
      acao: 'publicar',
      codigo: room.code,
      versaoBase,
      publico,
      privados: privados.map((p, i) => ({
        ordem: i, saldo: p.saldo, cartoes: p.cartoes, promissorias: p.promissorias,
        dados: { ledger: p.ledger },
      })),
    },
  });
  if (error) throw new Error(error.message);
  const versao = (data as { versao?: number } | null)?.versao;
  return typeof versao === 'number' ? versao : null;
}

export async function buscarPublico(salaId: string): Promise<{ room: Room; versao: number } | null> {
  if (!supabase) return null;
  const { data } = await supabase
    .from('salas').select('dados, versao').eq('id', salaId).maybeSingle();
  const dados = data?.dados as { room?: Room } | undefined;
  if (!dados?.room) return null;
  return { room: dados.room, versao: Number(data?.versao ?? 0) };
}

export async function buscarMeuPrivado(jogadorId: string): Promise<PrivadoSync | null> {
  if (!supabase) return null;
  const { data } = await supabase
    .from('estado_privado').select('saldo, cartoes, promissorias, dados_privados')
    .eq('jogador_id', jogadorId).maybeSingle();
  if (!data) return null;
  const dados = (data.dados_privados ?? {}) as { ledger?: PrivadoSync['ledger'] };
  return {
    saldo: Number(data.saldo ?? 0),
    cartoes: (data.cartoes ?? []) as PrivadoSync['cartoes'],
    promissorias: (data.promissorias ?? []) as PrivadoSync['promissorias'],
    ledger: dados.ledger ?? [],
  };
}

export interface TurnoPedido {
  deIdx: number;
  roll: number;
  seed: number;
  answers: Record<string, string | number | boolean>;
}

/** Envia o pedido de turno ao aparelho do anfitrião (autoridade do motor). */
export async function enviarPedidoTurno(codigo: string, pedido: TurnoPedido): Promise<void> {
  if (!supabase) return;
  const ch = supabase.channel(`sala-turnos-${codigo}`);
  await new Promise<void>((resolve) => {
    ch.subscribe((status) => { if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') resolve(); });
  });
  await ch.send({ type: 'broadcast', event: 'turno_pedido', payload: pedido });
  await supabase.removeChannel(ch);
}

/** Anfitrião escuta pedidos de turno dos outros aparelhos. */
export function escutarPedidosTurno(codigo: string, handler: (p: TurnoPedido) => void): () => void {
  if (!supabase) return () => {};
  const ch = supabase.channel(`sala-turnos-${codigo}`);
  ch.on('broadcast', { event: 'turno_pedido' }, ({ payload }) => {
    handler(payload as TurnoPedido);
  });
  ch.subscribe();
  return () => { void supabase?.removeChannel(ch); };
}
