import type { GameState } from './game/engine';
import type { Room } from './store';

/**
 * Sincronização Supabase (transporte da sala).
 *
 * - `publico`: projeção da sala SEM segredos — vai para `salas.dados`
 *   (legível por membros e pela TV via RPC) e para o Realtime.
 *   Saldo vira 0, cartões somem, promissórias viram contagem (placeholders),
 *   extrato/ledger é removido, isenção ativa (carta secreta) é removida.
 * - `privados[i]`: fatia secreta do jogador de ordem i — vai SOMENTE para
 *   `estado_privado` via Edge Function (service_role escreve; RLS só-dono lê).
 * Nunca coloque `privados` em broadcast/dados públicos.
 */
export interface PrivadoSync {
  saldo: number;
  cartoes: GameState['players'][number]['cartoes'];
  promissorias: GameState['players'][number]['notas'];
  ledger: Room['ledger'][string];
}

export interface PublicoSync {
  room: Room;
}

export function splitRoomForSync(room: Room): { publico: PublicoSync; privados: PrivadoSync[] } {
  const pub = structuredClone(room) as Room;
  pub.ledger = {};
  pub.history = [];
  const privados: PrivadoSync[] = [];
  if (pub.game) {
    pub.game.players.forEach((p, i) => {
      privados.push({
        saldo: p.money,
        cartoes: structuredClone(p.cartoes),
        promissorias: structuredClone(p.notas),
        ledger: structuredClone(room.ledger[p.id] ?? []),
      });
      // segredos fora da projeção pública:
      p.money = 0;
      p.cartoes = [];
      p.isencaoAtiva = false;
      p.notas = p.notas.map((n) => ({ id: 'x', valor: n.valor, credito: n.credito }));
    });
  }
  return { publico: { room: pub }, privados };
}

/**
 * Reconstrói a sala local de um aparelho a partir da projeção pública
 * recebida + a fatia privada DO PRÓPRIO jogador (lida de estado_privado,
 * RLS só-dono). Campos de outros jogadores ficam em placeholder (money 0,
 * sem cartões) — a UI nunca exibe saldo/cartão de outro, então é seguro.
 * `history` (desfazer) é local do aparelho que agiu e é preservado.
 */
export function mergeRemoteRoom(
  local: Room | null,
  publico: Room,
  meuPrivado: PrivadoSync | null,
  myIdx: number,
  opts?: { authority?: boolean },
): Room {
  const merged = structuredClone(publico) as Room;
  merged.salaId = local?.salaId ?? publico.salaId;
  merged.jogadorIds = local?.jogadorIds ?? publico.jogadorIds;
  if (local?.history?.length) merged.history = local.history;
  // Autoridade (anfitrião): a projeção pública tem placeholders de saldo dos
  // outros — o estado completo é o LOCAL. Sem isto, o merge do próprio
  // publish zeraria o saldo dos outros no aparelho que executa o motor.
  if (opts?.authority && local?.game && merged.game) {
    merged.game.players.forEach((p, i) => {
      const lp = local.game!.players[i];
      if (!lp) return;
      p.money = lp.money;
      p.cartoes = structuredClone(lp.cartoes);
      p.notas = structuredClone(lp.notas);
      p.isencaoAtiva = lp.isencaoAtiva;
      merged.ledger[p.id] = structuredClone(local.ledger[p.id] ?? []);
    });
    return merged;
  }
  if (merged.game && meuPrivado) {
    const me = merged.game.players[myIdx];
    if (me) {
      me.money = meuPrivado.saldo;
      me.cartoes = structuredClone(meuPrivado.cartoes);
      me.notas = structuredClone(meuPrivado.promissorias);
      merged.ledger[me.id] = structuredClone(meuPrivado.ledger);
    }
  } else if (local?.game && merged.game) {
    // sem privado ainda (primeira sincronia): mantém o meu local, se houver
    const localMe = local.game.players[myIdx];
    const mergedMe = merged.game.players[myIdx];
    if (localMe && mergedMe) {
      mergedMe.money = localMe.money;
      mergedMe.cartoes = structuredClone(localMe.cartoes);
      mergedMe.notas = structuredClone(localMe.notas);
      merged.ledger[mergedMe.id] = structuredClone(local.ledger[mergedMe.id] ?? []);
    }
  }
  return merged;
}
