import { TriangleAlert } from "lucide-react";
import type { JourneyMatch, Player } from "@/types";
import {
  roundPercentages,
  type MatchPredictionResult,
  type PredictionConfidence,
} from "@/lib/prediction/predictionEngine";

interface MatchCardProps {
  match: JourneyMatch;
  players: Player[];
  scoreLimit: number;
  isLocked: boolean;
  isEditing: boolean;
  scoreA: number | null;
  scoreB: number | null;
  onScoreChange: (
    scoreA: number | null,
    scoreB: number | null,
  ) => void;
  /** Cuando es true, se renderiza sin borde/sombra propios (para agrupar en RoundSection) */
  grouped?: boolean;
  /** Muestra la franja de pronóstico encima de la barra de proporción */
  showPrediction?: boolean;
  /** Pronóstico calculado; undefined mientras se carga el historial */
  prediction?: MatchPredictionResult;
  /** No se pudo cargar el historial para el pronóstico */
  predictionError?: boolean;
}

const DOT_WIN = "bg-success-500";
const DOT_DRAW = "bg-neutral-400";
const DOT_LOSS = "bg-danger-500";

/** Porcentajes enteros [A, empate, B] que siempre suman 100 */
function displayPercentages(
  prediction: MatchPredictionResult | undefined,
): [number, number, number] | null {
  if (!prediction) return null;
  return roundPercentages(prediction.winA, prediction.draw, prediction.winB);
}

/** Pareja favorita según los porcentajes mostrados (null si están parejas) */
function predictedFavorite(
  percentages: [number, number, number] | null,
): "A" | "B" | null {
  if (!percentages) return null;
  const [winA, , winB] = percentages;
  if (winA === winB) return null;
  return winA > winB ? "A" : "B";
}

const CONFIDENCE_CLASS: Record<PredictionConfidence, string> = {
  Alta: "text-success-700",
  Media: "text-warning-700",
  Baja: "text-danger-700",
  "Sin historial": "text-neutral-500",
};

function PredictionDot({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: number;
}) {
  return (
    <span className="inline-flex items-center gap-1 sm:gap-1.5" title={label}>
      <span
        className={`h-2.5 w-2.5 shrink-0 rounded-full ${color}`}
        aria-hidden="true"
      />
      <span className="sr-only">{label}</span>
      <span className="font-semibold tabular-nums text-neutral-700">
        {value}%
      </span>
    </span>
  );
}

function getPlayer(players: Player[], id: number): Player | undefined {
  return players.find((p) => p.id === id);
}

function teamLabel(p1?: Player, p2?: Player): string {
  return `${p1?.displayName ?? "Jugador"} / ${
    p2?.displayName ?? "Jugador"
  }`;
}

function isRegistered(match: JourneyMatch): boolean {
  return match.scoreA > 0 || match.scoreB > 0 || match.pointsObtained > 0;
}

interface TeamRowProps {
  label: string;
  p1?: Player;
  p2?: Player;
  score: number | null;
  isEditing: boolean;
  isWinner: boolean;
  scoreLimit: number;
  onScoreChange: (raw: string) => void;
  /** Punto de pronóstico a la izquierda del nombre */
  predictionDot?: { color: string; label: string };
}

function TeamRow({
  label,
  score,
  isEditing,
  isWinner,
  scoreLimit,
  onScoreChange,
  predictionDot,
}: TeamRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 transition-colors ${
        isWinner ? "bg-primary-50" : ""
      }`}
    >
      <div className="flex min-w-0 items-center gap-3">
        {predictionDot && (
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${predictionDot.color}`}
            title={predictionDot.label}
            aria-label={predictionDot.label}
            role="img"
          />
        )}
        <p
          className={`truncate text-[17px] ${
            isWinner
              ? "font-semibold text-primary-800"
              : "font-medium text-neutral-700"
          }`}
        >
          {label}
        </p>
      </div>

      {isEditing ? (
        <input
          type="number"
          min={0}
          max={scoreLimit}
          value={score ?? ""}
          onChange={(e) => onScoreChange(e.target.value)}
          placeholder="—"
          className="w-14 shrink-0 rounded-md border border-primary-300 bg-white px-2 py-1 text-center text-lg font-bold text-neutral-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
      ) : (
        <span
          className={`w-10 shrink-0 text-center text-2xl font-bold tabular-nums ${
            isWinner ? "text-primary-700" : "text-neutral-400"
          }`}
        >
          {score ?? "—"}
        </span>
      )}
    </div>
  );
}

export default function MatchCard({
  match,
  players,
  scoreLimit,
  isLocked,
  isEditing,
  scoreA,
  scoreB,
  onScoreChange,
  grouped = false,
  showPrediction = false,
  prediction,
  predictionError = false,
}: MatchCardProps) {
  const registered = isRegistered(match);

  const percentages = displayPercentages(prediction);
  const favorite = predictedFavorite(percentages);
  const favoriteDot = { color: DOT_WIN, label: "Favorita en el pronóstico" };
  const underdogDot = { color: DOT_LOSS, label: "No favorita en el pronóstico" };
  const evenDot = { color: DOT_DRAW, label: "Pronóstico parejo" };
  const dotA = !showPrediction || !prediction
    ? undefined
    : favorite === null
      ? evenDot
      : favorite === "A"
        ? favoriteDot
        : underdogDot;
  const dotB = !showPrediction || !prediction
    ? undefined
    : favorite === null
      ? evenDot
      : favorite === "B"
        ? favoriteDot
        : underdogDot;

  const playerA1 = getPlayer(players, match.playerA1Id);
  const playerA2 = getPlayer(players, match.playerA2Id);
  const playerB1 = getPlayer(players, match.playerB1Id);
  const playerB2 = getPlayer(players, match.playerB2Id);

  const winnerIsA =
    !isEditing &&
    scoreA !== null &&
    scoreB !== null &&
    scoreA > scoreB;

  const winnerIsB =
    !isEditing &&
    scoreA !== null &&
    scoreB !== null &&
    scoreB > scoreA;

  const barA =
    scoreA !== null && scoreLimit > 0
      ? (scoreA / scoreLimit) * 100
      : 50;

  const handleScoreAChange = (raw: string) => {
    if (raw === "") {
      onScoreChange(null, null);
      return;
    }

    const value = Number(raw);

    if (Number.isNaN(value)) return;

    const clamped = Math.min(Math.max(0, value), scoreLimit);

    onScoreChange(clamped, scoreLimit - clamped);
  };

  const handleScoreBChange = (raw: string) => {
    if (raw === "") {
      onScoreChange(null, null);
      return;
    }

    const value = Number(raw);

    if (Number.isNaN(value)) return;

    const clamped = Math.min(Math.max(0, value), scoreLimit);

    onScoreChange(scoreLimit - clamped, clamped);
  };

  return (
    <div
      className={
        grouped
          ? "bg-white"
          : "overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm transition-shadow hover:shadow-md"
      }
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-2">
        {match.fieldNumber != null && (
          <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-[15px] font-medium text-primary-700">
            Cancha #{match.fieldNumber}
          </span>
        )}

        {isLocked ? (
          <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-[15px] font-medium text-neutral-500">
            Finalizado
          </span>
        ) : isEditing ? (
          <span className="rounded-full bg-warning-100 px-2.5 py-0.5 text-[15px] font-medium text-warning-700">
            Editando
          </span>
        ) : registered ? (
          <span className="rounded-full bg-success-100 px-2.5 py-0.5 text-[15px] font-medium text-success-700">
            Registrado
          </span>
        ) : (
          <span className="rounded-full bg-warning-100 px-2.5 py-0.5 text-[15px] font-medium text-warning-700">
            Pendiente
          </span>
        )}
      </div>

      {/* Equipos (sin separador VS) */}
      <div className="flex flex-col gap-0.5 px-2 py-2">
        <TeamRow
          label={teamLabel(playerA1, playerA2)}
          p1={playerA1}
          p2={playerA2}
          score={scoreA}
          isEditing={isEditing && !isLocked}
          isWinner={winnerIsA}
          scoreLimit={scoreLimit}
          onScoreChange={handleScoreAChange}
          predictionDot={dotA}
        />

        <TeamRow
          label={teamLabel(playerB1, playerB2)}
          p1={playerB1}
          p2={playerB2}
          score={scoreB}
          isEditing={isEditing && !isLocked}
          isWinner={winnerIsB}
          scoreLimit={scoreLimit}
          onScoreChange={handleScoreBChange}
          predictionDot={dotB}
        />
      </div>

      {/* Pronóstico */}
      {showPrediction && (
        <div className="flex flex-nowrap items-center justify-center gap-x-2 overflow-hidden whitespace-nowrap border-t border-neutral-100 bg-neutral-50 px-2 py-1.5 text-xs text-neutral-500 max-[359px]:gap-x-1 max-[359px]:px-1.5 max-[359px]:text-[11px] sm:gap-x-3 sm:px-3 sm:text-[13px]">
          {prediction && percentages ? (
            <>
              {/* Mismo orden que las parejas: arriba a la izquierda, abajo a la derecha */}
              <PredictionDot
                color={dotA?.color ?? DOT_DRAW}
                label={`Victoria de la pareja de arriba (${dotA?.label ?? ""})`}
                value={percentages[0]}
              />
              <PredictionDot
                color={DOT_DRAW}
                label="Empate"
                value={percentages[1]}
              />
              <PredictionDot
                color={dotB?.color ?? DOT_DRAW}
                label={`Victoria de la pareja de abajo (${dotB?.label ?? ""})`}
                value={percentages[2]}
              />
              <span className="text-neutral-300" aria-hidden="true">
                |
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="font-semibold tabular-nums text-primary-700">
                  (
                  {prediction.scores
                    .map((s) => `${s.scoreA} - ${s.scoreB}`)
                    .join(" o ")}
                  )
                </span>
                <span
                  className={`font-semibold ${CONFIDENCE_CLASS[prediction.confidence]}`}
                  title={
                    prediction.confidenceScore === null
                      ? `Factor de confianza: ${Math.round(prediction.confidenceFactor * 100)}%`
                      : `Confianza: ${Math.round(prediction.confidenceScore * 100)}%`
                  }
                >
                  {prediction.confidence}
                </span>
                {prediction.historyFactor < 1 && (
                  <span
                    className="inline-flex text-warning-600"
                    title={`Historial limitado: pronóstico ajustado (factor ${prediction.historyFactor.toFixed(2).replace(".", ",")})`}
                    aria-label="Historial limitado"
                    role="img"
                  >
                    <TriangleAlert size={13} aria-hidden="true" />
                  </span>
                )}
              </span>
            </>
          ) : predictionError ? (
            <span className="text-danger-600">
              No se pudo calcular el pronóstico
            </span>
          ) : (
            <span>Calculando pronóstico…</span>
          )}
        </div>
      )}

      {/* Barra de proporción */}
      {!isEditing && registered && (
        <div className="flex h-1 w-full">
          <div
            className="bg-primary-500 transition-all"
            style={{ width: `${barA}%` }}
          />

          <div
            className="bg-accent-500 transition-all"
            style={{ width: `${100 - barA}%` }}
          />
        </div>
      )}
    </div>
  );
}