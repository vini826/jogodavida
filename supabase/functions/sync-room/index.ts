// sync-room — sincronização da sala (Deno). Escreve com service_role DEPOIS
// de validar que o chamador (JWT do login anônimo) é membro da sala.
//
// Ações:
//  publicar          { codigo, publico, privados:[{ordem,saldo,cartoes,promissorias,dados}] }
//                    grava salas.dados (público), estado_publico e estado_privado.
//                    O payload público é varrido: saldo/cartões/extrato vazando = 400.
//  apostar            { codigo, ordem, palpites:[{n,valor}] }
//                    débito no saldo do apostador (lido no servidor), máx $24.000
//                    em até 2 números; substitui palpites abertos anteriores.
//  resolver_apostas   { codigo, roll }
//                    paga 10x quem acertou o giro; marca ganha/perdida.
//
// Princípio v1 (família): quem joga a vez roda o motor no próprio aparelho e
// publica o resultado; o servidor valida membro + segredos fora do público +
// saldo das apostas. Leitura de segredo alheio continua impossível (RLS).
//
// Deploy:  supabase functions deploy sync-room
// Chamada: POST /functions/v1/sync-room (Authorization: Bearer <JWT anônimo>)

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

// Defesa em profundidade: o público NUNCA pode conter saldo/cartões/extrato.
function vazamentoSegredo(node: unknown, depth = 0): string | null {
  if (depth > 12 || node === null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = vazamentoSegredo(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (k === "saldo" && typeof v === "number" && v !== 0) return "saldo no payload público";
    if (k === "money" && typeof v === "number" && v !== 0) return "money no payload público";
    if (k === "cartoes" && Array.isArray(v) && v.length > 0) return "cartões no payload público";
    if (k === "ledger" && v && typeof v === "object" && Object.keys(v as object).length > 0) {
      return "extrato no payload público";
    }
    const hit = vazamentoSegredo(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "metodo_invalido" }, 405);

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ ok: false, erro: "sem_login: envie o Authorization do jogador" }, 401);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, erro: "json_invalido" }, 400);
  }
  const acao = body.acao;
  const codigo = typeof body.codigo === "string" ? body.codigo.toUpperCase().trim() : "";
  if (typeof acao !== "string" || !codigo) {
    return json({ ok: false, erro: "acao/codigo invalidos" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !serviceKey) return json({ ok: false, erro: "servidor_sem_configuracao" }, 500);

  const service = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Quem está chamando? (JWT validado contra o Auth)
  const asUser = createClient(url, anonKey ?? serviceKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData } = await asUser.auth.getUser();
  const uid = userData?.user?.id;
  if (!uid) return json({ ok: false, erro: "sem_login: JWT inválido" }, 401);

  const { data: sala } = await service
    .from("salas").select("id, anfitriao_auth_id, versao, dados, status")
    .eq("codigo", codigo).maybeSingle();
  if (!sala) return json({ ok: false, erro: "sala_nao_encontrada" }, 404);

  const { data: jogadores } = await service
    .from("jogadores").select("id, auth_id, ordem")
    .eq("sala_id", sala.id).eq("ativo", true).order("ordem");
  const membros = jogadores ?? [];
  const eu = membros.find((j) => j.auth_id === uid);
  if (!eu) return json({ ok: false, erro: "nao_membro: sem assento nesta sala" }, 403);

  if (acao === "publicar") {
    const publico = body.publico;
    if (!publico || typeof publico !== "object") {
      return json({ ok: false, erro: "publico_invalido" }, 400);
    }
    const vazamento = vazamentoSegredo(publico);
    if (vazamento) return json({ ok: false, erro: "payload_publico_com_segredo: " + vazamento }, 400);

    // Só o anfitrião publica fatias privadas (ele roda o motor com o estado
    // completo). Membro não-anfitrião pode publicar apenas a projeção pública
    // (ex.: palpites de aposta no lobby/turno) — os privados dele são ignorados.
    const ehAnfitriao = sala.anfitriao_auth_id === uid;
    const privados = ehAnfitriao && Array.isArray(body.privados) ? body.privados : [];

    // Guarda de versão: não deixar projeção velha sobrescrever a nova.
    const versaoBase = body.versaoBase;
    if (typeof versaoBase === "number" && versaoBase < Number(sala.versao ?? 0)) {
      return json({ ok: false, erro: "versao_desatualizada" }, 409);
    }

    const roomPub = (publico as { room?: { started?: boolean; finished?: boolean } }).room;
    const novoStatus = roomPub?.finished ? "finalizada" : roomPub?.started ? "jogando" : "lobby";
    const { error: e1 } = await service.from("salas").update({
      dados: publico,
      status: novoStatus,
      versao: (sala.versao ?? 0) + 1,
      atualizado_em: new Date().toISOString(),
    }).eq("id", sala.id);
    if (e1) return json({ ok: false, erro: e1.message }, 500);

    // projeção pública por jogador (posições/profissões) para a TV
    const players = (publico as { room?: { game?: { players?: Array<Record<string, unknown>> } } })
      .room?.game?.players ?? [];
    for (let i = 0; i < players.length && i < membros.length; i++) {
      const p = players[i];
      const prof = (p.profissao as { nome?: string } | null)?.nome ?? null;
      await service.from("estado_publico").upsert({
        jogador_id: membros[i].id,
        sala_id: sala.id,
        posicao: String(p.pos ?? "S0"),
        profissao: prof,
        atualizado_em: new Date().toISOString(),
      });
    }

    for (const priv of privados as Array<Record<string, unknown>>) {
      const ordem = Number(priv.ordem);
      const alvo = membros.find((m) => m.ordem === ordem);
      if (!alvo) continue;
      await service.from("estado_privado").upsert({
        jogador_id: alvo.id,
        sala_id: sala.id,
        saldo: Math.trunc(Number(priv.saldo ?? 0)),
        promissorias: priv.promissorias ?? [],
        cartoes: priv.cartoes ?? [],
        dados_privados: priv.dados ?? {},
        atualizado_em: new Date().toISOString(),
      });
    }
    return json({ ok: true, versao: Number(sala.versao ?? 0) + 1 });
  }

  if (acao === "apostar") {
    const palpites = Array.isArray(body.palpites) ? body.palpites : [];
    const total = palpites.reduce((s, p) => s + Math.trunc(Number((p as { valor?: number }).valor ?? 0)), 0);
    if (palpites.length > 2 || total <= 0 || total > 24000) {
      return json({ ok: false, erro: "aposta_invalida: máx. $24.000 em até 2 números" }, 400);
    }
    const { data: priv } = await service
      .from("estado_privado").select("saldo").eq("jogador_id", eu.id).maybeSingle();
    const saldo = Number(priv?.saldo ?? 0);

    // Trocar palpite: devolve o que estava aberto antes de debitar o novo total.
    const { data: abertas } = await service
      .from("apostas").select("valor")
      .eq("sala_id", sala.id).eq("apostador_id", eu.id).eq("status", "aberta");
    const reembolso = (abertas ?? []).reduce((s, a) => s + Number(a.valor), 0);
    if (saldo + reembolso < total) {
      return json({ ok: false, erro: "saldo_insuficiente_para_aposta" }, 400);
    }
    await service.from("apostas").update({ status: "cancelada" })
      .eq("sala_id", sala.id).eq("apostador_id", eu.id).eq("status", "aberta");
    await service.from("estado_privado")
      .update({ saldo: saldo + reembolso - total, atualizado_em: new Date().toISOString() })
      .eq("jogador_id", eu.id);
    for (const p of palpites as Array<{ n: number; valor: number }>) {
      await service.from("apostas").insert({
        sala_id: sala.id,
        apostador_id: eu.id,
        valor: Math.trunc(Number(p.valor)),
        palpite: String(p.n),
        status: "aberta",
      });
    }
    return json({ ok: true, saldo: saldo + reembolso - total });
  }

  if (acao === "resolver_apostas") {
    const roll = Number(body.roll);
    if (!Number.isInteger(roll) || roll < 1 || roll > 10) {
      return json({ ok: false, erro: "roll_invalido" }, 400);
    }
    const { data: abertas } = await service
      .from("apostas").select("id, apostador_id, valor, palpite")
      .eq("sala_id", sala.id).eq("status", "aberta");
    const pagamentos: Array<{ jogador: string; valor: number }> = [];
    for (const a of abertas ?? []) {
      const acertou = Number(a.palpite) === roll;
      if (acertou) {
        const premio = Number(a.valor) * 10;
        const { data: priv } = await service
          .from("estado_privado").select("saldo").eq("jogador_id", a.apostador_id).maybeSingle();
        await service.from("estado_privado").update({
          saldo: Number(priv?.saldo ?? 0) + premio,
          atualizado_em: new Date().toISOString(),
        }).eq("jogador_id", a.apostador_id);
        pagamentos.push({ jogador: a.apostador_id, valor: premio });
      }
      await service.from("apostas").update({
        status: acertou ? "ganha" : "perdida",
        resultado: acertou ? "acertou" : "errou",
        resolvida_em: new Date().toISOString(),
      }).eq("id", a.id);
    }
    await service.from("salas").update({
      dados: { ...(sala.dados ?? {}), ultimaApostaResolvida: { roll, em: new Date().toISOString() } },
      versao: (sala.versao ?? 0) + 1,
      atualizado_em: new Date().toISOString(),
    }).eq("id", sala.id);
    return json({ ok: true, pagamentos });
  }

  return json({ ok: false, erro: "acao_desconhecida" }, 400);
});
