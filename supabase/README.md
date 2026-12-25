# Supabase — Jogo da Vida

Backend: Postgres + Auth anônimo + RLS + Realtime + Edge Functions.
O schema mora em [`migrations/0001_jogodavida.sql`](migrations/0001_jogodavida.sql)
e a Edge Function esqueleto em [`functions/apply-action/index.ts`](functions/apply-action/index.ts).

> ⚠️ **Projeto dedicado.** Crie um projeto **novo**, só para este jogo.
> **Não** reutilize projetos de outros apps (ex.: o `ControleDeGastos` existente).

---

## 1. Criar o projeto novo (no seu navegador, ~3 min)

1. Abra [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**.
2. **Organization:** a sua. **Name:** `jogodavida`.
3. **Database password:** crie uma senha forte e **guarde** (só serve para acesso direto ao banco; o app não a usa).
4. **Region:** `sa-east-1` (São Paulo) — menor latência para o Brasil.
5. **Plan:** Free. Confirme o custo exibido (free = $0). Aguarde ficar **Active / healthy** (alguns minutos).

## 2. Ligar o login anônimo

O jogo não tem senha: cada aparelho entra como usuário anônimo e ganha um assento.

1. No projeto novo: **Authentication → Sign In / Providers → Anonymous sign-ins → Enable**.
2. Pronto. O front chama `supabase.auth.signInAnonymously()` e o `auth.uid()` identifica o assento.

## 3. Aplicar a migration

Escolha **um** dos caminhos:

**Opção A — SQL Editor (sem instalar nada):**
1. **SQL Editor → New query**.
2. Cole o conteúdo inteiro de `supabase/migrations/0001_jogodavida.sql`.
3. **Run**. Deve terminar sem erro (os `notice` de realtime são inofensivos).
4. Rode o teste manual comentado no fim do SQL (cria sala, entra, confere a TV).

**Opção B — CLI** (requer [Supabase CLI](https://supabase.com/docs/guides/cli) instalado):
```powershell
supabase link --project-ref <project-ref-do-jogodavida>
supabase db push
```

Aplicar **uma vez só**. Para mudar o schema depois, crie uma nova migration numerada — não edite a `0001` já aplicada.

## 4. Variáveis do front (Vite)

No projeto, **Settings → API** copie Project URL e anon key. No `.env.local` da raiz do app:

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon public key>
```

- A **anon key é pública por desenho** — quem protege os dados é a **RLS**, não o segredo.
- 🔴 **NUNCA** coloque a **service_role key** no front, em variável `VITE_*` ou no git.
  Ela ignora a RLS inteira e só existe no servidor (Edge Functions).
- Na Vercel, cadastre as duas `VITE_*` em Settings → Environment Variables.

## 5. Edge Function `apply-action`

```powershell
supabase link --project-ref <project-ref>
supabase functions deploy apply-action
```

Nas Edge Functions, `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` já vêm injetadas — nada a configurar.
Se um dia precisar de outro segredo: `supabase secrets set CHAVE=valor` (nunca no front).

## 6. Como o jogo usa isto (resumo)

| Peça | Uso |
|---|---|
| `criar_sala(nome)` / `entrar_sala(codigo, nome)` | RPCs de entrada; código de 6 letras, máx. 8 jogadores |
| `aplicar_acao(sala, acao, payload, versao, idempotency_key)` | Única escrita no jogo: valida membro/ator, versão otimista, idempotência; inválido = exceção e nada grava |
| `estado_privado` + `extrato` | **Segredo**: RLS só-dono. Nem outro jogador, nem o anfitrião, nem a TV leem |
| `vw_estado_publico` / `obter_estado_tv(codigo)` | **TV/projetor**: posição, profissão, turno — sem saldo nem cartões |
| `decisoes_pendentes` | Fila "sua vez de decidir", visível só para aquele jogador |
| Realtime | `salas`, `estado_publico`, `jogadores`, `eventos`, `apostas` (segredos fora do canal) |

Dinheiro é sempre **inteiro** (`bigint`). Status da sala: `lobby → jogando → finalizada`.

## 7. Limites e pausa do plano Free (leia antes de depender)

- **Pausa por inatividade:** projeto free é **suspenso após ~7 dias sem uso** (o banco dorme e o app fica fora do ar até você restaurar no dashboard — leva minutos e os dados ficam). Para jogo de família esporádico, restaure **no dia da partida**.
- **Banco:** 500 MB (sobra muito para este jogo). **Realtime/Edge Functions** têm cotas mensais de mensagens/invocações no free — suficientes para partidas casuais, insuficientes para streaming público.
- **Usuários anônimos** consomem o limite de usuários do plano (acompanhe em Authentication → Users).
- Se bater no limite, o caminho é o plano pago do projeto (confirme o valor no dashboard antes).

## 8. Problemas comuns

- **`sem_login` nas RPCs** → o login anônimo não foi ligado (passo 2) ou o front não chamou `signInAnonymously()` antes.
- **`versao_desatualizada`** → duas ações ao mesmo tempo; o cliente deve reler a sala (`versao`) e repetir com a nova versão. Retry seguro usa a **mesma** `idempotency_key` (o servidor devolve `duplicado: true` sem reaplicar).
- **TV vazia** → a TV chama `obter_estado_tv(codigo)` ou lê `vw_estado_publico` filtrando pelo `codigo`/`sala_id`. Ela não precisa de assento.
- **Esqueci a senha do banco** → só afeta acesso direto; o app usa URL + anon key. Dá para resetar em Settings → Database.
