// apply-action — Edge Function (Deno) ESQUELETO do Jogo da Vida.
//
// O que faz: recebe uma ação do cliente, valida o formato e chama a RPC
// transacional `aplicar_acao` usando service_role (que ignora RLS). Toda a
// regra de verdade — trava de versão, idempotência, ator membro, transições
// de status — vive no SQL (ver supabase/migrations/0001_jogodavida.sql).
// O motor de regras do tabuleiro (board.json) entra aqui na Fase 2, antes de
// chamar a RPC, calculando os efeitos (saldo, posição, decisões pendentes).
//
// Env (injetadas automaticamente pelo Supabase nas Edge Functions):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// A service_role NUNCA vai para o front nem para variáveis VITE_*.
//
// Deploy:  supabase functions deploy apply-action
// Chamada: POST /functions/v1/apply-action  (Authorization: Bearer <anon JWT do jogador>)
// Body:    { sala_id, jogador_id?, acao, payload?, versao?, idempotency_key? }

import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ ok: false, erro: "metodo_invalido: use POST" }, 405);
  }

  // O jogador precisa estar logado (anônimo). Conferir aqui que o JWT bate
  // com o assento é TODO da Fase 2 — por ora a RPC revalida o ator quando
  // chamada direto pelo cliente, e service_role só roda neste servidor.
  const authHeader = req.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ ok: false, erro: "sem_login: envie o Authorization do jogador" }, 401);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, erro: "json_invalido" }, 400);
  }

  const salaId = body.sala_id;
  const acao = body.acao;
  if (typeof salaId !== "string" || salaId === "") {
    return json({ ok: false, erro: "sala_id_invalido" }, 400);
  }
  if (typeof acao !== "string" || acao.trim() === "") {
    return json({ ok: false, erro: "acao_invalida" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    return json({ ok: false, erro: "servidor_sem_configuracao" }, 500);
  }

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.rpc("aplicar_acao", {
    p_sala_id: salaId,
    p_acao: acao,
    p_payload: (body.payload ?? {}) as Record<string, unknown>,
    p_versao: (body.versao ?? null) as number | null,
    p_idempotency_key: (body.idempotency_key ?? null) as string | null,
    p_jogador_id: (body.jogador_id ?? null) as string | null,
  });

  if (error) {
    // A mensagem da RPC já vem codificada (ex.: "versao_desatualizada: ...").
    const msg = error.message ?? "erro_desconhecido";
    const status = msg.includes("versao_desatualizada") ? 409 : 400;
    return json({ ok: false, erro: msg }, status);
  }

  return json({ ok: true, resultado: data });
});
