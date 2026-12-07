/**
 * Genera el SQL para guardar el pronóstico de los partidos de todas las
 * jornadas ya finalizadas (carga inicial de match_predictions).
 *
 * Por defecto solo genera el SQL por salida estándar (no modifica nada).
 * Con --apply guarda directamente en <write>.match_predictions mediante la API
 * (el esquema debe estar expuesto en Supabase → Data API → Exposed schemas).
 *
 * Uso:
 *   node --env-file=.env scripts/backfill-predictions.ts --read public --write testing > backfill.sql
 *   node --env-file=.env scripts/backfill-predictions.ts --read testing --write testing --apply
 *
 * Los pronósticos ya guardados no se tocan (on conflict do nothing), salvo
 * con --overwrite, que los recalcula y reemplaza (p. ej. al cambiar la fórmula).
 */
import { createClient } from "@supabase/supabase-js";
import {
  predictJourneyMatch,
  toPredictionRow,
  type PredictionHistoryMatch,
} from "../src/lib/prediction/predictionRecords.ts";

const DELETED_TOURNAMENT_ID = 1;

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const readSchema = arg("read", "public");
const writeSchema = arg("write", "testing");
if (!/^[a-z_]+$/.test(writeSchema)) throw new Error("Esquema inválido");

const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY!,
  { db: { schema: readSchema } },
);

async function selectAll<T>(table: string, columns: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return rows;
  }
}

type T = { id: number; include_in_historical: boolean | null };
type J = { id: number; tournament_id: number; journey_date: string; score_limit: number; status: string };
type M = {
  id: number; journey_id: number;
  player_a1_id: number; player_a2_id: number; player_b1_id: number; player_b2_id: number;
  score_a: number | null; score_b: number | null;
};

const [tournaments, journeys, matches] = await Promise.all([
  selectAll<T>("tournaments", "id, include_in_historical"),
  selectAll<J>("journeys", "id, tournament_id, journey_date, score_limit, status"),
  selectAll<M>("journeys_matches", "id, journey_id, player_a1_id, player_a2_id, player_b1_id, player_b2_id, score_a, score_b"),
]);

const historicalTournaments = new Set(tournaments.filter((t) => t.include_in_historical).map((t) => t.id));
const journeyById = new Map(journeys.map((j) => [j.id, j]));
const played = (m: M) => (m.score_a ?? 0) + (m.score_b ?? 0) > 0;

// Mismo criterio que la app (getPredictionHistory)
const history: PredictionHistoryMatch[] = matches
  .filter((m) => {
    const j = journeyById.get(m.journey_id);
    return j && j.status === "finished" && historicalTournaments.has(j.tournament_id) && played(m);
  })
  .map((m) => ({
    journeyId: m.journey_id,
    journeyDate: journeyById.get(m.journey_id)!.journey_date,
    teamA: [m.player_a1_id, m.player_a2_id],
    teamB: [m.player_b1_id, m.player_b2_id],
    scoreA: m.score_a ?? 0,
    scoreB: m.score_b ?? 0,
  }));

// Partidos jugados de jornadas finalizadas (de cualquier torneo no eliminado)
const targets = matches.filter((m) => {
  const j = journeyById.get(m.journey_id);
  return j && j.status === "finished" && j.tournament_id !== DELETED_TOURNAMENT_ID && played(m);
});

const sqlValue = (v: unknown) =>
  typeof v === "number" ? String(v) : `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;

// model_version y params son iguales en todas las filas: se escriben una sola vez
const columns = [
  "match_id", "journey_id", "player_a1_id", "player_a2_id", "player_b1_id", "player_b2_id",
  "score_limit", "prob_win_a", "prob_draw", "prob_win_b", "point_prob_a", "scores",
  "confidence", "confidence_factor", "history_matches",
] as const;

if (process.argv.includes("--apply")) {
  const writer = createClient(
    process.env.VITE_SUPABASE_URL!,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY!,
    { db: { schema: writeSchema } },
  );
  const rows = targets.map((m) => {
    const j = journeyById.get(m.journey_id)!;
    const journey = { id: j.id, journeyDate: j.journey_date, scoreLimit: j.score_limit };
    const match = {
      id: m.id,
      playerA1Id: m.player_a1_id, playerA2Id: m.player_a2_id,
      playerB1Id: m.player_b1_id, playerB2Id: m.player_b2_id,
    };
    const { result, historyMatches } = predictJourneyMatch(history, journey, match);
    return toPredictionRow(journey, match, result, historyMatches);
  });
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await writer
      .from("match_predictions")
      .upsert(rows.slice(i, i + 200), {
        onConflict: "match_id",
        ignoreDuplicates: !process.argv.includes("--overwrite"),
      });
    if (error) throw error;
  }
  console.log(
    process.argv.includes("--overwrite")
      ? `Recalculados ${rows.length} pronósticos en ${writeSchema}.match_predictions`
      : `Guardados (o ya existentes) ${rows.length} pronósticos en ${writeSchema}.match_predictions`,
  );
  process.exit(0);
}

let modelVersion = "";
let params = {};
const values = targets.map((m) => {
  const j = journeyById.get(m.journey_id)!;
  const journey = { id: j.id, journeyDate: j.journey_date, scoreLimit: j.score_limit };
  const match = {
    id: m.id,
    playerA1Id: m.player_a1_id, playerA2Id: m.player_a2_id,
    playerB1Id: m.player_b1_id, playerB2Id: m.player_b2_id,
  };
  const { result, historyMatches } = predictJourneyMatch(history, journey, match);
  const row = toPredictionRow(journey, match, result, historyMatches);
  modelVersion = row.model_version;
  params = row.params;
  return `(${columns
    .map((c) => {
      const v = row[c];
      return typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : sqlValue(v);
    })
    .join(",")})`;
});

console.log(`-- ${values.length} pronósticos de ${new Set(targets.map((m) => m.journey_id)).size} jornadas finalizadas`);
console.log(`insert into ${writeSchema}.match_predictions (${columns.join(", ")}, model_version, params)`);
console.log(`select v.*, '${modelVersion}', ${sqlValue(params)} from (values`);
console.log(values.join(",\n"));
console.log(`) as v(${columns.join(", ")})`);
console.log("on conflict (match_id) do nothing;");
