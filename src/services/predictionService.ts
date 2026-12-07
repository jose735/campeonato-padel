import { supabase } from "@/lib/supabase";
import {
  predictJourneyMatch,
  rowMatchesPlayers,
  toPredictionRow,
  type MatchPredictionRow,
  type PredictionHistoryMatch,
  type PredictionJourney,
  type PredictionMatch,
} from "@/lib/prediction/predictionRecords";

const MATCHES_TABLE = "journeys_matches";
const JOURNEYS_TABLE = "journeys";
const TOURNAMENTS_TABLE = "tournaments";
const PREDICTIONS_TABLE = "match_predictions";
const PAGE_SIZE = 1000;

interface MatchRow {
  journey_id: number;
  player_a1_id: number;
  player_a2_id: number;
  player_b1_id: number;
  player_b2_id: number;
  score_a: number | null;
  score_b: number | null;
}

/**
 * Historial para el motor de pronósticos: partidos jugados (no 0-0) de
 * jornadas finalizadas de torneos incluidos en la Tabla Histórica.
 */
export async function getPredictionHistory(): Promise<PredictionHistoryMatch[]> {
  const { data: tournaments, error: tError } = await supabase
    .from(TOURNAMENTS_TABLE)
    .select("id")
    .eq("include_in_historical", true);
  if (tError) throw tError;

  const tournamentIds = (tournaments ?? []).map((t) => t.id as number);
  if (tournamentIds.length === 0) return [];

  const { data: journeys, error: jError } = await supabase
    .from(JOURNEYS_TABLE)
    .select("id, journey_date")
    .eq("status", "finished")
    .in("tournament_id", tournamentIds);
  if (jError) throw jError;

  const journeyDates = new Map<number, string>(
    (journeys ?? []).map((j) => [j.id as number, j.journey_date as string]),
  );
  if (journeyDates.size === 0) return [];

  const rows: MatchRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(MATCHES_TABLE)
      .select(
        "journey_id, player_a1_id, player_a2_id, player_b1_id, player_b2_id, score_a, score_b",
      )
      .in("journey_id", [...journeyDates.keys()])
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as MatchRow[]));
    if (!data || data.length < PAGE_SIZE) break;
  }

  return rows
    .map((r) => ({ ...r, score_a: r.score_a ?? 0, score_b: r.score_b ?? 0 }))
    .filter((r) => r.score_a + r.score_b > 0)
    .map((r) => ({
      journeyId: r.journey_id,
      journeyDate: journeyDates.get(r.journey_id) ?? "",
      teamA: [r.player_a1_id, r.player_a2_id],
      teamB: [r.player_b1_id, r.player_b2_id],
      scoreA: r.score_a,
      scoreB: r.score_b,
    }));
}

/** Pronósticos guardados de una jornada, por id de partido */
export async function getSavedPredictions(
  journeyId: number,
): Promise<Map<number, MatchPredictionRow>> {
  const { data, error } = await supabase
    .from(PREDICTIONS_TABLE)
    .select("*")
    .eq("journey_id", journeyId);
  if (error) throw error;

  return new Map(
    ((data ?? []) as MatchPredictionRow[]).map((row) => [Number(row.match_id), row]),
  );
}

/**
 * Guarda el pronóstico de los partidos jugados de la jornada (se llama al
 * finalizarla). Un pronóstico ya guardado no se recalcula; solo se reemplaza
 * si el partido cambió de jugadores después de guardarlo.
 */
export async function savePredictionsForJourney(
  journey: PredictionJourney,
  matches: (PredictionMatch & { scoreA: number; scoreB: number })[],
): Promise<number> {
  const played = matches.filter((m) => m.scoreA + m.scoreB > 0);
  if (played.length === 0) return 0;

  const saved = await getSavedPredictions(journey.id);
  const pending = played.filter((m) => {
    const row = saved.get(m.id);
    return !row || !rowMatchesPlayers(row, m);
  });
  if (pending.length === 0) return 0;

  const history = await getPredictionHistory();
  const rows = pending.map((m) => {
    const { result, historyMatches } = predictJourneyMatch(history, journey, m);
    return toPredictionRow(journey, m, result, historyMatches);
  });

  const { error } = await supabase
    .from(PREDICTIONS_TABLE)
    .upsert(rows, { onConflict: "match_id" });
  if (error) throw error;

  return rows.length;
}
