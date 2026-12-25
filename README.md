# Jogo da Vida no Celular

App em formato de celular que substitui o banqueiro do jogo de tabuleiro:
saldo, promissórias, seguros, ações, apostas, cartões de riqueza e TV da
mesa ficam no app; o tabuleiro de papel e os carrinhos continuam na mesa.
Para 2 a 8 jogadores, sem cadastro. Interface em português, dinheiro `$10.000`.

## Rodar localmente

```powershell
npm install
npm run dev        # abre em http://localhost:5173
```

Sem instalar nada na máquina de jogo: `npm run build` + `npm run preview`
serve a versão de produção (PWA instalável).

Para testar sincronia entre abas do mesmo navegador: crie a sala, abra o
link da TV (`#/tv/CODIGO`) em outra aba — ela acompanha em tempo real.

## O que já funciona (modo local)

- Sala com código de 5 letras + QR, cor/pino por jogador, opções de roleta
  (app ou de plástico digitada) e apostas ligadas/desligadas.
- Turno completo pelo motor puro de regras (`src/game/`): movimento exato,
  PARE, casas ocupadas, bifurcações (incl. atalho do IMPEDIDO), Dia do
  Pagamento com salário/juros/cartões, profissões (Negócios/Faculdade/
  Diploma), seguros, ações e bolsa, promissórias (automáticas quando um
  pagamento obrigatório não cabe no saldo; proibidas para aposta/vingança),
  apostas travadas no giro (máx. $24.000, 2 números, prêmio 10×), prisão
  de número da sorte, pedágio da Ponte Quebrada com fila de sucessão,
  casamento com lua de mel, filhos/gêmeos/aniversário, vingança, enchente,
  Dia de Sorte e Dia do Juízo (Milionário × Magnata tudo-ou-nada).
- Cartões de riqueza secretos com janela de 10 segundos (Dividindo os
  Lucros, Dividindo a Despesa, Isenção).
- Saldo e cartões só na tela **Minha vida** do dono; **Jogadores** e **Feed**
  não mostram saldos; a **TV** nunca mostra saldo/cartões.
- Ferramentas do anfitrião: desfazer jogadas, somar/tirar dinheiro com
  motivo no extrato (sem ver o saldo), mover carrinho, dar/tirar profissão
  (via seguro/ação/filho/promissória/cartão), pular vez, encerrar.
- Tela **Conferir tabuleiro** (`#/board`): casa por casa para comparar com
  o papel, com correção de texto/próximas/valores salva no aparelho e
  exportação de um novo `board.json`.
- **TV/projetor** (`#/tv/CODIGO`): mapa serpentina desenhado do
  `board.json` com as cores das casas, carrinhos por cor, foco na casa da
  vez, feed público. Fundo escuro, alto contraste.
- Reconexão no mesmo aparelho: fechar/recarregar volta sozinho à mesma
  sala (identidade em `localStorage`). Wake Lock durante a partida.
- PWA com ícones próprios, sons (ligar/desligar) e vibração.

## Supabase (produção multiplayer)

O schema completo já está pronto em
[`supabase/migrations/0001_jogodavida.sql`](supabase/migrations/0001_jogodavida.sql)
(8 tabelas, RLS — privado só o dono —, view pública da TV sem saldo/cartões,
RPCs transacionais com idempotência/versão) e a Edge Function
`apply-action` em [`supabase/functions/apply-action/index.ts`](supabase/functions/apply-action/index.ts).

Falta só o projeto: o MCP atual lê projetos mas **não tem permissão de criar**
(verificado duas vezes; custo $0). Siga [`SUPABASE-SETUP.md`](SUPABASE-SETUP.md)
(2 min: criar `jogodavida` em São Paulo, colar a migration, ligar login
anônimo) e me passe a URL + publishable key para ligar o front.
Até lá o app roda em modo local (sincronia entre abas do mesmo navegador).

> Plano Free do Supabase pode pausar o projeto após ~7 dias sem uso:
> restaure no painel antes da partida. A chave `service_role` nunca vai
> para o front.

## Publicar na Vercel

1. Importe este repositório na Vercel (framework Vite, build `npm run build`).
2. Variáveis de ambiente (só públicas):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY` (publishable key)
3. Deploy. O link da sala (`#/room/CODIGO`) e o da TV (`#/tv/CODIGO`)
   funcionam em qualquer aparelho com internet, sem a mesma Wi-Fi.

## Testes

```powershell
npm test                                   # motor: 59 testes (aceite 1–10 do spec)
npx tsc -b                                 # typecheck
```

Simulação de 1.000 partidas completas (4 jogadores, semente fixa):
**1.000/1.000 terminaram** (102.080 turnos, máx. 134/partida, sem travar).

## Estrutura

- `src/game/` — `board.json` (159 casas, fonte da verdade), tipos, motor
  puro (`engine.ts`), simulação e testes. Sem rede/React.
- `src/screens/` — Início/Lobby, Jogo, Minha Vida, Jogadores, Feed,
  Anfitrião, Final, TV, Conferir tabuleiro.
- `src/turn.ts` — turno interativo sobre o motor (decisões pedidas ao
  jogador e recalculadas sem duplicar efeitos).
- `src/store.ts` — sala local + sincronia entre abas (BroadcastChannel).
- `supabase/` — migration, RLS e Edge Function.
