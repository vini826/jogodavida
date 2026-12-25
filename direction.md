# Direction — Jogo da Vida (app de celular + TV)

## Brief (resumo do spec do usuário)
Web app em formato de celular que substitui banqueiro/notas/apólices/certificados/promissórias/cartões do Jogo da Vida (Estrela, BR). Tabuleiro de papel + carrinhos reais continuam na mesa; o app sabe a casa de cada carrinho, aplica regras sozinho, sincroniza em tempo real. Link separado de TV/projetor só-leitura com mapa. 2–8 jogadores, sem login, saldo secreto até o final, cartões secretos, anfitrião com desfazer/correções. Front Vercel + back Supabase (decisão do usuário, não trocar sem perguntar). pt-BR, dinheiro `$10.000`, visual próprio colorido/alegre, sem logo/ilustrações da Estrela. Board completo está no prompt (PARTE 4.4) — fonte da verdade, copiar sem alterar.

## Probes (setup)
- Node v24.22.3, npm 11.19.1 disponíveis. Git disponível.
- Supabase CLI: NÃO instalado. MCP Supabase respondeu: único projeto existente é `ControleDeGastos` (outro app) — NÃO usar/poluir.
- Projeto Supabase dedicado ao Jogo da Vida: ainda não existe; criar exige organização + confirmação de custo pelo usuário.
- Browser/engine: stack fixada pelo usuário (React+Vite+TS+PWA, Supabase) — dispensa comparação de engine 2D/3D do gamedev; o "3D" aqui é o mapa da TV desenhado do board.json.
- Agentes: disponíveis (usuário autorizou soltar quantos quiser).
- Downloads (npm): a testar no scaffold; se falhar, registrar waiver.

## Mode
Full mode é o padrão, mas o probe do backend dedicado falhou (sem projeto Supabase próprio, sem CLI, custo não confirmado). Pela regra do skill isso é **small mode por probe falho**, mantendo: slice jogável completo (título, loop central, fim e restart, som, fontes empacotadas, loading local), direction.md, playtest.md, lista de assets. Críticos: 2 ondas frescas sobre o build jogável (ou passes escritos solo se subagente não puder dirigir o browser).

## Waivers
- `supabase-projeto`: RESOLVIDO PARCIALMENTE — após o usuário trocar o MCP (“novo mcp`), `create_project` funcionou: projeto **`jogodavida` (`txaimkasqlxuetxtsmxm`, sa-east-1, Free, ACTIVE_HEALTHY) criado na org RH** (pedido de org nova não atendido: este MCP não tem ferramenta de criar organização; NutriAssist AI e pokerface recusaram projeto novo por limite de 2 projetos free ativos). Migrations 0001a–d + 0002 aplicadas no projeto novo, Edge `sync-room` ACTIVE, `.env.local` gravado (URL + publishable key). Falta só o toggle **Anonymous sign-ins** no painel (nasce desligado — 422 testado via REST; sem ferramenta MCP para auth config) e as env na Vercel. Histórico: migrations chegaram a ir para o ControleDeGastos por má interpretação minha e foram removidas de lá (tabelas dele intactas; restou uma Edge `sync-room` órfã sem tabelas). Se o usuário criar a org nova no painel (+ New organization) e um projeto vazio nela, replico migrations+Edge lá em minutos.
- `supabase-cli`: ausente → migrações via arquivo SQL versionado + passo a passo.
- `concept-sheets/models-3d/trailer/crawl`: waived pelo small mode (jogo de tabuleiro digital; arte é UI/mapa vetorial, sem modelos 3D).
- `font-tools`: usar fonte empacotada via pacote npm ou system stack com @font-face local se o download de fontes falhar; registrar no playtest.

## Identidade (a fechar com os 2 agentes de direção)
- UX/onboarding: 1ª jogada guiada (criar sala → QR/código → escolher caminho), botões grandes uma mão, só decisões reais pedem toque.
- Arte: colorido alegre, casas coloridas do tabuleiro (verde/amarelo/cinza/azul/roxo/laranja/bege), roleta 1–10 colorida, TV escura alto contraste.

## Stack escolhida (fixada pelo usuário)
React + Vite + TypeScript + PWA · motor de regras puro em TS lendo `board.json` · Supabase (Postgres/RLS/Realtime/Edge Functions) como backend de produção · Vercel (front). Dinheiro sempre inteiro.

## Dúvidas (spec Parte 9 pede listar; defaults assumidos até resposta)
1. Roleta do app sorteia no "servidor" — no modo local, sorteio no cliente anfitrião; com Supabase, Edge Function. OK?
2. Criar projeto Supabase novo `jogodavida` (sa-east-1) e confirmar custo — autorizas quando eu trouxer o valor?
3. Domínio Vercel próprio ou usar `*.vercel.app`?
4. Seguros/ações comprados "no início da jogada" — janela antes do giro, na própria tela de turno (assumido).
