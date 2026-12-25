# Supabase do Jogo da Vida — estado final

## Onde está

- **Projeto `jogodavida`** na organização **RH**:
  ref `txaimkasqlxuetxtsmxm`, São Paulo (`sa-east-1`), Free, saudável.
  (NutriAssist AI e pokerface estão no limite de 2 projetos free ativos;
  este MCP não tem ferramenta de criar organização. Decidido: RH mesmo.)
- **Migrations 0001 + 0002 aplicadas**: 8 tabelas com RLS
  (saldo/cartões só do dono), RPCs de sala, view/RPC da TV sem segredos,
  Realtime ligado. Conferido via `list_tables`.
- **Edge Function `sync-room` ACTIVE**: publica projeção pública +
  fatias privadas (só o anfitrião escreve privados), varre segredo do
  payload público, resolve apostas no servidor.
- **Front**: [`.env.local`](.env.local) com URL + chave publishable do
  projeto (pública por design; `service_role` nunca vai ao front).
  Sincronização: sala via RPC, Realtime, turno executado no aparelho do
  anfitrião, saldo/cartões só na linha do dono, TV via RPC.

## Testado ✅ (depois do toggle Anonymous ligado pelo usuário)

- Via API (12/12): login anônimo ×2, `criar_sala`/`entrar_sala`,
  `sync-room` publicar como anfitrião, RLS (B não lê privado de A; cada
  um lê o seu), rejeição de segredo no público (HTTP 400), RPC da TV
  sem saldo/cartão, estranho não lê a sala.
- No navegador com 2 aparelhos simulados: lobby sincroniza, turno da
  anfitriã publica, turno remoto executa no anfitrião e volta com o
  saldo certo conferido à mão, TV populada via RPC sem login.
  Bugs achados e corrigidos: merge do anfitrião zerando saldo alheio;
  polling local da TV sobrescrevendo o estado da RPC.

## Falta só

- **Vercel** ✅ feito via GitHub (como pedido): repo
  [vini826/jogodavida](https://github.com/vini826/jogodavida) criado e
  enviado; projeto `vini826s-projects/jogodavida` criado pelo CLI já
  **conectado ao GitHub** (push na `main` = deploy automático), env do
  Supabase cadastradas em Production, deploy Ready em
  https://jogodavida.vercel.app.
  **Falta só o DNS do subdomínio** (a zona está no Registro.br —
  nameservers `b/c.sec.dns.br`): criar o registro
  `CNAME jogodavida → 50391847dd79f188.vercel-dns-017.com`
  em `vchiabai.com.br`. O domínio já está adicionado ao projeto na
  Vercel; assim que o CNAME propagar, `vercel domains verify
  jogodavida.vchiabai.com.br` fica verde e o app responde em
  https://jogodavida.vchiabai.com.br. (Esta conta Hostinger não tem
  `vchiabai.com.br` — só triunfoautogroup.com e cnw.online.)

> Plano Free pode pausar o projeto após ~7 dias sem uso: restaure no
> painel antes da partida; as salas salvas continuam no banco.
> Histórico: tabelas chegaram a ser aplicadas por engano meu no
> ControleDeGastos e foram removidas de lá (tabelas dele intactas; só
> restou uma Edge Function `sync-room` órfã, sem tabelas, inofensiva).
