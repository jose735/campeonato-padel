/**
 * Pruebas del motor de pronósticos contra los ejemplos del documento
 * "Formula de pronosticos Padel". Ejecutar con: npm run test:prediction
 */
import assert from "node:assert/strict";
import {
  type HistoryMatch,
  confidenceFactor,
  combinedPerformance,
  convertResultsPerformance,
  expectedResult,
  individualRecord,
  outcomeFromPointProbability,
  pairRecord,
  predictMatch,
  rivalRecord,
  roundPercentages,
  historyCorrectionFactor,
  correctedDistribution,
  outcomeFromDistribution,
  confidenceScore,
  confidenceLevel,
} from "../src/lib/prediction/predictionEngine.ts";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}
const near = (actual: number, expected: number, tol = 0.005, msg?: string) =>
  assert.ok(Math.abs(actual - expected) <= tol, msg ?? `${actual} ≉ ${expected}`);

test("Sección 8: probabilidades de victoria/empate/derrota", () => {
  const cases: [number, number, number, number, number][] = [
    [0.5, 16, 40.18, 19.64, 40.18],
    [0.5, 24, 41.94, 16.12, 41.94],
    [0.55, 16, 56.29, 18.12, 25.59],
    [0.55, 24, 61.51, 14.29, 24.2],
    [0.6, 16, 71.61, 14.17, 14.23],
    [0.6, 24, 78.7, 9.88, 11.43],
  ];
  for (const [p, n, w, e, l] of cases) {
    const r = outcomeFromPointProbability(p, n);
    near(r.winA, w, 0.006, `victoria p=${p} N=${n}: ${r.winA}`);
    near(r.draw, e, 0.006, `empate p=${p} N=${n}: ${r.draw}`);
    near(r.winB, l, 0.006, `derrota p=${p} N=${n}: ${r.winB}`);
  }
});

test("Sección 9: marcador más probable (con empates)", () => {
  const cases: [number, string, string][] = [
    [0.3, "5-11", "7-17"],
    [0.4, "6-10", "9-15|10-14"],
    [0.45, "7-9", "11-13"],
    [0.5, "8-8", "12-12"],
    [0.55, "9-7", "13-11"],
    [0.6, "10-6", "14-10|15-9"],
    [0.65, "11-5", "16-8"],
    [0.7, "11-5", "17-7"],
    [0.8, "13-3", "19-5|20-4"],
  ];
  const fmt = (p: number, n: number) =>
    outcomeFromPointProbability(p, n)
      .scores.map((s) => `${s.scoreA}-${s.scoreB}`)
      .join("|");
  for (const [p, s16, s24] of cases) {
    assert.equal(fmt(p, 16), s16, `16 pts p=${p}`);
    assert.equal(fmt(p, 24), s24, `24 pts p=${p}`);
  }
});

test("Sección 3.4: factor de confianza", () => {
  near(confidenceFactor(1, 12), 0.077, 0.0005);
  near(confidenceFactor(5, 8), 0.385, 0.0005);
  near(confidenceFactor(10, 10), 0.5, 0.0005);
  near(confidenceFactor(50, 12), 0.806, 0.0005);
  near(confidenceFactor(100, 8), 0.926, 0.0005);
  assert.equal(confidenceFactor(0, 12), 0);
});

// Historial sintético: Javi(1) + Manu(2) — 8 partidos, 7 ganados, PF 112, PC 72
// (como en el documento: PJ24 = (184 - 16·8) / 8 = 7, PJ16 = 1)
const JAVI = 1, MANU = 2, X = 90, Y = 91;
const javiManu: HistoryMatch[] = [
  ...Array.from({ length: 7 }, () => ({ teamA: [JAVI, MANU], teamB: [X, Y], scoreA: 15, scoreB: 9 }) as HistoryMatch),
  { teamA: [X, Y], teamB: [JAVI, MANU], scoreA: 9, scoreB: 7 },
];

test("Sección 3.1/3.2: RP y RR de Javi + Manu", () => {
  const r = pairRecord(javiManu, JAVI, MANU);
  assert.deepEqual([r.pj, r.pg, r.pe, r.pp, r.pf, r.pc], [8, 7, 0, 1, 112, 72]);
  near(r.pf / (r.pf + r.pc), 0.6087, 0.0001);
  near((r.pg + 0.5 * r.pe) / r.pj, 0.875, 1e-9);
});

test("Sección 3.3: RR_CONVERTIDO exacto cumple RR = ER(N, p)", () => {
  const r = pairRecord(javiManu, JAVI, MANU); // 7 a 24 puntos y 1 a 16
  assert.equal(r.byFormat.get(24), 7);
  assert.equal(r.byFormat.get(16), 1);
  const p = convertResultsPerformance(r);
  near((7 * expectedResult(24, p) + expectedResult(16, p)) / 8, 0.875, 1e-9);
  const R = combinedPerformance(r);
  near(R, 0.8 * (112 / 184) + 0.2 * p, 1e-12);
});

test("Sección 3.3: RR_CONVERTIDO mezcla formatos 16 y 24", () => {
  const mixed: HistoryMatch[] = [
    { teamA: [1, 2], teamB: [3, 4], scoreA: 10, scoreB: 6 },
    { teamA: [1, 2], teamB: [3, 4], scoreA: 14, scoreB: 10 },
    { teamA: [1, 2], teamB: [3, 4], scoreA: 8, scoreB: 16 },
  ];
  const r = individualRecord(mixed, 1);
  assert.equal(r.byFormat.get(16), 1);
  assert.equal(r.byFormat.get(24), 2);
  const p = convertResultsPerformance(r);
  near((expectedResult(16, p) + 2 * expectedResult(24, p)) / 3, 2 / 3, 1e-9);
});

test("Sección 10: cuatro jugadores nuevos → parejo y confianza Baja", () => {
  for (const [n, w, e, s] of [[16, 40.18, 19.64, "8-8"], [24, 41.94, 16.12, "12-12"]] as const) {
    const r = predictMatch([], [1, 2], [3, 4], n);
    near(r.winA, w, 0.006);
    near(r.draw, e, 0.006);
    near(r.winB, w, 0.006);
    assert.equal(r.scores.map((x) => `${x.scoreA}-${x.scoreB}`).join("|"), s);
    assert.equal(r.confidence, "Baja");
    assert.equal(r.historyFactor, 0.5);
  }
});

test("Simetría: invertir las parejas invierte el pronóstico", () => {
  const history: HistoryMatch[] = [
    ...javiManu,
    { teamA: [JAVI, X], teamB: [MANU, Y], scoreA: 13, scoreB: 11 },
    { teamA: [MANU, X], teamB: [JAVI, Y], scoreA: 8, scoreB: 16 },
    { teamA: [Y, JAVI], teamB: [X, MANU], scoreA: 12, scoreB: 12 },
  ];
  const ab = predictMatch(history, [JAVI, MANU], [X, Y], 24);
  const ba = predictMatch(history, [X, Y], [JAVI, MANU], 24);
  near(ab.winA, ba.winB, 1e-9);
  near(ab.draw, ba.draw, 1e-9);
  near(ab.winB, ba.winA, 1e-9);
  assert.ok(ab.winA > ab.winB, "Javi/Manu deberían ser favoritos");
});

test("Rivales: registro desde la perspectiva del jugador", () => {
  const r = rivalRecord(javiManu, JAVI, X);
  assert.deepEqual([r.pj, r.pg, r.pp, r.pf, r.pc], [8, 7, 1, 112, 72]);
  assert.equal(rivalRecord(javiManu, JAVI, MANU).pj, 0);
});

test("Redondeo: los porcentajes siempre suman 100", () => {
  // Casos que con Math.round suman 99 o 101
  assert.deepEqual(roundPercentages(90.1085, 5.4125, 4.479), [90, 5, 5]);
  assert.deepEqual(roundPercentages(33.5, 33.4, 33.1), [34, 33, 33]);
  assert.deepEqual(roundPercentages(40.6, 18.8, 40.6), [41, 18, 41]);
  // Parejas iguales: mismo número para ambas
  assert.deepEqual(roundPercentages(40.181, 19.638, 40.181), [40, 20, 40]);
  assert.deepEqual(roundPercentages(41.941, 16.118, 41.941), [42, 16, 42]);
  // Barrido: suma 100 y ninguno se aleja más de 1 punto del valor real
  for (let p = 0.01; p < 1; p += 0.0037) {
    for (const n of [16, 24]) {
      const r = outcomeFromPointProbability(p, n);
      const rounded = roundPercentages(r.winA, r.draw, r.winB);
      assert.equal(rounded[0] + rounded[1] + rounded[2], 100, `p=${p} N=${n}`);
      [r.winA, r.draw, r.winB].forEach((v, i) =>
        assert.ok(Math.abs(v - rounded[i]) < 1, `p=${p} N=${n} i=${i}`),
      );
    }
  }
});

test("v1.1 §1: factor de corrección por falta de historial", () => {
  const cases: [number, number][] = [[0, 0.5], [2, 0.55], [5, 0.625], [8, 0.7], [10, 0.75], [15, 0.875], [20, 1], [67, 1]];
  for (const [pj, factor] of cases) near(historyCorrectionFactor(pj), factor, 1e-12, `PJ_MIN=${pj}`);
});

test("v1.1 §2: ejemplo 89/6/5 con factor 0,70 → 75/9/16", () => {
  const pAB = 0.6403; // Javi / Manu vs. Jota / Rulo (Jota con 8 partidos)
  const original = outcomeFromDistribution(correctedDistribution(pAB, 24, 1), 24);
  assert.deepEqual(roundPercentages(original.winA, original.draw, original.winB), [89, 6, 5]);
  const fixed = outcomeFromDistribution(correctedDistribution(pAB, 24, 0.7), 24);
  assert.deepEqual(roundPercentages(fixed.winA, fixed.draw, fixed.winB), [75, 9, 16]);
  assert.equal(fixed.scores.map((x) => `${x.scoreA}-${x.scoreB}`).join("|"), "15-9");
  // La distribución corregida sigue sumando 1
  near(correctedDistribution(pAB, 24, 0.7).reduce((a, b) => a + b, 0), 1, 1e-12);
});

test("v1.1: confianza global de los partidos de validación", () => {
  // Juan E / Javi vs. Guido / Rulo
  const s1 = confidenceScore({ individual: [112, 91, 84, 67], pairAB: 10, pairCD: 5, rivalAC: 17, rivalAD: 11, rivalBC: 18, rivalBD: 13 });
  near(s1, 0.765, 0.0005);
  assert.equal(confidenceLevel(s1, 67), "Alta");
  // Javi / Manu vs. Jota / Rulo
  const s2 = confidenceScore({ individual: [91, 83, 8, 67], pairAB: 8, pairCD: 0, rivalAC: 1, rivalAD: 13, rivalBC: 1, rivalBD: 11 });
  near(s2, 0.486, 0.0005);
  assert.equal(confidenceLevel(s2, 8), "Baja");
});

test("v1.1 §7: topes de la confianza según el jugador menos conocido", () => {
  assert.equal(confidenceLevel(0.9, 4), "Baja");
  assert.equal(confidenceLevel(0.9, 5), "Media");
  assert.equal(confidenceLevel(0.9, 19), "Media");
  assert.equal(confidenceLevel(0.9, 20), "Alta");
  assert.equal(confidenceLevel(0.6, 30), "Media");
  assert.equal(confidenceLevel(0.4, 30), "Baja");
  assert.equal(confidenceScore({ individual: [0, 0, 0, 0], pairAB: 0, pairCD: 0, rivalAC: 0, rivalAD: 0, rivalBC: 0, rivalBD: 0 }), 0);
});

test("v1.1: sin corrección cuando los cuatro tienen 20 o más partidos", () => {
  const history: HistoryMatch[] = [];
  for (let i = 0; i < 20; i++) {
    history.push({ teamA: [1, 2], teamB: [3, 4], scoreA: 14, scoreB: 10 });
  }
  const r = predictMatch(history, [1, 2], [3, 4], 24);
  assert.equal(r.historyFactor, 1);
  const plain = outcomeFromPointProbability(r.pointProbabilityA, 24);
  near(r.winA, plain.winA, 1e-9);
  near(r.draw, plain.draw, 1e-9);
});

console.log(`\n${passed} pruebas OK`);
