import { supabase } from "@/lib/supabase";
import type { HistoryMatch } from "@/lib/prediction/predictionEngine";

const MATCHES_TABLE = "journeys_matches";
const JOURNEYS_TABLE = "journeys";
const TOURNAMENTS_TABLE = "tournaments";
const PAGE_SIZE = 1000;

/** Partido histórico con la jornada a la que pertenece (para filtrar por fecha) */
export interface PredictionHistoryMatch extends HistoryMatch {
  journeyId: number;
  journeyDate: string;
}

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
