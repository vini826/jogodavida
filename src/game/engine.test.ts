import { describe, expect, it } from "vitest";
import { BOARD, BOLSA_SPACES, PARE_SPACES, backwardPredecessor, getSpace, proxOf, reachableFrom, shortestPathLength } from "./board";
import {
  applyTurn, buyOffer, createGame, createWealthDeck, defaultAutoDecide, drawWealthCard, payObligatory, seededRng, useWealthCard,
} from "./engine";
import type { AutoDecide, GameState, Player } from "./types";
import { runSimulation } from "./simulate";

const rngDie = (n: number) => () => (n - 0.5) / 10;
function newGame(n = 2): GameState { return createGame(Array.from({ length: n }, (_, i) => `P${i + 1}`), seededRng(42)); }
function P(s: GameState, id = "p1"): Player { const p = s.players.find((x) => x.id === id); if (!p) throw new Error(id); return p; }
function place(s: GameState, id: string, pos: string, patch: Partial<Player> = {}): GameState {
  const p = P(s, id); p.pos = pos; Object.assign(p, patch); return s;
}
const profAssistente = { nome: "Assistente administrativo", salario: 12000 };
const hasEvent = (ev: TurnResult["events"], t: string, spaceId?: string) => ev.some((e) => e.type === t && (!spaceId || e.spaceId === spaceId));
type TurnResult = ReturnType<typeof applyTurn>;

describe("1) board: prox existe e tudo alcançável de S0", () => {
  it("todo prox/ant existe e toda casa é alcançável", () => {
    for (const sp of BOARD) {
      for (const nx of sp.prox) expect(getSpace(nx).id, `${sp.id}->${nx}`).toBe(nx);
      if (sp.ant) { expect(getSpace(sp.ant).id).toBe(sp.ant); expect(getSpace(sp.ant).prox).toContain(sp.id); }
    }
    const reach = reachableFrom("S0");
    expect(reach.size).toBe(BOARD.length);
    expect(BOARD.length).toBeGreaterThan(100);
  });
  it("casas PARE do board são T11/T22/U85", () => {
    expect([...PARE_SPACES].sort()).toEqual(["T11", "T22", "U85"]);
    expect([...BOLSA_SPACES].sort()).toEqual(["B1", "U19", "U47"]);
  });
});

describe("2) profissões levam a T1 contando `andar`; caminhos S0->T1", () => {
  function walkS0toT1(firstStep: string): number {
    let pos = "S0"; let steps = 0;
    while (pos !== "T1" && steps < 50) {
      const opts = proxOf(pos);
      pos = pos === "S1" ? firstStep : opts[0];
      steps++;
    }
    return steps;
  }
  it("S0->T1 por Negócios (N) = 6 passos; por Faculdade (F) = 14", () => {
    expect(walkS0toT1("N1")).toBe(6);
    expect(walkS0toT1("F1")).toBe(14);
  });
  const cases: Array<[string, string, string, string]> = [
    // [casa anterior, casa da profissão, nome, destino]
    ["N1", "N2", "Assistente administrativo", "T1"],
    ["F6", "F7", "Médico", "T1"],
    ["F7", "F8", "Artista", "T1"],
    ["F8", "F9", "Advogado", "T1"],
    ["F9", "F10", "Engenheiro", "T1"],
    ["F10", "F11", "Professor", "T1"],
  ];
  for (const [from, profSpace, nome, dest] of cases) {
    it(`parar em ${profSpace} (${nome}) anda exatamente até ${dest}`, () => {
      const s = place(newGame(), "p1", from, { money: 100000 });
      const r = applyTurn(s, "p1", 1, rngDie(1));
      expect(P(r.state).pos).toBe(dest);
      expect(P(r.state).profissao?.nome).toBe(nome);
      // T1 é pagamento: salário da nova profissão foi pago ao pousar/parar
      expect(P(r.state).money).toBeGreaterThan(100000);
    });
  }
  it("F12 (Diploma, andar=0 no board) fica em F12, a 1 passo de T1 — exceção documentada", () => {
    const ef = getSpace("F12").ef[0];
    expect(ef.t).toBe("prof"); if (ef.t === "prof") expect(ef.andar).toBe(0);
    expect(shortestPathLength("F12", "T1")).toBe(1);
    const s = place(newGame(), "p1", "F11", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1));
    expect(P(r.state).pos).toBe("F12");
    expect(P(r.state).profissao?.nome).toBe("Diploma universitário");
  });
  it("prof_extra pode ser recusado pela política (fica na profissão)", () => {
    const s = place(newGame(), "p1", "N1", { money: 100000 });
    const policy: AutoDecide = (d) => (d.kind === "prof_extra" ? false : true);
    const r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: policy });
    expect(P(r.state).pos).toBe("N2");
    expect(P(r.state).money).toBe(100000);
  });
});

describe("3) Dia do Pagamento: passando paga salário e juros; parando dá +1 carta", () => {
  it("passando paga salário, sem carta", () => {
    const s = place(newGame(), "p1", "T17", { money: 100, profissao: profAssistente });
    const r = applyTurn(s, "p1", 3, rngDie(1));
    expect(P(r.state).cartoes.length).toBe(0);
    const pag = r.events.find((e) => e.type === "pagamento" && e.spaceId === "T18");
    expect(pag?.amount).toBe(12000);
    expect(P(r.state).money).toBe(100 + 12000 + 96000); // T19 é só passagem (din só ao parar)
  });
  it("parando exatamente paga salário e dá +1 carta de riqueza", () => {
    const s = place(newGame(), "p1", "T17", { money: 100, profissao: profAssistente });
    const r = applyTurn(s, "p1", 1, rngDie(1));
    expect(P(r.state).pos).toBe("T18");
    expect(P(r.state).money).toBe(12100);
    expect(P(r.state).cartoes.length).toBe(1);
  });
  it("pagamento com juros passando: salário - $1.000/nota (spec 3.4)", () => {
    const s = place(newGame(), "p1", "U10", { money: 100000, profissao: profAssistente, notas: [{ id: "nX", valor: 25000, credito: 20000 }] });
    const r = applyTurn(s, "p1", 2, rngDie(1));
    expect(P(r.state).money).toBe(111000);
    expect(P(r.state).notas.length).toBe(1);
    expect(P(r.state).cartoes.length).toBe(0);
  });
  it("pagamento com juros parando: salário - juros + carta", () => {
    const s = place(newGame(), "p1", "U10", { money: 100000, profissao: profAssistente, notas: [{ id: "nX", valor: 25000, credito: 20000 }] });
    const r = applyTurn(s, "p1", 1, rngDie(1));
    expect(P(r.state).money).toBe(111000);
    expect(P(r.state).cartoes.length).toBe(1);
  });
});

describe("4) PARE interrompe e perde passos restantes", () => {
  it("T22: giro 3 para em T22 (não segue), paga a casa e recusa andar 1", () => {
    const s = place(newGame(), "p1", "T21", { money: 100000 });
    const policy: AutoDecide = (d) => (d.kind === "casa_andar1" ? false : true);
    const r = applyTurn(s, "p1", 3, rngDie(1), { autoDecide: policy });
    expect(hasEvent(r.events, "pare_stop", "T22")).toBe(true);
    expect(P(r.state).pos).toBe("T22");
    expect(P(r.state).money).toBe(60000);
  });
  it("T11 casamento: giro 5 pararia em T15 sem o PARE; lua de mel anda o giro do casamento", () => {
    const s = place(newGame(), "p1", "T10", { money: 100000 });
    const policy: AutoDecide = (d) => (d.kind === "casamento" ? true : true);
    const r = applyTurn(s, "p1", 5, rngDie(3), { autoDecide: policy });
    expect(hasEvent(r.events, "pare_stop", "T11")).toBe(true);
    expect(P(r.state).pos).toBe("T14"); // T11 + 3 (lua de mel), não T15
    expect(P(r.state).money).toBe(100000 + 2000 - 6000); // presente giro 3 = $2.000 (spec 3.11) - pouso T14
    expect(P(r.state, "p2").money).toBe(8000); // 10000 - 2000
  });
});

describe("5) IMPEDIDO X1", () => {
  const forkX1: AutoDecide = (d) => (d.kind === "fork" ? "X1" : true);
  it("terminar exatamente em X1 vai a U24 e cumpre U24 (-$100.000)", () => {
    const s = place(newGame(), "p1", "U22", { money: 200000 });
    const r = applyTurn(s, "p1", 2, rngDie(1), { autoDecide: forkX1 });
    expect(hasEvent(r.events, "impedido", "X1")).toBe(true);
    expect(P(r.state).pos).toBe("U24");
    expect(P(r.state).money).toBe(100000);
  });
  it("passar por X1 exige escolha de rota e nunca para em X1 (atalho)", () => {
    const s = place(newGame(), "p1", "U23", { money: 100000, profissao: profAssistente });
    const r = applyTurn(s, "p1", 3, rngDie(1), { autoDecide: forkX1 });
    expect(r.events.some((e) => e.type === "step" && e.spaceId === "X1")).toBe(true);
    expect(hasEvent(r.events, "impedido")).toBe(false);
    expect(P(r.state).pos).not.toBe("X1");
    expect(P(r.state).pos).toBe("X3");
    expect(P(r.state).money).toBe(112000); // X2 pagamento passando
  });
  it("rota longa U24.. passa por U24 sem cumprir e para em U25", () => {
    const s = place(newGame(), "p1", "U23", { money: 100000, profissao: profAssistente });
    const policy: AutoDecide = (d) => (d.kind === "fork" ? "U24" : true);
    const r = applyTurn(s, "p1", 2, rngDie(1), { autoDecide: policy });
    expect(P(r.state).pos).toBe("U25");
    expect(P(r.state).money).toBe(112000); // só o pagamento de U25; U24 não cumpriu na passagem
  });
});

describe("6) U59 pedágio/volta 15", () => {
  it("parar em U59 volta exatamente 15 para U44 sem cumprir U44 e sem pedágio/dono", () => {
    const s = place(newGame(), "p1", "U58", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1));
    expect(P(r.state).pos).toBe("U44");
    expect(P(r.state).money).toBe(100000);
    expect(r.state.tollOwnerQueue).toEqual([]);
    expect(hasEvent(r.events, "pedagio_skip_on_land", "U59")).toBe(true);
  });
  it("passar: 1º vira dono, seguintes pagam $24.000 ao dono e entram na fila; falido sai da frente", () => {
    let s = newGame(3);
    place(s, "p1", "U58", { money: 100000 });
    let r = applyTurn(s, "p1", 2, rngDie(1)); s = r.state;
    expect(s.tollOwnerQueue).toEqual(["p1"]);
    place(s, "p1", "S0", {}); // libera U60 p/ o próximo não ser empurrado à ocupação
    place(s, "p2", "U58", { money: 100000 });
    r = applyTurn(s, "p2", 2, rngDie(1)); s = r.state;
    expect(s.tollOwnerQueue).toEqual(["p1", "p2"]);
    expect(P(s, "p1").money).toBe(124000);
    expect(P(s, "p2").money).toBe(76000);
    place(s, "p2", "S0", {});
    place(s, "p3", "U58", { money: 100000 });
    r = applyTurn(s, "p3", 2, rngDie(1)); s = r.state;
    expect(s.tollOwnerQueue).toEqual(["p1", "p2", "p3"]);
    P(s, "p1").status = "falido";
    const p2Before = P(s, "p2").money;
    place(s, "p3", "U58", {});
    r = applyTurn(s, "p3", 2, rngDie(1)); s = r.state;
    expect(s.tollOwnerQueue).toEqual(["p2", "p3"]);
    expect(P(s, "p2").money).toBe(p2Before + 24000);
  });
});

describe("7) casa ocupada empurra; 8) para trás continua para trás", () => {
  it("ocupada (não-multi) empurra para a próxima livre e cumpre só a final", () => {
    let s = newGame();
    place(s, "p2", "T3", { money: 5000 });
    place(s, "p1", "T2", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(hasEvent(r.events, "occupied_push", "T3")).toBe(true);
    expect(P(s).pos).toBe("T4");
    expect(P(s).money).toBe(70000); // T4 -$30.000; T3 +$24.000 não recebido
  });
  it("casa multi (T11) pode ser compartilhada", () => {
    let s = newGame();
    place(s, "p2", "T11", { money: 5000 });
    place(s, "p1", "T10", { money: 100000 });
    const policy: AutoDecide = (d) => (d.kind === "casamento" ? false : true);
    const r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: policy }); s = r.state;
    expect(P(s).pos).toBe("T11");
    expect(P(s, "p2").pos).toBe("T11");
  });
  it("volta para casa ocupada continua para trás (U44 ocupada -> U43, sem cumprir)", () => {
    let s = newGame();
    place(s, "p2", "U44", { money: 5000 });
    place(s, "p1", "U58", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).pos).toBe("U43");
    expect(P(s).money).toBe(100000);
  });
  it("backward usa `ant` nos merges e não passa de S0", () => {
    expect(backwardPredecessor("T1")).toBe("N4");
    expect(backwardPredecessor("U31")).toBe("X4");
    expect(backwardPredecessor("U1")).toBe("A6");
    let s = newGame();
    place(s, "p2", "T1", { money: 100000 });
    place(s, "p1", "T30", { money: 100000 });
    const policy: AutoDecide = (d) => (d.kind === "vinganca_alvo" ? "p2" : true);
    const r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: policy }); s = r.state;
    expect(P(s, "p2").pos).toBe("S0"); // 10 para trás a partir de T1, teto S0
    const back = r.events.find((e) => e.type === "backward_move");
    expect((back?.path as string[])[0]).toBe("N4");
    expect(P(s, "p2").money).toBe(100000); // N1 (-$1.000) não cumpriu na volta
  });
});

describe("9) vingança e promissórias proibidas", () => {
  const vingP2: AutoDecide = (d) => (d.kind === "vinganca_alvo" ? "p2" : true);
  it("alvo com saldo >= $200.000 paga $200.000 (sem promissória)", () => {
    let s = newGame();
    place(s, "p2", "U50", { money: 250000 });
    place(s, "p1", "T30", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: vingP2 }); s = r.state;
    expect(hasEvent(r.events, "vinganca_paid", "T31")).toBe(true);
    expect(P(s).money).toBe(300000);
    expect(P(s, "p2").money).toBe(50000);
    expect(P(s, "p2").notas.length).toBe(0);
  });
  it("alvo sem $200.000 volta 10, sem pegar promissória, sem pagar", () => {
    let s = newGame();
    place(s, "p2", "U50", { money: 100000 });
    place(s, "p1", "T30", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: vingP2 }); s = r.state;
    expect(P(s, "p2").pos).toBe("U40");
    expect(P(s, "p2").money).toBe(100000);
    expect(P(s, "p2").notas.length).toBe(0);
    expect(P(s).money).toBe(100000);
  });
  it("payObligatory emite promissória $20k crédito/$25k dívida se faltar saldo", () => {
    const s = place(newGame(), "p1", "S0", { money: 10000 });
    const r = payObligatory(s, "p1", 30000);
    expect(P(r.state).money).toBe(0);
    expect(P(r.state).notas.length).toBe(1);
    expect(P(r.state).notas[0]).toMatchObject({ valor: 25000, credito: 20000 });
    expect(r.events.some((e) => e.type === "note_issued")).toBe(true);
  });
  it("payObligatory com allowNotes:false nunca emite (vingança/aposta)", () => {
    const s = place(newGame(), "p1", "S0", { money: 10000 });
    const r = payObligatory(s, "p1", 30000, { allowNotes: false });
    expect(P(r.state).notas.length).toBe(0);
    expect(P(r.state).money).toBe(0);
    expect(r.events.some((e) => e.type === "pay_shortfall")).toBe(true);
  });
});

describe("10) efeitos: dinheiro, ofertas/seguros/ações e condições", () => {
  it("din simples", () => {
    const s = place(newGame(), "p1", "T2", { money: 1000 });
    const r = applyTurn(s, "p1", 1, rngDie(1));
    expect(P(r.state).pos).toBe("T3"); expect(P(r.state).money).toBe(25000);
  });
  it("oferta seguro de vida (T6) compra 1x; já ter seguro bloqueia nova cobrança", () => {
    let s = place(newGame(), "p1", "T5", { money: 100000 });
    let r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).money).toBe(90000); expect(P(s).seguros.vida).toBe(true);
    place(s, "p1", "T5", {});
    r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).money).toBe(90000); expect(P(s).seguros.vida).toBe(true);
  });
  it("oferta de ação (T34): compra no máx. 1", () => {
    let s = place(newGame(), "p1", "T33", { money: 100000, profissao: profAssistente });
    let r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).acoes).toBe(1); expect(P(s).money).toBe(50000);
    place(s, "p1", "T33", {});
    r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).acoes).toBe(1); expect(P(s).money).toBe(50000);
  });
  it("seguro de carro na S0 via buyOffer ($1.000 do board)", () => {
    const s = place(newGame(), "p1", "S0", { money: 10000 });
    const r = buyOffer(s, "p1", "seguro_carro", 1000);
    expect(r.bought).toBe(true);
    expect(P(r.state).money).toBe(9000); expect(P(r.state).seguros.carro).toBe(true);
    const again = buyOffer(r.state, "p1", "seguro_carro", 1000);
    expect(again.bought).toBe(false); expect(P(again.state).money).toBe(9000);
  });
  it("sem_seguro paga só sem seguro; com_seguro recebe só com seguro; perde_seguro zera", () => {
    let s = place(newGame(), "p1", "T14", { money: 100000 });
    let r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).money).toBe(88000); // T15 -$12.000 sem seguro carro
    place(s, "p1", "T14", { seguros: { carro: true, vida: false, casa: false } });
    r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).money).toBe(88000);
    place(s, "p1", "U11", { seguros: { carro: true, vida: true, casa: false } });
    r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).money).toBe(158000); // U12 +$70.000 com seguro vida
    place(s, "p1", "U20", { seguros: { carro: true, vida: true, casa: false } });
    r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: () => "none" }); s = r.state;
    expect(P(s).seguros.carro).toBe(false);
  });
  it("acoes: paga/recebe só se tiver ação", () => {
    let s = place(newGame(), "p1", "A3", { money: 100000, acoes: 1 });
    let r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).money).toBe(78000); // A4 -$22.000
    place(s, "p1", "A3", { acoes: 0 });
    r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).money).toBe(78000);
  });
  it("pular: marca skip e o próximo turno é consumido sem mover", () => {
    let s = place(newGame(), "p1", "F3", { money: 100000 });
    let r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).pos).toBe("F4"); expect(P(s).skipNext).toBe(true);
    r = applyTurn(s, "p1", 5, rngDie(1)); s = r.state;
    expect(P(s).pos).toBe("F4"); expect(P(s).skipNext).toBe(false);
    expect(hasEvent(r.events, "turn_skipped")).toBe(true);
  });
  it("girar_de_novo (S1) gira de novo e move pelo fork escolhido", () => {
    const s = place(newGame(), "p1", "S0", { money: 10000 });
    const policy: AutoDecide = (d) => (d.kind === "fork" ? "F1" : true);
    const r = applyTurn(s, "p1", 1, rngDie(2), { autoDecide: policy });
    expect(hasEvent(r.events, "girar_de_novo_roll")).toBe(true);
    expect(P(r.state).pos).toBe("F2");
    expect(P(r.state).money).toBe(13000);
  });
  it("girar_x paga $1.000 x giro", () => {
    const s = place(newGame(), "p1", "T35", { money: 100000 });
    const policy: AutoDecide = (d) => (d.kind === "fork" ? "A1" : true);
    const r = applyTurn(s, "p1", 1, rngDie(5), { autoDecide: policy });
    expect(P(r.state).money).toBe(105000); expect(P(r.state).pos).toBe("A1");
  });
  it("se_girou paga só quando pousa com o nº do giro (U37 n=3 alcançável; A6 n=8 idem no motor)", () => {
    const s = place(newGame(), "p1", "U36", { money: 100000 });
    const r1 = applyTurn(s, "p1", 1, rngDie(1)); // giro 1 pousa em U37, n=3 não paga
    expect(P(r1.state).pos).toBe("U37"); expect(P(r1.state).money).toBe(100000);
    const s3 = place(newGame(), "p1", "U34", { money: 100000 });
    const r3 = applyTurn(s3, "p1", 3, rngDie(1)); // giro 3 pousa em U37
    expect(P(r3.state).pos).toBe("U37"); expect(P(r3.state).money).toBe(130000);
    const sA = place(newGame(), "p1", "A5", { money: 100000 });
    const rA = applyTurn(sA, "p1", 1, rngDie(1)); // giro 1 pousa em A6, n=8 não paga
    expect(P(rA.state).pos).toBe("A6"); expect(P(rA.state).money).toBe(100000);
  });
  it("meio_salario paga metade do salário", () => {
    const s = place(newGame(), "p1", "T32", { money: 100000, profissao: profAssistente });
    const r = applyTurn(s, "p1", 1, rngDie(1));
    expect(P(r.state).pos).toBe("T33"); expect(P(r.state).money).toBe(94000);
  });
  it("filhos: +$1.000/alvo por filho de cada adversário ativo", () => {
    let s = newGame(3);
    place(s, "p3", "S0", { money: 777, status: "falido" });
    place(s, "p2", "S0", { money: 100000 });
    place(s, "p1", "T25", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).pos).toBe("T26"); expect(P(s).filhos).toBe(1);
    expect(P(s).money).toBe(101000);
    expect(P(s, "p2").money).toBe(99000);
    expect(P(s, "p3").money).toBe(777);
  });
  it("aniversario: $1.000 de cada adversário ativo", () => {
    let s = newGame(3);
    place(s, "p1", "T1", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1)); s = r.state;
    expect(P(s).money).toBe(102000);
    expect(P(s, "p2").money).toBe(9000);
    expect(P(s, "p3").money).toBe(9000);
  });
  it("sorte guardar: +$20.000", () => {
    const s = place(newGame(), "p1", "T24", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: () => "guardar" });
    expect(P(r.state).money).toBe(120000);
  });
  it("sorte apostar (2 números x $10k, sem promissória): acerto paga $300.000", () => {
    const s = place(newGame(), "p1", "T24", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(3), { autoDecide: () => "apostar:3,7" });
    expect(P(r.state).money).toBe(380000);
    expect(P(r.state).notas.length).toBe(0);
  });
  it("sorte apostar sem saldo cai no seguro (promissória proibida p/ aposta); 3 números é recusado", () => {
    let s = place(newGame(), "p1", "T24", { money: 10000 });
    let r = applyTurn(s, "p1", 1, rngDie(3), { autoDecide: () => "apostar:3,7" }); s = r.state;
    expect(P(s).money).toBe(30000); expect(P(s).notas.length).toBe(0);
    place(s, "p1", "T24", {});
    r = applyTurn(s, "p1", 1, rngDie(3), { autoDecide: () => "apostar:1,2,3" }); s = r.state;
    expect(P(s).money).toBe(50000); // inválido -> seguro +$20k, sem custo de aposta
  });
  it("casa: paga $40.000 e pode andar 1 até a oferta do seguro de casa", () => {
    const s = place(newGame(), "p1", "T21", { money: 100000 });
    const r = applyTurn(s, "p1", 1, rngDie(1));
    expect(P(r.state).pos).toBe("T23");
    expect(P(r.state).money).toBe(50000);
    expect(P(r.state).seguros.casa).toBe(true);
  });
  it("enchente: volta a S0 mantendo profissão/seguros/ações/filhos/notas/cartas e saldo", () => {
    const card = { id: "wc-x", tipo: "isencao" as const };
    const s = place(newGame(), "p1", "T6", {
      money: 50000, profissao: profAssistente, seguros: { carro: true, vida: true, casa: false },
      acoes: 1, filhos: 2, notas: [{ id: "nX", valor: 25000, credito: 20000 }], cartoes: [card],
    });
    const r = applyTurn(s, "p1", 1, rngDie(1));
    expect(P(r.state).pos).toBe("S0");
    expect(P(r.state).money).toBe(50000);
    expect(P(r.state).profissao?.nome).toBe("Assistente administrativo");
    expect(P(r.state).seguros.vida).toBe(true);
    expect(P(r.state).acoes).toBe(1); expect(P(r.state).filhos).toBe(2);
    expect(P(r.state).notas.length).toBe(1); expect(P(r.state).cartoes.length).toBe(1);
  });
  it("bolsa passando/parando com ação: 1-3 -$60k, 7-10 +$120k; sem ação nada", () => {
    const forkB1: AutoDecide = (d) => (d.kind === "fork" ? "B1" : true);
    let s = place(newGame(), "p1", "T35", { money: 100000, acoes: 1 });
    let r = applyTurn(s, "p1", 2, rngDie(2), { autoDecide: forkB1 }); s = r.state;
    expect(P(s).pos).toBe("B2"); expect(P(s).money).toBe(520000); // -60k bolsa passando +480k B2
    s = place(newGame(), "p1", "T35", { money: 100000, acoes: 1 });
    r = applyTurn(s, "p1", 1, rngDie(8), { autoDecide: forkB1 }); s = r.state;
    expect(P(s).pos).toBe("B1"); expect(P(s).money).toBe(220000); // pouso em B1, giro 8
    s = place(newGame(), "p1", "T35", { money: 100000, acoes: 0 });
    r = applyTurn(s, "p1", 1, rngDie(8), { autoDecide: forkB1 }); s = r.state;
    expect(P(s).pos).toBe("B1"); expect(P(s).money).toBe(100000);
  });
});

describe("10b) juízo, milionário e número da sorte", () => {
  const juizoMil = (extra: Partial<Record<string, unknown>> = {}): AutoDecide => (d) => {
    if (d.kind === "juizo") return (extra.juizo as string) ?? "milionario";
    if (d.kind === "milionario_numero") return (extra.numero as number) ?? 7;
    return true;
  };
  it("juízo milionário: +$48k/filho, paga notas $25k, percorre M1..M4, 1º recebe $240k e define nº", () => {
    const s = place(newGame(), "p1", "U84", {
      money: 100000, filhos: 2, notas: [{ id: "nX", valor: 25000, credito: 20000 }],
    });
    const r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: juizoMil() });
    expect(hasEvent(r.events, "pare_stop", "U85")).toBe(true);
    expect(P(r.state).pos).toBe("M4");
    expect(P(r.state).status).toBe("milionario");
    expect(P(r.state).notas.length).toBe(0);
    expect(r.state.firstMillionaireId).toBe("p1");
    expect(r.state.luckyNumber).toBe(7);
    expect(P(r.state).money).toBe(100000 + 96000 - 25000 - 20000 + 240000);
  });
  it("juízo magnata tudo-ou-nada: giro 10 vence, senão falido", () => {
    let s = place(newGame(), "p1", "U84", { money: 100000 });
    let r = applyTurn(s, "p1", 1, rngDie(10), { autoDecide: juizoMil({ juizo: "magnata" }) }); s = r.state;
    expect(P(s).status).toBe("magnata");
    s = place(newGame(), "p1", "U84", { money: 100000 });
    r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: juizoMil({ juizo: "magnata" }) }); s = r.state;
    expect(P(s).status).toBe("falido");
  });
  it("2º milionário não recebe os $240k nem redefine o nº", () => {
    let s = newGame();
    s.firstMillionaireId = "p2"; s.luckyNumber = 7;
    place(s, "p1", "U84", { money: 100000, filhos: 2 });
    const r = applyTurn(s, "p1", 1, rngDie(1), { autoDecide: juizoMil() }); s = r.state;
    expect(P(s).status).toBe("milionario");
    expect(P(s).money).toBe(100000 + 96000 - 20000); // sem +240k, sem notas
    expect(s.firstMillionaireId).toBe("p2"); expect(s.luckyNumber).toBe(7);
  });
  it("número da sorte cobra $24.000 do 1º milionário de quem tirar esse nº no giro principal", () => {
    let s = newGame();
    s.firstMillionaireId = "p2"; s.luckyNumber = 8;
    place(s, "p1", "U42", { money: 100000 });
    const r = applyTurn(s, "p1", 8, rngDie(1)); s = r.state;
    expect(hasEvent(r.events, "lucky_number_charge")).toBe(true);
    expect(P(s, "p2").money).toBe(34000); // 10000 + 24000
    expect(P(s).money).toBe(88000); // 100000 - 24000 + 12000 (U50)
  });
});

describe("cartões de riqueza e imutabilidade", () => {
  it("deck tem 8+8+8 embaralhado; draw e uso devolve ao fim", () => {
    const deck = createWealthDeck(seededRng(7));
    expect(deck.length).toBe(24);
    for (const t of ["dividindo_lucros", "dividendo_despesa", "isencao"] as const) {
      expect(deck.filter((c) => c.tipo === t).length).toBe(8);
    }
    const s = place(newGame(), "p1", "S0", { money: 100000, cartoes: [{ id: "wc-d", tipo: "dividendo_despesa" }] });
    const before = s.wealthDeck.length;
    const r = useWealthCard(s, "p1", "wc-d");
    expect(P(r.state).money).toBe(136000);
    expect(P(r.state).cartoes.length).toBe(0);
    expect(r.state.wealthDeck.length).toBe(before + 1);
    expect(r.state.wealthDeck[r.state.wealthDeck.length - 1].id).toBe("wc-d");
    const d = drawWealthCard(r.state, "p1");
    expect(P(d.state).cartoes.length).toBe(1);
    expect(d.state.wealthDeck.length).toBe(before);
  });
  it("dividindo_lucros cobra $12.000 de cada ativo; isencao cancela a próxima obrigação", () => {
    let s = newGame(3);
    place(s, "p2", "S0", { money: 100000 }); place(s, "p3", "S0", { money: 100000 });
    place(s, "p1", "S0", { money: 100000, cartoes: [{ id: "wc-a", tipo: "dividindo_lucros" }] });
    let r = useWealthCard(s, "p1", "wc-a"); s = r.state;
    expect(P(s).money).toBe(124000);
    expect(P(s, "p2").money).toBe(88000); expect(P(s, "p3").money).toBe(88000);
    place(s, "p1", "S0", { cartoes: [{ id: "wc-i", tipo: "isencao" }] });
    r = useWealthCard(s, "p1", "wc-i"); s = r.state;
    expect(P(s).isencaoAtiva).toBe(true);
    const moneyBefore = P(s).money;
    r = payObligatory(s, "p1", 50000); s = r.state;
    expect(P(s).money).toBe(moneyBefore);
    expect(P(s).isencaoAtiva).toBe(false);
    expect(P(s).notas.length).toBe(0);
  });
  it("applyTurn não muta o estado de entrada", () => {
    const s = place(newGame(), "p1", "T2", { money: 1000 });
    applyTurn(s, "p1", 1, rngDie(1));
    expect(P(s).pos).toBe("T2"); expect(P(s).money).toBe(1000);
  });
});

describe("spec 3.3: profissão inicial por caminho", () => {
  it("escolher Negócios dá Assistente $12.000 mesmo sem parar em N2", () => {
    const s = place(newGame(), "p1", "S0", {});
    const policy: AutoDecide = (d) => (d.kind === "fork" ? "N1" : defaultAutoDecide(d, rngDie(1)));
    const r = applyTurn(s, "p1", 2, rngDie(1), { autoDecide: policy });
    expect(P(r.state).pos).toBe("N1"); // S0->S1->N1, sem parar em N2
    expect(P(r.state).profissao).toEqual({ nome: "Assistente administrativo", salario: 12000 });
  });
  it("sair da faculdade sem parar em profissão dá Diploma $16.000", () => {
    const s = place(newGame(), "p1", "F11", { profissao: null });
    const r = applyTurn(s, "p1", 2, rngDie(1)); // F11->F12->T1 (para em T1, sem parar em F12)
    expect(P(r.state).profissao?.nome).toBe("Diploma universitário");
    expect(P(r.state).profissao?.salario).toBe(16000);
    expect(P(r.state).money).toBe(26000); // T1 (parada) paga salário do diploma; F12 é só passagem
  });
});

describe("refino) prévia de destino nas bifurcações", () => {
  function captureFork(s: GameState, roll: number, choose: (options: string[]) => string) {
    let preview: Array<import("./types").ForkOptionPreview> | undefined;
    let stepsRemaining: number | undefined;
    const policy: AutoDecide = (d, rng) => {
      if (d.kind === "fork" && preview === undefined) {
        preview = [...(d.preview ?? [])];
        stepsRemaining = d.stepsRemaining;
        return choose(d.options);
      }
      return defaultAutoDecide(d, rng);
    };
    const r = applyTurn(s, "p1", roll, rngDie(5), { autoDecide: policy });
    return { r, preview: preview ?? [], stepsRemaining };
  }

  it("S1 com giro 8: prévia de cada caminho bate com o pouso real (incl. profissão+andar)", () => {
    for (const opt of ["N1", "F1"]) {
      const s = newGame();
      const { r, preview, stepsRemaining } = captureFork(s, 8, () => opt);
      expect(stepsRemaining).toBe(7);
      const pv = preview.find((x) => x.option === opt)!;
      expect(pv).toBeTruthy();
      expect(pv.landingTexto).toBe(getSpace(pv.landingId).texto);
      expect(P(r.state).pos).toBe(pv.landingId);
    }
    const neg = captureFork(newGame(), 8, () => "N1").preview;
    expect(neg.find((x) => x.option === "N1")!.landingId).toBe("T3");
    const fac = captureFork(newGame(), 8, () => "F1").preview;
    const pvF = fac.find((x) => x.option === "F1")!;
    expect(pvF.viaProfissao).toBe("Médico");
    expect(pvF.landingId).toBe("T1");
  });

  it("T35: prévia distingue Rota A da Rota B", () => {
    const s1 = place(newGame(), "p1", "T34");
    const a = captureFork(s1, 2, () => "A1");
    expect(a.preview.find((x) => x.option === "A1")!.landingId).toBe("A1");
    expect(a.preview.find((x) => x.option === "B1")!.landingId).toBe("B1");
    expect(P(a.r.state).pos).toBe("A1");
  });

  it("U23 terminando exatamente no IMPEDIDO: opção X1 bloqueada e pouso em U24", () => {
    const s1 = place(newGame(), "p1", "U22", { money: 500000 });
    const { r, preview, stepsRemaining } = captureFork(s1, 2, () => "X1");
    expect(stepsRemaining).toBe(1);
    const pvX = preview.find((x) => x.option === "X1")!;
    expect(pvX.blocked).toBe(true);
    expect(pvX.landingId).toBe("U24");
    expect(P(r.state).pos).toBe("U24");
  });

  it("U23 passando pelo IMPEDIDO: atalho livre, pouso em X2", () => {
    const s1 = place(newGame(), "p1", "U22", { money: 500000 });
    const { r, preview } = captureFork(s1, 3, () => "X1");
    const pvX = preview.find((x) => x.option === "X1")!;
    expect(pvX.blocked).toBeFalsy();
    expect(pvX.landingId).toBe("X2");
    expect(P(r.state).pos).toBe("X2");
  });

  it("prévia avisa casa ocupada empurrando para a próxima livre", () => {
    const s = newGame();
    place(s, "p1", "S0");
    place(s, "p2", "F2");
    const { preview } = captureFork(s, 3, () => "F1");
    const pv = preview.find((x) => x.option === "F1")!;
    expect(pv.landingId).toBe("F3");
    expect(pv.occupiedPush).toBe(true);
  });
});

describe("simulate", () => {
  it("runSimulation termina uma partida automática de 2 jogadores", () => {
    const sum = runSimulation({ players: 2, games: 1, seed: 7, maxTurnsPerGame: 100000 });
    expect(sum.games).toBe(1);
    expect(sum.finishedGames).toBe(1);
    expect(sum.results[0].turns).toBeGreaterThan(0);
    expect(sum.results[0].statuses.jogando).toBe(0);
  });
});



