-- ============================================================================
-- Jogo da Vida — sincronização v1 (transporte host-autoritativo)
-- Aplicar DEPOIS da 0001, no mesmo projeto dedicado.
--
-- Modelo: o aparelho de quem joga a vez (ou o anfitrião) roda o motor puro
-- localmente e publica o resultado via Edge Function `sync-room`:
--   * salas.dados            = projeção PÚBLICA (sem saldo/cartões/extrato)
--   * estado_privado         = 1 linha por jogador (só o dono lê via RLS)
--   * estado_publico         = posição/profissão (base da TV)
-- A função roda com service_role e valida que o chamador é membro da sala.
-- ============================================================================

-- Dados privados extras por jogador (extrato/ledger exibido na Minha Vida).
-- saldo/promissorias/cartoes/apolices/acoes seguem nas colunas próprias.
alter table public.estado_privado
  add column if not exists dados_privados jsonb not null default '{}'::jsonb;

comment on column public.estado_privado.dados_privados is
  'Extrato (ledger) e flags privadas do dono. RLS só-dono continua valendo.';

-- Realtime: clientes assinam salas/estado_publico/jogadores para receber
-- a projeção pública nova; o privado chega consultando a própria linha.
alter publication supabase_realtime add table
  public.salas, public.jogadores, public.estado_publico;

-- TV: incluir a projeção pública (feed, turno, mapa) na resposta.
-- salas.dados NUNCA pode conter saldo/cartões/extrato (ver sync-room).
create or replace function public.obter_estado_tv(p_codigo text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'sala', (select jsonb_build_object(
               'id', s.id, 'codigo', s.codigo, 'status', s.status,
               'versao', s.versao, 'atualizado_em', s.atualizado_em,
               'dados', s.dados)
             from public.salas s
             where s.codigo = upper(btrim(p_codigo))),
    'jogadores', coalesce((
      select jsonb_agg(row_data order by row_data ->> 'ordem')
      from (
        select jsonb_build_object(
                 'jogador_id', j.id, 'nome', j.nome, 'cor', j.cor,
                 'ordem', j.ordem, 'is_anfitriao', j.is_anfitriao,
                 'posicao', ep.posicao, 'profissao', ep.profissao,
                 'caminho', ep.caminho, 'chegou_fim', ep.chegou_fim,
                 'eh_turno', (s2.turno_jogador_id = j.id)) as row_data
        from public.salas s2
        join public.jogadores j       on j.sala_id = s2.id and j.ativo
        join public.estado_publico ep on ep.jogador_id = j.id
        where s2.codigo = upper(btrim(p_codigo))
      ) t), '[]'::jsonb)
  );
$$;
revoke execute on function public.obter_estado_tv(text) from public;
grant execute on function public.obter_estado_tv(text)
  to anon, authenticated, service_role;
