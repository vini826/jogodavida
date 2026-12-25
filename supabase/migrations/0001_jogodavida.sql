-- ============================================================================
-- Jogo da Vida — schema inicial (projeto Supabase DEDICADO "jogodavida")
-- Aplicar UMA vez, num projeto novo. Ver supabase/README.md.
--
-- Dinheiro: sempre inteiro (bigint), centavos não existem.
-- Escrita no jogo: NUNCA direta pelo cliente — só via RPCs transacionais
-- (criar_sala / entrar_sala / aplicar_acao) ou service_role (Edge Function).
-- Segredo (saldo, promissórias, cartões, extrato): estado_privado/extrato
-- com RLS do dono. TV usa vw_estado_publico / obter_estado_tv (sem segredos).
-- Login: usuário anônimo do Supabase Auth (auth.uid() = assento do jogador).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- salas: uma partida. version = concorrência otimista de aplicar_acao.
-- ----------------------------------------------------------------------------
create table public.salas (
  id                uuid primary key default gen_random_uuid(),
  codigo            text not null unique
                      check (char_length(codigo) between 4 and 12),
  nome              text,
  anfitriao_auth_id uuid not null,                    -- auth.uid() do anfitrião
  status            text not null default 'lobby'
                      check (status in ('lobby', 'jogando', 'finalizada')),
  turno_jogador_id  uuid,                             -- FK adicionada abaixo (ciclo)
  versao            bigint not null default 0 check (versao >= 0),
  dados             jsonb not null default '{}'::jsonb, -- scratch do motor de regras
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now()
);
comment on table public.salas is 'Partida. status: lobby|jogando|finalizada. versao protege aplicar_acao (optimistic locking).';

-- ----------------------------------------------------------------------------
-- jogadores: assentos. auth_id = usuário anônimo dono do assento.
-- ----------------------------------------------------------------------------
create table public.jogadores (
  id           uuid primary key default gen_random_uuid(),
  sala_id      uuid not null references public.salas (id) on delete cascade,
  auth_id      uuid not null,                         -- auth.uid() do dono do assento
  nome         text not null check (char_length(btrim(nome)) between 1 and 30),
  cor          text not null default '#F59E0B',
  ordem        integer not null check (ordem between 0 and 7), -- 2..8 jogadores
  is_anfitriao boolean not null default false,
  ativo        boolean not null default true,
  criado_em    timestamptz not null default now(),
  unique (sala_id, auth_id),                          -- 1 assento por dispositivo/sala
  unique (sala_id, ordem)
);
comment on table public.jogadores is 'Assentos da sala (2-8). Leitura só para membros da sala (RLS).';

-- FK turno -> jogadores (criada depois, para fechar o ciclo)
alter table public.salas
  add constraint salas_turno_fk
  foreign key (turno_jogador_id) references public.jogadores (id) on delete set null;

-- ----------------------------------------------------------------------------
-- estado_publico: 1 linha/jogador. Visível aos membros e à TV (via view/RPC).
-- NUNCA guardar segredo aqui.
-- ----------------------------------------------------------------------------
create table public.estado_publico (
  jogador_id    uuid primary key references public.jogadores (id) on delete cascade,
  sala_id       uuid not null references public.salas (id) on delete cascade,
  posicao       text not null default 'S0',           -- id da casa no board.json
  profissao     text,                                 -- null até escolher
  caminho       text check (caminho in ('N', 'F', 'T')),
  chegou_fim    boolean not null default false,
  atualizado_em timestamptz not null default now()
);
comment on table public.estado_publico is 'Posição/profissão públicos. Base da tela da TV (vw_estado_publico).';

-- ----------------------------------------------------------------------------
-- estado_privado: 1 linha/jogador. SEGREDO — RLS: só o dono (e service_role).
-- saldo/promissorias/cartoes NUNCA legíveis por outro jogador nem pela TV.
-- ----------------------------------------------------------------------------
create table public.estado_privado (
  jogador_id   uuid primary key references public.jogadores (id) on delete cascade,
  sala_id      uuid not null references public.salas (id) on delete cascade,
  saldo        bigint not null default 10000,         -- saldo inicial do jogo
  promissorias jsonb not null default '[]'::jsonb,    -- [{id, credor: 'banco'|uuid jogador, valor, ...}]
  cartoes      jsonb not null default '[]'::jsonb,    -- cartas secretas do jogador
  apolices     jsonb not null default '[]'::jsonb,    -- seguros comprados
  acoes        jsonb not null default '[]'::jsonb,    -- participações na bolsa
  atualizado_em timestamptz not null default now()
);
comment on table public.estado_privado is 'SEGREDO: saldo, promissórias, cartões, apólices e ações. RLS só-dono + service_role.';

-- ----------------------------------------------------------------------------
-- eventos: log da sala (fonte do replay/idempotência). Payload NUNCA pode
-- conter segredo de outro jogador — segredo só em estado_privado/decisoes.
-- ----------------------------------------------------------------------------
create table public.eventos (
  id              uuid primary key default gen_random_uuid(),
  sala_id         uuid not null references public.salas (id) on delete cascade,
  jogador_id      uuid references public.jogadores (id) on delete set null, -- ator
  tipo            text not null,
  payload         jsonb not null default '{}'::jsonb,
  idempotency_key text,                               -- chave de aplicar_acao
  criado_em       timestamptz not null default now()
);
-- Idempotência por sala: mesma chave = mesma ação, aplicar 1 vez só.
create unique index eventos_idempotencia_idx
  on public.eventos (sala_id, idempotency_key)
  where idempotency_key is not null;
create index eventos_sala_criado_idx on public.eventos (sala_id, criado_em);

-- ----------------------------------------------------------------------------
-- extrato: movimentações financeiras por jogador. SEGREDO — RLS só-dono.
-- ----------------------------------------------------------------------------
create table public.extrato (
  id         uuid primary key default gen_random_uuid(),
  sala_id    uuid not null references public.salas (id) on delete cascade,
  jogador_id uuid not null references public.jogadores (id) on delete cascade,
  valor      bigint not null,                         -- +/- inteiro
  saldo_apos bigint not null,                         -- saldo depois do movimento
  motivo     text not null,
  evento_id  uuid references public.eventos (id) on delete set null,
  criado_em  timestamptz not null default now()
);
comment on table public.extrato is 'Extrato financeiro individual. RLS só-dono: anfitrião/TV não leem o de outros.';
create index extrato_jogador_criado_idx on public.extrato (jogador_id, criado_em desc);
create index extrato_sala_idx on public.extrato (sala_id);

-- ----------------------------------------------------------------------------
-- decisoes_pendentes: "só decisões reais pedem toque" — fila por jogador.
-- payload pode conter opções/cartas do dono; RLS: dono-target + service_role.
-- ----------------------------------------------------------------------------
create table public.decisoes_pendentes (
  id             uuid primary key default gen_random_uuid(),
  sala_id        uuid not null references public.salas (id) on delete cascade,
  jogador_id     uuid not null references public.jogadores (id) on delete cascade, -- quem decide
  tipo           text not null,                       -- ex.: escolher_caminho, oferta_seguro
  payload        jsonb not null default '{}'::jsonb,
  status         text not null default 'pendente'
                   check (status in ('pendente', 'respondida', 'expirada', 'cancelada')),
  resposta       jsonb,
  criada_em      timestamptz not null default now(),
  respondida_em  timestamptz
);
create index decisoes_sala_status_idx
  on public.decisoes_pendentes (sala_id, status, criada_em);
create index decisoes_jogador_pendente_idx
  on public.decisoes_pendentes (jogador_id, criada_em)
  where status = 'pendente';

-- ----------------------------------------------------------------------------
-- apostas: palpites entre jogadores (ex.: número da roleta, quem chega 1º).
-- Leitura: membros da sala. Escrita: só RPC/service_role.
-- ----------------------------------------------------------------------------
create table public.apostas (
  id                uuid primary key default gen_random_uuid(),
  sala_id           uuid not null references public.salas (id) on delete cascade,
  apostador_id      uuid not null references public.jogadores (id) on delete cascade,
  alvo_jogador_id   uuid references public.jogadores (id) on delete set null,
  valor             bigint not null check (valor > 0),
  palpite           text not null,                    -- ex.: '7', 'chega_primeiro'
  status            text not null default 'aberta'
                      check (status in ('aberta', 'ganha', 'perdida', 'paga', 'cancelada')),
  resultado         text,
  evento_id         uuid references public.eventos (id) on delete set null,
  criado_em         timestamptz not null default now(),
  resolvida_em      timestamptz
);
create index apostas_sala_status_idx on public.apostas (sala_id, status, criado_em);
create index apostas_apostador_idx on public.apostas (apostador_id, criado_em desc);

-- Índices por sala restantes
create index jogadores_sala_idx        on public.jogadores (sala_id, ordem);
create index estado_publico_sala_idx   on public.estado_publico (sala_id);
create index estado_privado_sala_idx   on public.estado_privado (sala_id);
-- salas.codigo já é UNIQUE (índice de busca por código do convite/TV).

-- ============================================================================
-- Helpers de RLS. SECURITY DEFINER (dono postgres) para não recursar nas
-- policies de jogadores <-> salas. search_path vazio = referências qualificadas.
-- ============================================================================
create or replace function public.eh_membro(p_sala_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.jogadores j
    where j.sala_id = p_sala_id and j.auth_id = auth.uid() and j.ativo
  );
$$;

create or replace function public.eh_anfitriao(p_sala_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.salas s
    where s.id = p_sala_id and s.anfitriao_auth_id = auth.uid()
  );
$$;

create or replace function public.eh_dono(p_jogador_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.jogadores j
    where j.id = p_jogador_id and j.auth_id = auth.uid()
  );
$$;

create or replace function public.meu_jogador(p_sala_id uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select j.id from public.jogadores j
  where j.sala_id = p_sala_id and j.auth_id = auth.uid()
  limit 1;
$$;

-- ============================================================================
-- RLS: ligar em TUDO. service_role ignora RLS (BYPASSRLS) — é o único caminho
-- de escrita fora das RPCs (Edge Function). Cliente não escreve direto:
-- nenhum GRANT de INSERT/UPDATE/DELETE para anon/authenticated (abaixo).
-- ============================================================================
alter table public.salas              enable row level security;
alter table public.jogadores          enable row level security;
alter table public.estado_publico     enable row level security;
alter table public.estado_privado     enable row level security;
alter table public.eventos            enable row level security;
alter table public.extrato            enable row level security;
alter table public.decisoes_pendentes enable row level security;
alter table public.apostas            enable row level security;

-- salas: só membros leem a própria sala (entrar por código vai via RPC definer).
create policy salas_leitura_membros on public.salas
  for select to authenticated using (public.eh_membro(id));

-- jogadores: membros veem nome/cor/ordem de todos da sala (necessário p/ o jogo/TV logada).
create policy jogadores_leitura_membros on public.jogadores
  for select to authenticated using (public.eh_membro(sala_id));

-- estado_publico: membros leem (posição/profissão). TV anônima usa a view/RPC.
create policy estado_publico_leitura_membros on public.estado_publico
  for select to authenticated using (public.eh_membro(sala_id));

-- estado_privado: SEGREDO — somente o dono do assento.
create policy estado_privado_so_dono on public.estado_privado
  for select to authenticated using (public.eh_dono(jogador_id));

-- eventos: membros leem o histórico da sala (sem segredos no payload, ver comentário).
create policy eventos_leitura_membros on public.eventos
  for select to authenticated using (public.eh_membro(sala_id));

-- extrato: SEGREDO financeiro — somente o dono.
create policy extrato_so_dono on public.extrato
  for select to authenticated using (public.eh_dono(jogador_id));

-- decisoes_pendentes: somente o jogador que deve decidir.
create policy decisoes_so_alvo on public.decisoes_pendentes
  for select to authenticated using (public.eh_dono(jogador_id));

-- apostas: membros da sala leem (palpite social do jogo).
create policy apostas_leitura_membros on public.apostas
  for select to authenticated using (public.eh_membro(sala_id));

-- Sem policy de INSERT/UPDATE/DELETE p/ cliente = escrita direta negada.

-- ----------------------------------------------------------------------------
-- Grants: SELECT filtrado por RLS; escrita só via RPC (definer) / service_role.
-- ----------------------------------------------------------------------------
revoke all on public.salas, public.jogadores, public.estado_publico,
  public.estado_privado, public.eventos, public.extrato,
  public.decisoes_pendentes, public.apostas
  from public, anon, authenticated;

grant select on public.salas, public.jogadores, public.estado_publico,
  public.eventos, public.apostas
  to authenticated;
grant select on public.estado_privado, public.extrato, public.decisoes_pendentes
  to authenticated;  -- RLS "só dono" filtra linha a linha

grant all on public.salas, public.jogadores, public.estado_publico,
  public.estado_privado, public.eventos, public.extrato,
  public.decisoes_pendentes, public.apostas
  to service_role;

revoke execute on function public.eh_membro(uuid), public.eh_anfitriao(uuid),
  public.eh_dono(uuid), public.meu_jogador(uuid) from public;
grant execute on function public.eh_membro(uuid), public.eh_anfitriao(uuid),
  public.eh_dono(uuid), public.meu_jogador(uuid)
  to authenticated, service_role;

-- ============================================================================
-- TV (somente leitura, sem login de assento): view + RPC por código da sala.
-- Só colunas públicas — saldo/promissórias/cartões/extrato NÃO existem aqui.
-- A view roda como dona (postgres), furando a RLS das tabelas-base de propósito,
-- expondo apenas o que está na lista. security_barrier evita vazamento via
-- funções do chamador nos filtros.
-- ============================================================================
create or replace view public.vw_estado_publico
  with (security_barrier = true) as
select
  s.id          as sala_id,
  s.codigo,
  s.status      as sala_status,
  s.versao,
  s.atualizado_em as sala_atualizado_em,
  j.id          as jogador_id,
  j.nome,
  j.cor,
  j.ordem,
  j.is_anfitriao,
  (s.turno_jogador_id = j.id) as eh_turno,
  ep.posicao,
  ep.profissao,
  ep.caminho,
  ep.chegou_fim,
  ep.atualizado_em as estado_atualizado_em
from public.salas s
join public.jogadores j      on j.sala_id = s.id and j.ativo
join public.estado_publico ep on ep.jogador_id = j.id;
comment on view public.vw_estado_publico is
  'TV/projetor: estado público por sala. Sem saldo/cartões/promissórias.';

revoke all on public.vw_estado_publico from public, anon, authenticated;
grant select on public.vw_estado_publico to anon, authenticated, service_role;

-- RPC da TV: dado o código (link separado), devolve o mapa público completo.
create or replace function public.obter_estado_tv(p_codigo text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'sala', (select jsonb_build_object(
               'id', s.id, 'codigo', s.codigo, 'status', s.status,
               'versao', s.versao, 'atualizado_em', s.atualizado_em)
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

-- ============================================================================
-- RPCs de escrita (único caminho do cliente). SECURITY DEFINER + validação:
-- qualquer regra quebrada = RAISE EXCEPTION (transação inteira desfaz).
-- Os parâmetros prefixados p_ viram argumentos nomeados no PostgREST:
--   supabase.rpc('criar_sala', { p_nome: 'Ana' })
-- ============================================================================

-- criar_sala: anfitrião chama após signInAnonymously(). Código de 6 letras
-- sem caracteres ambíguos (sem 0/O, 1/I/L) — fácil de ditar/QR.
create or replace function public.criar_sala(
  p_nome       text,
  p_cor        text default '#F59E0B',
  p_codigo     text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_auth       uuid := auth.uid();
  v_sala_id    uuid;
  v_jogador_id uuid;
  v_codigo     text;
  v_tentativa  integer;
  c_alfabeto   constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  if v_auth is null then
    raise exception 'sem_login: faça login anônimo antes de criar a sala';
  end if;
  if p_nome is null or char_length(btrim(p_nome)) not between 1 and 30 then
    raise exception 'nome_invalido: use de 1 a 30 caracteres';
  end if;

  if p_codigo is not null then
    v_codigo := upper(btrim(p_codigo));
    if char_length(v_codigo) not between 4 and 12 then
      raise exception 'codigo_invalido: use de 4 a 12 caracteres';
    end if;
    if exists (select 1 from public.salas where codigo = v_codigo) then
      raise exception 'codigo_em_uso: escolha outro código';
    end if;
  else
    v_codigo := null;
    for v_tentativa in 1 .. 20 loop
      select string_agg(substr(c_alfabeto,
                              floor(random() * char_length(c_alfabeto))::int + 1, 1), '')
        into v_codigo
        from generate_series(1, 6);
      exit when not exists (select 1 from public.salas where codigo = v_codigo);
      v_codigo := null;
    end loop;
    if v_codigo is null then
      raise exception 'codigo_indisponivel: tente criar a sala de novo';
    end if;
  end if;

  insert into public.salas (codigo, anfitriao_auth_id)
  values (v_codigo, v_auth)
  returning id into v_sala_id;

  insert into public.jogadores (sala_id, auth_id, nome, cor, ordem, is_anfitriao)
  values (v_sala_id, v_auth, btrim(p_nome), coalesce(nullif(p_cor, ''), '#F59E0B'), 0, true)
  returning id into v_jogador_id;

  insert into public.estado_publico (jogador_id, sala_id) values (v_jogador_id, v_sala_id);
  insert into public.estado_privado (jogador_id, sala_id) values (v_jogador_id, v_sala_id);

  insert into public.eventos (sala_id, jogador_id, tipo, payload)
  values (v_sala_id, v_jogador_id, 'sala_criada',
          jsonb_build_object('codigo', v_codigo, 'nome', btrim(p_nome)));

  return jsonb_build_object(
    'sala_id', v_sala_id, 'codigo', v_codigo,
    'jogador_id', v_jogador_id, 'status', 'lobby', 'versao', 0);
end;
$$;
revoke execute on function public.criar_sala(text, text, text) from public;
grant execute on function public.criar_sala(text, text, text)
  to authenticated, service_role;

-- entrar_sala: convidado entra pelo código (lobby, máx. 8). Reentrar com o
-- mesmo usuário anônimo devolve o assento existente (rede caiu, F5, etc.).
create or replace function public.entrar_sala(
  p_codigo text,
  p_nome   text,
  p_cor    text default '#F59E0B'
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_auth       uuid := auth.uid();
  v_sala       public.salas%rowtype;
  v_jogador_id uuid;
  v_ordem      integer;
  v_total      integer;
begin
  if v_auth is null then
    raise exception 'sem_login: faça login anônimo antes de entrar na sala';
  end if;
  if p_codigo is null or btrim(p_codigo) = '' then
    raise exception 'codigo_invalido: informe o código da sala';
  end if;
  if p_nome is null or char_length(btrim(p_nome)) not between 1 and 30 then
    raise exception 'nome_invalido: use de 1 a 30 caracteres';
  end if;

  select * into v_sala from public.salas where codigo = upper(btrim(p_codigo));
  if not found then
    raise exception 'sala_nao_encontrada: confira o código';
  end if;

  -- Já é membro? Devolve o mesmo assento (idempotente).
  select id into v_jogador_id from public.jogadores
  where sala_id = v_sala.id and auth_id = v_auth;
  if found then
    return jsonb_build_object(
      'sala_id', v_sala.id, 'codigo', v_sala.codigo,
      'jogador_id', v_jogador_id, 'status', v_sala.status,
      'versao', v_sala.versao, 'ja_membro', true);
  end if;

  if v_sala.status <> 'lobby' then
    raise exception 'sala_fechada: esta sala não aceita jogadores (%).', v_sala.status;
  end if;

  select count(*) filter (where ativo),
         coalesce(max(ordem) + 1, 0)  -- máx. sobre TODAS as linhas (unique sala+ordem)
    into v_total, v_ordem
    from public.jogadores where sala_id = v_sala.id;
  if v_total >= 8 then
    raise exception 'sala_cheia: máximo de 8 jogadores';
  end if;

  insert into public.jogadores (sala_id, auth_id, nome, cor, ordem, is_anfitriao)
  values (v_sala.id, v_auth, btrim(p_nome), coalesce(nullif(p_cor, ''), '#F59E0B'), v_ordem, false)
  returning id into v_jogador_id;

  insert into public.estado_publico (jogador_id, sala_id) values (v_jogador_id, v_sala.id);
  insert into public.estado_privado (jogador_id, sala_id) values (v_jogador_id, v_sala.id);

  insert into public.eventos (sala_id, jogador_id, tipo, payload)
  values (v_sala.id, v_jogador_id, 'jogador_entrou',
          jsonb_build_object('nome', btrim(p_nome), 'ordem', v_ordem));

  return jsonb_build_object(
    'sala_id', v_sala.id, 'codigo', v_sala.codigo,
    'jogador_id', v_jogador_id, 'status', v_sala.status,
    'versao', v_sala.versao, 'ja_membro', false);
end;
$$;
revoke execute on function public.entrar_sala(text, text, text) from public;
grant execute on function public.entrar_sala(text, text, text)
  to authenticated, service_role;

-- aplicar_acao: ESQUELETO transacional do motor de regras.
-- Ordem das validações (tudo ou nada — qualquer RAISE desfaz a transação):
--   1. login (auth.uid do assento, ou service_role via Edge Function);
--   2. idempotência: mesma (sala, p_idempotency_key) já aplicada ->
--      devolve {duplicado: true} SEM reaplicar (seguro retentar após timeout);
--   3. lock da linha da sala + versão otimista (p_versao = salas.versao);
--   4. ator é membro da sala (service_role informa p_jogador_id e ele é validado);
--   5. ação conhecida e permitida no status atual (host onde exige).
-- Ações do esqueleto: iniciar_jogo, finalizar_jogo, registrar_evento.
-- Fase 2 (Edge Function TS com o motor puro): novas ações entram AQUI, atrás
-- destas mesmas travas, atualizando estado_*/extrato/decisoes na mesma transação.
create or replace function public.aplicar_acao(
  p_sala_id         uuid,
  p_acao            text,
  p_payload         jsonb default '{}'::jsonb,
  p_versao          bigint default null,   -- versão que o cliente leu por último
  p_idempotency_key text default null,
  p_jogador_id      uuid default null      -- ator; obrigatório só p/ service_role
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_auth       uuid := auth.uid();
  v_eh_service boolean := (auth.role() = 'service_role');
  v_sala       public.salas%rowtype;
  v_ator       uuid;
  v_evento_id  uuid;
  v_total      integer;
  v_primeiro   uuid;
begin
  if v_auth is null and not v_eh_service then
    raise exception 'sem_login: faça login anônimo antes de jogar';
  end if;
  if p_sala_id is null then
    raise exception 'sala_invalida: informe a sala';
  end if;
  if p_acao is null or btrim(p_acao) = '' then
    raise exception 'acao_invalida: informe a ação';
  end if;
  if p_payload is null then
    p_payload := '{}'::jsonb;
  end if;
  if jsonb_typeof(p_payload) <> 'object' then
    raise exception 'payload_invalido: esperado objeto JSON';
  end if;

  -- 2. Idempotência ANTES da versão: retry de envio já aplicado não é erro.
  if p_idempotency_key is not null then
    select id into v_evento_id from public.eventos
    where sala_id = p_sala_id and idempotency_key = p_idempotency_key;
    if found then
      select versao into v_total from public.salas where id = p_sala_id;
      return jsonb_build_object(
        'ok', true, 'duplicado', true, 'sala_id', p_sala_id,
        'evento_id', v_evento_id, 'versao', v_total);
    end if;
  end if;

  -- 3. Lock + versão otimista.
  select * into v_sala from public.salas where id = p_sala_id for update;
  if not found then
    raise exception 'sala_nao_encontrada: %', p_sala_id;
  end if;
  if p_versao is not null and p_versao <> v_sala.versao then
    raise exception 'versao_desatualizada: você está na v%. Atualize e tente de novo.', p_versao;
  end if;

  -- 4. Ator da ação.
  if v_eh_service then
    v_ator := p_jogador_id;
    if v_ator is not null and not exists (
      select 1 from public.jogadores
      where id = v_ator and sala_id = p_sala_id and ativo) then
      raise exception 'jogador_invalido: ator não pertence a esta sala';
    end if;
  else
    select id into v_ator from public.jogadores
    where sala_id = p_sala_id and auth_id = v_auth and ativo;
    if not found then
      raise exception 'nao_membro: seu usuário não tem assento nesta sala';
    end if;
    if p_jogador_id is not null and p_jogador_id <> v_ator then
      raise exception 'jogador_divergente: você só age pelo seu próprio assento';
    end if;
  end if;

  -- 5. Despacho validado por status.
  if v_sala.status = 'finalizada' then
    raise exception 'sala_finalizada: esta partida já acabou';
  end if;

  if p_acao = 'iniciar_jogo' then
    if not (v_eh_service or public.eh_anfitriao(p_sala_id)) then
      raise exception 'so_anfitriao: só o anfitrião inicia o jogo';
    end if;
    if v_sala.status <> 'lobby' then
      raise exception 'transicao_invalida: iniciar_jogo exige lobby (atual: %).', v_sala.status;
    end if;
    select count(*) into v_total from public.jogadores
      where sala_id = p_sala_id and ativo;
    -- Turno inicial: menor ordem (o anfitrião, ordem 0).
    select id into v_primeiro from public.jogadores
      where sala_id = p_sala_id and ativo order by ordem limit 1;
    if v_total < 2 then
      raise exception 'jogadores_insuficientes: mínimo de 2 (atual: %).', v_total;
    end if;
    update public.salas
       set status = 'jogando', turno_jogador_id = v_primeiro,
           dados = dados || jsonb_build_object('rodada', 1),
           atualizado_em = now()
     where id = p_sala_id;

  elsif p_acao = 'finalizar_jogo' then
    if not (v_eh_service or public.eh_anfitriao(p_sala_id)) then
      raise exception 'so_anfitriao: só o anfitrião finaliza o jogo';
    end if;
    if v_sala.status <> 'jogando' then
      raise exception 'transicao_invalida: finalizar_jogo exige jogando (atual: %).', v_sala.status;
    end if;
    update public.salas set status = 'finalizada', atualizado_em = now()
     where id = p_sala_id;

  elsif p_acao = 'registrar_evento' then
    -- Evento genérico do esqueleto (regras completas na Fase 2/Edge Function).
    -- payload.tipo vira o tipo do evento; payload não pode ter segredo alheio.
    if coalesce(p_payload ->> 'tipo', '') = '' then
      raise exception 'tipo_invalido: informe payload.tipo';
    end if;
    if v_sala.status <> 'jogando' then
      raise exception 'transicao_invalida: registrar_evento exige jogando (atual: %).', v_sala.status;
    end if;

  else
    raise exception 'acao_desconhecida: % (motor completo chega na Fase 2, via Edge Function).', p_acao;
  end if;

  -- Bump de versão (otimista) + evento, na mesma transação.
  update public.salas
     set versao = versao + 1, atualizado_em = now()
   where id = p_sala_id and versao = v_sala.versao
  returning versao into v_total;
  if not found then
    raise exception 'versao_desatualizada: conflito de concorrência, tente de novo';
  end if;

  insert into public.eventos (sala_id, jogador_id, tipo, payload, idempotency_key)
  values (p_sala_id, v_ator,
          case when p_acao = 'registrar_evento' then p_payload ->> 'tipo'
               else 'acao:' || p_acao end,
          p_payload || jsonb_build_object('ator_jogador_id', v_ator, 'acao', p_acao),
          p_idempotency_key)
  returning id into v_evento_id;

  return jsonb_build_object(
    'ok', true, 'duplicado', false, 'sala_id', p_sala_id,
    'evento_id', v_evento_id, 'versao', v_total,
    'status', (select status from public.salas where id = p_sala_id));
end;
$$;
revoke execute on function public.aplicar_acao(uuid, text, jsonb, bigint, text, uuid) from public;
grant execute on function public.aplicar_acao(uuid, text, jsonb, bigint, text, uuid)
  to authenticated, service_role;

-- ============================================================================
-- Realtime: só tabelas públicas/membros. estado_privado/extrato/decisoes FICAM
-- FORA de propósito (segredo não entra no canal); cliente lê essas via SELECT
-- com RLS e atualizações chegam junto do bump de versão/evento da sala.
-- Bloco protegido: sem a publication (PG local comum) a migration não quebra.
-- ============================================================================
do $$
begin
  alter publication supabase_realtime add table public.salas;
  alter publication supabase_realtime add table public.estado_publico;
  alter publication supabase_realtime add table public.jogadores;
  alter publication supabase_realtime add table public.eventos;
  alter publication supabase_realtime add table public.apostas;
exception
  when duplicate_object then
    raise notice 'realtime: tabela já estava na publication, pulando';
  when undefined_object or undefined_table then
    raise notice 'realtime: publication supabase_realtime ausente (PG sem Supabase), pulando';
end;
$$;

-- ============================================================================
-- Teste manual rápido (SQL Editor, como um usuário anônimo do Auth):
--   select public.criar_sala('Anfitriao');
--   select public.entrar_sala('CODIGO6', 'Convidado');
--   select public.obter_estado_tv('CODIGO6');            -- sem saldo/cartões
--   select * from public.estado_privado;                 -- só a própria linha
--   select public.aplicar_acao('<sala_id>', 'iniciar_jogo', '{}', 0, 'ini-1');
--   select public.aplicar_acao('<sala_id>', 'iniciar_jogo', '{}', 0, 'ini-1');
--     -- 2ª vez: {duplicado: true}, sem aplicar de novo
--   select public.aplicar_acao('<sala_id>', 'acao_que_nao_existe', '{}', 1);
--     -- ERRO 'acao_desconhecida' e nada é gravado
-- ============================================================================





