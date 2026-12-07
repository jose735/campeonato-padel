/**
 * Motor de pronósticos de pádel — versión 1.0
 *
 * Implementa la fórmula del documento "Formula de pronosticos Padel":
 * fuerza individual + compatibilidad de pareja + historial contra rivales,
 * convertida en probabilidad por punto y luego en probabilidades de
 * victoria / empate / derrota mediante la distribución binomial.
 *
 * Módulo puro (sin dependencias de la app) para poder probarlo aislado.
 */

/* ------------------------------------------------------------------ */
/* Parámetros (fijos por ahora; más adelante, configurables por admin) */
/* ------------------------------------------------------------------ */

export const PREDICTION_PARAMS = {
  /** Peso del rendimiento por puntos */
  weightPoints: 0.8,
  /** Peso del rendimiento por resultados */
  weightResults: 0.2,
  /** Coeficiente de fuerza individual */
  coefIndividual: 1.0,
  /** Coeficiente de compatibilidad de pareja */
  coefPair: 0.5,
  /** Coeficiente de historial de rivales */
  coefRival: 1.0,
  /** K del factor de confianza por tipo de estadística */
  kIndividual: 12,
  kPair: 8,
  kRival: 10,
  /** Rendimiento inicial de jugador desconocido */
  neutralPerformance: 0.5,
  /** Límites para LOGIT */
  logitMin: 0.05,
  logitMax: 0.95,
  /** Corrección por falta de historial (v1.1) */
  /** Partidos del jugador menos conocido a partir de los cuales no se corrige */
  historyFullMatches: 20,
  /** Factor mínimo de la corrección (jugador sin partidos) */
  historyMinFactor: 0.5,
  /** Confianza global (v1.1): pesos */
  confidenceWeightIndividualAvg: 0.4,
  confidenceWeightIndividualMin: 0.3,
  confidenceWeightFamiliarityAvg: 0.2,
  confidenceWeightFamiliarityMin: 0.1,
  /** Confianza global: umbrales Alta / Media */
  confidenceHigh: 0.75,
  confidenceMedium: 0.5,
  /** Menos partidos que esto en algún jugador → confianza Baja obligatoria */
  confidenceMinMatchesForMedium: 5,
  /** Menos partidos que esto en algún jugador → confianza como máximo Media */
  confidenceMinMatchesForHigh: 20,
} as const;

/* ------------------------------------------------------------------ */
/* Tipos                                                               */
/* ------------------------------------------------------------------ */

/** Partido histórico válido (finalizado y jugado) */
export interface HistoryMatch {
  teamA: [number, number];
  teamB: [number, number];
  scoreA: number;
  scoreB: number;
}

/** Registro estadístico: PJ, PG, PE, PP, PF, PC + partidos por formato */
export interface StatRecord {
  pj: number;
  pg: number;
  pe: number;
  pp: number;
  pf: number;
  pc: number;
  /** Cantidad de partidos por puntos totales del partido (16, 24, …) */
  byFormat: Map<number, number>;
}

/** "Sin historial" solo aparece en pronósticos guardados con el modelo 1.0 */
export type PredictionConfidence = "Alta" | "Media" | "Baja" | "Sin historial";

export interface MatchPredictionResult {
  /** Probabilidades en % (0–100) */
  winA: number;
  draw: number;
  winB: number;
  /** Marcador(es) más probable(s); más de uno si empatan en probabilidad */
  scores: { scoreA: number; scoreB: number }[];
  confidence: PredictionConfidence;
  /** Confianza global (0–1) según la fórmula v1.1; null en pronósticos 1.0 */
  confidenceScore: number | null;
  /** Promedio de los 10 factores de confianza (0–1), criterio del modelo 1.0 */
  confidenceFactor: number;
  /** Factor de corrección por falta de historial (1 = sin corrección) */
  historyFactor: number;
  /** Probabilidad de que la pareja A gane un punto (0–1), antes de la corrección */
  pointProbabilityA: number;
}

/* ------------------------------------------------------------------ */
/* Funciones matemáticas comunes                                       */
/* ------------------------------------------------------------------ */

function binomialCoefficient(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) {
    result = (result * (n - i + 1)) / i;
  }
  return result;
}

/** P(k) para k = 0..N */
export function binomialDistribution(n: number, p: number): number[] {
  const dist: number[] = [];
  for (let k = 0; k <= n; k++) {
    dist.push(binomialCoefficient(n, k) * p ** k * (1 - p) ** (n - k));
  }
  return dist;
}

/** Rendimiento esperado por resultados ER(N, p) */
export function expectedResult(n: number, p: number): number {
  const dist = binomialDistribution(n, p);
  let total = 0;
  for (let k = 0; k <= n; k++) {
    if (2 * k > n) total += dist[k];
    else if (2 * k === n) total += 0.5 * dist[k];
  }
  return total;
}

export function logit(p: number): number {
  const c = Math.max(PREDICTION_PARAMS.logitMin, Math.min(PREDICTION_PARAMS.logitMax, p));
  return Math.log(c / (1 - c));
}

export function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** Factor de confianza FC = PJ / (PJ + K) */
export function confidenceFactor(pj: number, k: number): number {
  return pj / (pj + k);
}

/** RP = PF / (PF + PC) */
function pointsPerformance(r: StatRecord): number {
  const total = r.pf + r.pc;
  return total > 0 ? r.pf / total : PREDICTION_PARAMS.neutralPerformance;
}

/** RR = (PG + 0,5 · PE) / PJ */
function resultsPerformance(r: StatRecord): number {
  return (r.pg + 0.5 * r.pe) / r.pj;
}

/**
 * RR_CONVERTIDO (versión exacta): busca por bisección el p tal que
 * RR = Σ PJ_N · ER(N, p) / PJ, usando la cantidad real de partidos por formato.
 */
export function convertResultsPerformance(r: StatRecord): number {
  const rr = resultsPerformance(r);
  const formats = [...r.byFormat.entries()];
  const expected = (p: number) =>
    formats.reduce((sum, [n, count]) => sum + count * expectedResult(n, p), 0) / r.pj;

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (expected(mid) < rr) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Rendimiento combinado R = 0,80 · RP + 0,20 · RR_CONVERTIDO */
export function combinedPerformance(r: StatRecord): number {
  if (r.pj === 0) return PREDICTION_PARAMS.neutralPerformance;
  return (
    PREDICTION_PARAMS.weightPoints * pointsPerformance(r) +
    PREDICTION_PARAMS.weightResults * convertResultsPerformance(r)
  );
}

/* ------------------------------------------------------------------ */
/* Estadísticas a partir del historial                                 */
/* ------------------------------------------------------------------ */

function emptyRecord(): StatRecord {
  return { pj: 0, pg: 0, pe: 0, pp: 0, pf: 0, pc: 0, byFormat: new Map() };
}

function addResult(r: StatRecord, own: number, opp: number): void {
  r.pj += 1;
  r.pf += own;
  r.pc += opp;
  if (own > opp) r.pg += 1;
  else if (own === opp) r.pe += 1;
  else r.pp += 1;
  const n = own + opp;
  r.byFormat.set(n, (r.byFormat.get(n) ?? 0) + 1);
}

type Side = { own: number; opp: number; mates: [number, number]; rivals: [number, number] };

function sidesOf(m: HistoryMatch): [Side, Side] {
  return [
    { own: m.scoreA, opp: m.scoreB, mates: m.teamA, rivals: m.teamB },
    { own: m.scoreB, opp: m.scoreA, mates: m.teamB, rivals: m.teamA },
  ];
}

/** Estadística individual del jugador */
export function individualRecord(history: HistoryMatch[], player: number): StatRecord {
  const r = emptyRecord();
  for (const m of history) {
    for (const s of sidesOf(m)) {
      if (s.mates.includes(player)) addResult(r, s.own, s.opp);
    }
  }
  return r;
}

/** Estadística de dos jugadores jugando juntos */
export function pairRecord(history: HistoryMatch[], p1: number, p2: number): StatRecord {
  const r = emptyRecord();
  for (const m of history) {
    for (const s of sidesOf(m)) {
      if (s.mates.includes(p1) && s.mates.includes(p2)) addResult(r, s.own, s.opp);
    }
  }
  return r;
}

/** Estadística de un jugador enfrentando a otro (desde la perspectiva del primero) */
export function rivalRecord(history: HistoryMatch[], player: number, rival: number): StatRecord {
  const r = emptyRecord();
  for (const m of history) {
    for (const s of sidesOf(m)) {
      if (s.mates.includes(player) && s.rivals.includes(rival)) addResult(r, s.own, s.opp);
    }
  }
  return r;
}

/* ------------------------------------------------------------------ */
/* Pronóstico                                                          */
/* ------------------------------------------------------------------ */

/** Factor de corrección por falta de historial: 0,50 + 0,50 × MIN(PJ_MIN / 20, 1) */
export function historyCorrectionFactor(pjMin: number): number {
  const P = PREDICTION_PARAMS;
  return P.historyMinFactor + (1 - P.historyMinFactor) * Math.min(pjMin / P.historyFullMatches, 1);
}

/**
 * Distribución de marcadores corregida:
 * P_FINAL(k) = factor × P_ORIGINAL(k) + (1 − factor) × P_NEUTRAL(k), con p = 0,50.
 */
export function correctedDistribution(pAB: number, n: number, factor: number): number[] {
  const original = binomialDistribution(n, pAB);
  if (factor >= 1) return original;
  const neutral = binomialDistribution(n, 0.5);
  return original.map((v, k) => factor * v + (1 - factor) * neutral[k]);
}

/** Datos de partidos jugados que usa la confianza global */
export interface ConfidenceInputs {
  /** PJ individuales de A, B, C, D */
  individual: [number, number, number, number];
  /** PJ como pareja de A+B y de C+D */
  pairAB: number;
  pairCD: number;
  /** PJ como rivales: A-C, A-D, B-C, B-D */
  rivalAC: number;
  rivalAD: number;
  rivalBC: number;
  rivalBD: number;
}

/** Confianza global (v1.1) entre 0 y 1 */
export function confidenceScore(x: ConfidenceInputs): number {
  const P = PREDICTION_PARAMS;
  const ci = x.individual.map((pj) => confidenceFactor(pj, P.kIndividual));
  const ciAvg = ci.reduce((s, v) => s + v, 0) / 4;
  const ciMin = Math.min(...ci);

  const cpAB = confidenceFactor(x.pairAB, P.kPair);
  const cpCD = confidenceFactor(x.pairCD, P.kPair);
  const crAC = confidenceFactor(x.rivalAC, P.kRival);
  const crAD = confidenceFactor(x.rivalAD, P.kRival);
  const crBC = confidenceFactor(x.rivalBC, P.kRival);
  const crBD = confidenceFactor(x.rivalBD, P.kRival);

  // Familiaridad de cada jugador con los otros tres (divisor fijo 3)
  const familiarity = [
    (cpAB + crAC + crAD) / 3,
    (cpAB + crBC + crBD) / 3,
    (cpCD + crAC + crBC) / 3,
    (cpCD + crAD + crBD) / 3,
  ];
  const fAvg = familiarity.reduce((s, v) => s + v, 0) / 4;
  const fMin = Math.min(...familiarity);

  return (
    P.confidenceWeightIndividualAvg * ciAvg +
    P.confidenceWeightIndividualMin * ciMin +
    P.confidenceWeightFamiliarityAvg * fAvg +
    P.confidenceWeightFamiliarityMin * fMin
  );
}

/** Nivel de confianza a partir del valor global y del PJ del jugador menos conocido */
export function confidenceLevel(score: number, pjMin: number): PredictionConfidence {
  const P = PREDICTION_PARAMS;
  if (pjMin < P.confidenceMinMatchesForMedium) return "Baja";
  const level = score >= P.confidenceHigh ? "Alta" : score >= P.confidenceMedium ? "Media" : "Baja";
  if (pjMin < P.confidenceMinMatchesForHigh && level === "Alta") return "Media";
  return level;
}

/**
 * Redondea [victoria A, empate, victoria B] a enteros que siempre suman 100
 * (método del mayor resto). Si ambas parejas tienen la misma probabilidad,
 * reciben el mismo número y el ajuste va al empate.
 */
export function roundPercentages(
  winA: number,
  draw: number,
  winB: number,
): [number, number, number] {
  const total = winA + draw + winB;
  const scaled = [winA, draw, winB].map((v) => (total > 0 ? (v * 100) / total : 0));

  if (Math.abs(scaled[0] - scaled[2]) < 1e-9) {
    const side = Math.round(scaled[0]);
    return [side, 100 - 2 * side, side];
  }

  const floors = scaled.map(Math.floor);
  let missing = 100 - floors.reduce((s, v) => s + v, 0);
  const order = [0, 1, 2].sort(
    (i, j) => scaled[j] - floors[j] - (scaled[i] - floors[i]) || (i === 1 ? -1 : j === 1 ? 1 : 0),
  );
  for (const i of order) {
    if (missing <= 0) break;
    floors[i] += 1;
    missing -= 1;
  }
  return [floors[0], floors[1], floors[2]];
}

/** Probabilidades y marcador a partir de la probabilidad por punto de A */
export function outcomeFromPointProbability(pAB: number, n: number) {
  return outcomeFromDistribution(binomialDistribution(n, pAB), n);
}

/** Probabilidades y marcador(es) más probable(s) a partir de la distribución P(k) */
export function outcomeFromDistribution(dist: number[], n: number) {
  let winA = 0;
  let draw = 0;
  let winB = 0;
  for (let k = 0; k <= n; k++) {
    if (2 * k > n) winA += dist[k];
    else if (2 * k === n) draw += dist[k];
    else winB += dist[k];
  }

  const max = Math.max(...dist);
  const scores = dist
    .map((prob, k) => ({ prob, k }))
    .filter(({ prob }) => Math.abs(prob - max) <= max * 1e-9)
    .map(({ k }) => ({ scoreA: k, scoreB: n - k }));

  return { winA: winA * 100, draw: draw * 100, winB: winB * 100, scores };
}

/**
 * Pronóstico de Pareja 1 (A + B) vs. Pareja 2 (C + D) a N puntos,
 * usando solo el historial recibido (ya filtrado por el llamador).
 */
export function predictMatch(
  history: HistoryMatch[],
  pair1: [number, number],
  pair2: [number, number],
  n: number,
): MatchPredictionResult {
  const P = PREDICTION_PARAMS;
  const [a, b] = pair1;
  const [c, d] = pair2;

  const indA = individualRecord(history, a);
  const indB = individualRecord(history, b);
  const indC = individualRecord(history, c);
  const indD = individualRecord(history, d);
  const parAB = pairRecord(history, a, b);
  const parCD = pairRecord(history, c, d);
  const rivAC = rivalRecord(history, a, c);
  const rivAD = rivalRecord(history, a, d);
  const rivBC = rivalRecord(history, b, c);
  const rivBD = rivalRecord(history, b, d);

  // 1. Fuerza individual
  const strength = (r: StatRecord) =>
    logit(combinedPerformance(r)) * confidenceFactor(r.pj, P.kIndividual);
  const IA = strength(indA);
  const IB = strength(indB);
  const IC = strength(indC);
  const ID = strength(indD);
  const VI = IA + IB - (IC + ID);

  // 2. Compatibilidad de pareja (cero si nunca jugaron juntos)
  const compat = (r: StatRecord, sumIndividual: number) =>
    r.pj === 0
      ? 0
      : (logit(combinedPerformance(r)) - sumIndividual) * confidenceFactor(r.pj, P.kPair);
  const CP_AB = compat(parAB, IA + IB);
  const CP_CD = compat(parCD, IC + ID);
  const VC = CP_AB - CP_CD;

  // 3. Historial contra rivales (cero si nunca se enfrentaron; divisor fijo 4)
  const rivalry = (r: StatRecord, diff: number) =>
    r.pj === 0
      ? 0
      : (logit(combinedPerformance(r)) - diff) * confidenceFactor(r.pj, P.kRival);
  const VR =
    (rivalry(rivAC, IA - IC) +
      rivalry(rivAD, IA - ID) +
      rivalry(rivBC, IB - IC) +
      rivalry(rivBD, IB - ID)) /
    4;

  // 4. Fuerza final y probabilidad por punto
  const finalStrength = P.coefIndividual * VI + P.coefPair * VC + P.coefRival * VR;
  const pAB = sigmoid(finalStrength);

  // 5. Corrección por falta de historial (sobre cada marcador posible)
  const pjMin = Math.min(indA.pj, indB.pj, indC.pj, indD.pj);
  const historyFactor = historyCorrectionFactor(pjMin);
  const outcome = outcomeFromDistribution(correctedDistribution(pAB, n, historyFactor), n);

  // 6. Confianza global (independiente de las probabilidades)
  const score = confidenceScore({
    individual: [indA.pj, indB.pj, indC.pj, indD.pj],
    pairAB: parAB.pj,
    pairCD: parCD.pj,
    rivalAC: rivAC.pj,
    rivalAD: rivAD.pj,
    rivalBC: rivBC.pj,
    rivalBD: rivBD.pj,
  });

  // Promedio de los 10 FC (criterio del modelo 1.0; se guarda como referencia)
  const fcs = [
    confidenceFactor(indA.pj, P.kIndividual),
    confidenceFactor(indB.pj, P.kIndividual),
    confidenceFactor(indC.pj, P.kIndividual),
    confidenceFactor(indD.pj, P.kIndividual),
    confidenceFactor(parAB.pj, P.kPair),
    confidenceFactor(parCD.pj, P.kPair),
    confidenceFactor(rivAC.pj, P.kRival),
    confidenceFactor(rivAD.pj, P.kRival),
    confidenceFactor(rivBC.pj, P.kRival),
    confidenceFactor(rivBD.pj, P.kRival),
  ];
  const avgFc = fcs.reduce((s, v) => s + v, 0) / fcs.length;

  return {
    ...outcome,
    confidence: confidenceLevel(score, pjMin),
    confidenceScore: score,
    confidenceFactor: avgFc,
    historyFactor,
    pointProbabilityA: pAB,
  };
}
