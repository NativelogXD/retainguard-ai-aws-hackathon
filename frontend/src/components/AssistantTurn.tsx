import { useMemo } from "react";
import type {
  ActionRecord,
  ApprovalDecision,
  ConversationTurn,
} from "../types/api";
import { useProgressiveText } from "../hooks/useProgressiveText";
import {
  formatProbabilityPct,
  formatUsd,
  getRiskLabel,
} from "../utils/format";
import {
  sanitizeRecommendationMarkdown,
  sanitizeVerifierReason,
} from "../utils/sanitize";
import { AlertIcon, BlockIcon, CheckMarkIcon } from "./Icons";
import { HitlApprovalPanel } from "./HitlApprovalPanel";
import { LoadingTurn } from "./LoadingTurn";
import { MarkdownText } from "./MarkdownText";
import { ScenarioTable } from "./ScenarioTable";

interface AssistantTurnProps {
  turn: ConversationTurn;
  isLatest: boolean;
  accountActions: ActionRecord[];
  onDecisionRecorded: (
    turnId: string,
    decision: {
      status: ApprovalDecision;
      decidedAt?: string;
      reviewerNote: string;
    }
  ) => void;
  onRetryTurn: (turn: ConversationTurn) => void;
}

export function AssistantTurn({
  turn,
  isLatest,
  accountActions,
  onDecisionRecorded,
  onRetryTurn,
}: AssistantTurnProps) {
  const sanitizedProse = useMemo(
    () =>
      sanitizeRecommendationMarkdown(
        turn.response?.recommendation_markdown ?? ""
      ),
    [turn.response?.recommendation_markdown]
  );

  const { visibleText, isRevealing, revealAll } = useProgressiveText(
    sanitizedProse,
    turn.status === "done" && isLatest
  );

  const bestScenario = useMemo(() => {
    const scenarios = turn.response?.scenarios ?? [];
    const compliant = scenarios.filter((s) => s.policy_compliant);
    if (compliant.length === 0) return null;
    return compliant.reduce((best, cur) =>
      cur.net_value_usd > best.net_value_usd ? cur : best
    );
  }, [turn.response?.scenarios]);

  const matchingAction = useMemo(() => {
    const pendingId = turn.response?.pending_action_id;
    if (!pendingId) return undefined;
    return accountActions.find((item) => item.action_id === pendingId);
  }, [accountActions, turn.response?.pending_action_id]);

  const riskTagClass =
    turn.response?.risk_level === "ALTO"
      ? "status-tag--danger"
      : turn.response?.risk_level === "MEDIO"
        ? "status-tag--warn"
        : "status-tag--ok";

  return (
    <article className="turn-block" aria-label={`Consulta sobre ${turn.accountAlias}`}>
      <div className="user-message-row">
        <div className="user-bubble">
          <p className="user-bubble__text">{turn.question}</p>
          {turn.budgetLimitUsd !== null && (
            <span className="user-bubble__budget tabular-nums">
              Tope: {formatUsd(turn.budgetLimitUsd)}
            </span>
          )}
        </div>
      </div>

      {turn.status === "loading" && <LoadingTurn />}

      {turn.status === "error" && (
        <div className="assistant-error" role="alert">
          <p className="assistant-error__title">
            No fue posible completar esta consulta
          </p>
          <p className="assistant-error__copy">
            {turn.errorMessage ||
              "Ocurrió un inconveniente al preparar la recomendación. Intenta nuevamente."}
          </p>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => onRetryTurn(turn)}
          >
            Reintentar
          </button>
        </div>
      )}

      {turn.status === "done" && turn.response && (
        <div className="assistant-response">
          <div className="assistant-prose-wrap">
            <MarkdownText content={visibleText} />
            {isRevealing && (
              <button
                type="button"
                className="btn-link reveal-skip-btn"
                onClick={revealAll}
              >
                Mostrar completo
              </button>
            )}
          </div>

          <div className="assistant-widgets">
            {turn.response.verifier.verdict === "pass" ? (
              <div className="policy-inline-ok">
                <CheckMarkIcon />
                <span>
                  {sanitizeVerifierReason(
                    turn.response.verifier.verdict,
                    turn.response.verifier.reason
                  )}
                </span>
              </div>
            ) : (
              <div
                className={`policy-banner ${
                  turn.response.verifier.verdict === "fail"
                    ? "policy-banner--fail"
                    : "policy-banner--unsure"
                }`}
                role="status"
              >
                <span className="policy-banner__icon">
                  {turn.response.verifier.verdict === "fail" ? (
                    <BlockIcon />
                  ) : (
                    <AlertIcon />
                  )}
                </span>
                <div>
                  <strong className="policy-banner__title">
                    {turn.response.verifier.verdict === "fail"
                      ? "Fuera de política"
                      : "Requiere revisión del equipo"}
                  </strong>
                  <p className="policy-banner__copy">
                    {sanitizeVerifierReason(
                      turn.response.verifier.verdict,
                      turn.response.verifier.reason
                    )}
                  </p>
                </div>
              </div>
            )}

            <dl className="kpi-strip" aria-label="Indicadores clave de la opción">
              <div className="kpi-strip__item">
                <dt className="kpi-strip__label">Riesgo estimado</dt>
                <dd className="kpi-strip__value tabular-nums">
                  <span>
                    {formatProbabilityPct(turn.response.base_churn_probability)}
                  </span>
                  {bestScenario && (
                    <>
                      <span className="kpi-strip__arrow" aria-hidden="true">
                        &rarr;
                      </span>
                      <strong>
                        {formatProbabilityPct(bestScenario.churn_probability)}
                      </strong>
                    </>
                  )}
                  <span className={`status-tag ${riskTagClass}`}>
                    {getRiskLabel(turn.response.risk_level)}
                  </span>
                </dd>
              </div>

              {bestScenario && (
                <>
                  <div className="kpi-strip__item">
                    <dt className="kpi-strip__label">Ingreso protegido</dt>
                    <dd className="kpi-strip__value tabular-nums">
                      <strong>
                        {formatUsd(bestScenario.expected_arr_saved_usd)}
                      </strong>
                    </dd>
                  </div>

                  <div className="kpi-strip__item">
                    <dt className="kpi-strip__label">Beneficio neto</dt>
                    <dd
                      className={`kpi-strip__value tabular-nums ${
                        bestScenario.net_value_usd > 0
                          ? "text-ok"
                          : bestScenario.net_value_usd < 0
                            ? "text-danger"
                            : ""
                      }`}
                    >
                      <strong>{formatUsd(bestScenario.net_value_usd)}</strong>
                    </dd>
                  </div>
                </>
              )}
            </dl>

            <HitlApprovalPanel
              actionId={turn.response.pending_action_id}
              createdAt={turn.response.pending_action_created_at}
              offerSummary={bestScenario?.label ?? null}
              existingRecord={matchingAction}
              localDecision={turn.hitlDecision}
              onDecisionRecorded={(decision) =>
                onDecisionRecorded(turn.id, decision)
              }
            />

            <ScenarioTable
              scenarios={turn.response.scenarios}
              bestScenarioLabel={bestScenario?.label ?? null}
            />
          </div>
        </div>
      )}
    </article>
  );
}
