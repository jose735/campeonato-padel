/**
 * Funciones puras para preparar el historial y los registros de pronóstico
 * que se guardan en la tabla match_predictions. Sin dependencias de la app,
 * para poder usarlas también desde scripts (carga de pronósticos pasados).
 */
import {
  PREDICTION_PARAMS,
  predictMatch,
  type HistoryMatch,
  type MatchPredictionResult,
  type PredictionConfidence,
} from "./predictionEngine.ts";

export const PREDICTION_MODEL_VERSION = "1.1";

/** Partido histórico con la jornada a la que pertenece (para filtrar por fecha) */
export interface PredictionHistoryMatch extends HistoryMatch {
  journeyId: number;
  journeyDate: string;
}

/** Datos mínimos de la jornada para pronosticar */
export interface PredictionJourney {
  id: number;
  journeyDate: string;
  scoreLimit: number;
}

/** Datos mínimos del partido para pronosticar */
export interface PredictionMatch {
  id: number;
  playerA1Id: number;
  playerA2Id: number;
  playerB1Id: number;
  playerB2Id: number;
}

/** Fila de la tabla match_predictions */
export interface MatchPredictionRow {
  match_id: number;
  journey_id: number;
  player_a1_id: number;
  player_a2_id: number;
  player_b1_id: number;
  player_b2_id: number;
  score_limit: number;
  prob_win_a: number;
  prob_draw: number;
  prob_win_b: number;
  point_prob_a: number;
  scores: { scoreA: number; scoreB: number }[];
  confidence: PredictionConfidence;
  confidence_factor: number;
  /** Confianza global v1.1 (null en pronósticos del modelo 1.0) */
  confidence_score: number | null;
  /** Factor de corrección por falta de historial (1 = sin corrección) */
  history_factor: number;
  history_matches: number;
  model_version: string;
  params: Record<string, number>;
}

/**
 * Partidos de jornadas anteriores a la indicada: fecha anterior, o misma
 * fecha con id menor (jornada creada antes ese mismo día).
 */
export function historyBeforeJourney(
  history: PredictionHistoryMatch[],
  journeyId: number,
  journeyDate: string,
): PredictionHistoryMatch[] {
  return history.filter(
    (m) =>
      m.journeyDate < journeyDate ||
      (m.journeyDate === journeyDate && m.journeyId < journeyId),
  );
}

/** Calcula el pronóstico de un partido con el historial previo a su jornada */
export function predictJourneyMatch(
  fullHistory: PredictionHistoryMatch[],
  journey: PredictionJourney,
  match: PredictionMatch,
): { result: MatchPredictionResult; historyMatches: number } {
  const history = historyBeforeJourney(fullHistory, journey.id, journey.journeyDate);
  return {
    result: predictMatch(
      history,
      [match.playerA1Id, match.playerA2Id],
      [match.playerB1Id, match.playerB2Id],
      journey.scoreLimit,
    ),
    historyMatches: history.length,
  };
}

const round = (value: number, decimals: number) =>
  Math.round(value * 10 ** decimals) / 10 ** decimals;

/** Arma la fila a guardar en match_predictions */
export function toPredictionRow(
  journey: PredictionJourney,
  match: PredictionMatch,
  result: MatchPredictionResult,
  historyMatches: number,
): MatchPredictionRow {
  return {
    match_id: match.id,
    journey_id: journey.id,
    player_a1_id: match.playerA1Id,
    player_a2_id: match.playerA2Id,
    player_b1_id: match.playerB1Id,
    player_b2_id: match.playerB2Id,
    score_limit: journey.scoreLimit,
    prob_win_a: round(result.winA, 4),
    prob_draw: round(result.draw, 4),
    prob_win_b: round(result.winB, 4),
    point_prob_a: round(result.pointProbabilityA, 7),
    scores: result.scores,
    confidence: result.confidence,
    confidence_factor: round(result.confidenceFactor, 5),
    confidence_score:
      result.confidenceScore === null ? null : round(result.confidenceScore, 5),
    history_factor: round(result.historyFactor, 5),
    history_matches: historyMatches,
    model_version: PREDICTION_MODEL_VERSION,
    params: { ...PREDICTION_PARAMS },
  };
}

/** Convierte una fila guardada al formato que muestra la tarjeta */
export function fromPredictionRow(row: MatchPredictionRow): MatchPredictionResult {
  return {
    winA: Number(row.prob_win_a),
    draw: Number(row.prob_draw),
    winB: Number(row.prob_win_b),
    scores: row.scores,
    confidence: row.confidence,
    confidenceScore: row.confidence_score == null ? null : Number(row.confidence_score),
    confidenceFactor: Number(row.confidence_factor),
    historyFactor: row.history_factor == null ? 1 : Number(row.history_factor),
    pointProbabilityA: Number(row.point_prob_a),
  };
}

/** ¿La fila guardada corresponde a los mismos jugadores que el partido actual? */
export function rowMatchesPlayers(row: MatchPredictionRow, match: PredictionMatch): boolean {
  return (
    Number(row.player_a1_id) === match.playerA1Id &&
    Number(row.player_a2_id) === match.playerA2Id &&
    Number(row.player_b1_id) === match.playerB1Id &&
    Number(row.player_b2_id) === match.playerB2Id
  );
}
