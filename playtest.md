# Playtest — Jogo da Vida no Celular

Modo: **small mode** (ver `direction.md` — probe do backend dedicado falhou
por permissão do MCP; estrutura enxuta mantida: slice jogável completo,
críticos frescos com entrada real, hash do build).

## Build
- Hash (sha256 sobre `dist/`, caminhos ordenados): `f4d9c40214a507ba2edb7c8cf2176e23ab5dfe828d0bafea8e44a6fdd7807996`
  (build final com env do Supabase. O crítico da onda 3 jogou o hash
  `2495cf...`; desde então entraram a fiação de sincronização, a correção
  da cor dos pinos da TV e dois fixes do E2E abaixo.)

## Sincronização Supabase (E2E pós-toggle Anonymous)
- API (script `%TEMP%\jdv-play-1d84c43f\e2e.mjs`): **12/12 PASS** —
  login anônimo ×2, `criar_sala`/`entrar_sala`, `sync-room` publicar como
  anfitrião, RLS (B não lê privado de A; cada um lê o seu), rejeição de
  segredo no payload público (400), RPC da TV sem saldo/cartão, estranho
  não lê a sala.
- Navegador 2 aparelhos (`supa-e2e.mjs`, sala real no Supabase): lobby
  sincroniza, turno da anfitriã publica, turno remoto da Bia executa no
  anfitrião e volta com saldo certo (conferido à mão: $46.000 e $322.000
  nas duas corridas), TV populada via RPC sem login.
- Bugs achados e corrigidos pelo E2E: (1) merge do anfitrião zerava o
  saldo alheio (placeholders públicos) — autoridade agora preserva o
  estado local; (2) polling local da TV sobrescrevia o estado da RPC —
  modo online usa só a RPC.
- Servido via `vite preview` porta 4399; navegador Chrome headless,
  contexto mobile 390×844 (TV em 1280×720).

## Onda 1 (build pré-correções)
- Script: `%TEMP%\jdv-play-1d84c43f\play2.mjs` — sala de 4, modo 1 aparelho,
  12 turnos com toques reais. Resultado: `TURNS=12`, `ERRORS=none`.
- Crítico fresco (subagente): **Overall 6/10**
  (Visual 6, Clareza 5, TV 4, Privacidade 6, Estabilidade 9).
  Relatório: `%TEMP%\jdv-play-1d84c43f\critic1.md`.

### Correções aplicadas a partir da onda 1
1. TV: pinos maiores com inicial do jogador e contorno branco; zoom da
   câmera ajustado (880×500).
2. Privacidade: feed/TV não narram mais valores de salário, juros, bolsa e
   promissórias (eventos grandes e valores impressos no tabuleiro seguem
   públicos, como no spec §2.4).
3. Roleta: último número permanece visível após "Continuar"; caixa menor.
4. Início: Conferir tabuleiro rebaixado para link de ferramenta do
   anfitrião; tela ganhou botão Voltar e textarea maior.
5. Jogadores: legenda das bolinhas; topo avisa "modo 1 aparelho" quando
   ligado; Minha vida mostra casado(a) de verdade (flag da casa T11).

## Onda 2 (build corrigido)
- Crítico fresco: **Overall 6/10** (Visual 6, Clareza 6, TV 5,
  Privacidade 6, Estabilidade 9) — relatório `%TEMP%\...\critic2.md`.
  Roleta vazia resolvida; TV ainda cortava (câmera de foco).

### Correções da onda 2
1. TV: mapa **inteiro sempre visível** (sem câmera que segue o carro — o
   spec diz "pode acompanhar", é opcional), casa da vez com contorno branco.
2. Cabeçalho do modo 1 aparelho honesto ("todos veem esta tela").
3. Link "Conferir tabuleiro" rebaixado a link discreto na Início.

## Onda 3 (build final, hash acima)
- Crítico fresco: **Overall 7/10** (Visual 7, Clareza 7, TV 8,
  Privacidade 6, Estabilidade 9) — relatório `%TEMP%\...\critic3.md`.
- Verificado: 159 casas visíveis sem cortes; os 4 pinos localizáveis
  contra o rodapé; casa da vez destacada; nenhuma regressão;
  `TURNS=12`, `ERRORS=none`.
- Restantes (aceitos/por design do spec): valores **impressos das casas**
  são públicos (§2.4 do spec exemplifica "Ana ganhou na loteria:
  +$96.000" como acontecimento público — saldos nunca são exibidos);
  apostas ficam abaixo da dobra com rolagem; janelas de 10s dos cartões
  são regra do spec. Mapa da TV "inteiro" ocupa só parte do painel em
  telas largas — leitura fina fica para a versão ilustrada futura.

## Evidências automatizadas
- Testes do motor: `npm test` → **59/59** (aceite 1–10 do spec, incl.
  S0→T1 em 6 passos Negócios / 14 Faculdade).
- Simulação: **1.000/1.000 partidas** de 4 jogadores terminaram
  (102.080 turnos, máx. 134/partida).
- Typecheck + build limpos; PWA gerado (manifest + service worker).

## Gate card (small mode)
| Gate | Status |
|---|---|
| Núcleo jogável ponta a ponta (sala→turnos→TV) | ✅ play2 ondas 1–2 |
| Sem erro de página em 12 turnos reais | ✅ ERRORS=none |
| Privacidade por tela (sem saldo alheio) | ✅ verificado em Jogadores/TV (onda 2) |
| Testes de aceite do motor | ✅ 59/59 |
| Simulação 1.000 partidas | ✅ 1000/1000 |
| Supabase dedicado aplicado | ❌ bloqueado (MCP sem permissão de criar) — `SUPABASE-SETUP.md` |
| Débito de apostas/duplo toque | ✅ coberto por design (recálculo especulativo) + testes |

## Refino pedido pelo usuário (narração + bifurcações + TV 3D-ish + visual do celular)

- **Critico solo (small mode, waiver de critic fresco nesta rodada):** passei
  pelos prints reais `r1-fork`, `r2-narracao-B`, `r3-tv-andando`, `r4-tv-pouso`
  e `r5-tv-overview` (em `%TEMP%\jdv-play-1d84c43f\`).
  - Pontos confirmados: prévia de destino legível nas duas opções da
    bifurcação inicial com pílula colorida da casa; narração da rodada no
    celular de quem não jogou; na TV, carro andando casa a casa com câmera
    seguindo, zoom de pouso na casa e roleta com o número.
  - Defeitos achados e corrigidos nesta passada: contraste da pílula
    verde/laranja; rótulo de rota atrás das casas; enquadramento da TV
    cortando a fileira final (proporção fixa do mapa no CSS resolveu).
  - Restante aceito: mapa inteiro em visão geral tem casas pequenas de
    propósito — a leitura fina acontece no zoom da rodada; casas de profissão
    na prévia assumem os passos extras (`viaProfissao`), bifurcações
    seguintes usam a política padrão do motor.
- **E2E online (2 celulares + TV, build final):** sala criada, segundo
  aparelho entrou, giro caiu na bifurcação S1 com prévia batendo com o pouso
  real nos dois caminhos testados (Faculdade→T1 via Artista; Faculdade→F6),
  narração `Ana jogou · giro N` apareceu no aparelho B, TV animou a rodada
  sem mostrar saldos, zero erro de página.
- **Testes:** `npm test` → **71/71** (64 motor/sync anteriores + 5 de prévia
  de bifurcação + 2 de narração pública/desfazer); `tsc -b` limpo; build ok.
