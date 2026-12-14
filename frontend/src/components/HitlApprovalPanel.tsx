import { useId, useState } from "react";
import type { ActionRecord, ApprovalDecision } from "../types/api";
import { ServiceError, submitApproval } from "../services/api";
import { formatDateTime, getStatusLabel } from "../utils/format";
import { BlockIcon, CheckMarkIcon } from "./Icons";

interface HitlApprovalPanelProps {
  actionId: string | null;
  createdAt: string | null;
  offerSummary: string | null;
  existingRecord?: ActionRecord;
  localDecision?: {
    status: ApprovalDecision;
    decidedAt?: string;
    reviewerNote: string;
  };
  onDecisionRecorded: (decision: {
    status: ApprovalDecision;
    decidedAt?: string;
    reviewerNote: string;
  }) => void;
}

export function HitlApprovalPanel({
  actionId,
  createdAt,
  offerSummary,
  existingRecord,
  localDecision,
  onDecisionRecorded,
}: HitlApprovalPanelProps) {
  const noteInputId = useId();
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!actionId || !createdAt) {
    return (
      <div className="decision-widget decision-widget--muted">
        <div className="decision-widget__head">
          <h3 className="decision-widget__title">Decisión de propuesta</h3>
          <span className="status-tag status-tag--neutral">
            Sin borrador creado
          </span>
        </div>
        <p className="decision-widget__copy">
          No se generó un borrador de incentivo porque ninguna opción cumplió al
          mismo tiempo la política de descuento y un beneficio neto positivo.
        </p>
      </div>
    );
  }

  const persistedStatus =
    localDecision?.status ??
    (existingRecord && existingRecord.status !== "PENDING_APPROVAL"
      ? existingRecord.status
      : null);

  const persistedNote =
    localDecision?.reviewerNote ?? existingRecord?.reviewer_note ?? "";
  const persistedDecidedAt =
    localDecision?.decidedAt ?? existingRecord?.decided_at;
  const displayOffer = existingRecord?.recommended_offer || offerSummary;

  async function handleDecision(decision: ApprovalDecision) {
    if (!actionId || !createdAt || submitting) return;
    setSubmitting(decision);
    setError(null);
    try {
      const result = await submitApproval({
        action_id: actionId,
        created_at: createdAt,
        decision,
        reviewer_note: note.trim(),
      });
      onDecisionRecorded({
        status: decision,
        decidedAt: result.action.decided_at,
        reviewerNote: result.action.reviewer_note ?? note.trim(),
      });
    } catch (err) {
      setError(
        err instanceof ServiceError
          ? err.message
          : "No fue posible registrar la decisión en este momento. Intenta nuevamente."
      );
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <div className="decision-widget">
      <div className="decision-widget__head">
        <div>
          <h3 className="decision-widget__title">Decisión de propuesta</h3>
          {displayOffer && (
            <p className="decision-widget__offer">{displayOffer}</p>
          )}
        </div>
        <span
          className={`status-tag ${
            persistedStatus === "APPROVED"
              ? "status-tag--ok"
              : persistedStatus === "REJECTED"
                ? "status-tag--danger"
                : "status-tag--warn"
          }`}
        >
          {getStatusLabel(persistedStatus ?? "PENDING_APPROVAL")}
        </span>
      </div>

      {persistedStatus ? (
        <div className="decision-confirmed" role="status" aria-live="polite">
          <p className="decision-confirmed__headline">
            {persistedStatus === "APPROVED"
              ? "Propuesta aprobada y registrada en el historial de la cuenta."
              : "Propuesta rechazada sin aplicar incentivos."}
          </p>
          {persistedNote && (
            <p className="decision-confirmed__meta">Nota: {persistedNote}</p>
          )}
          {persistedDecidedAt && (
            <p className="decision-confirmed__meta">
              {formatDateTime(persistedDecidedAt)}
            </p>
          )}
        </div>
      ) : (
        <div className="decision-form">
          <div className="decision-field">
            <label htmlFor={noteInputId} className="field-label">
              Nota opcional
            </label>
            <input
              id={noteInputId}
              type="text"
              className="text-input text-input--compact"
              maxLength={250}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Ej. Validado con dirección comercial para renovación"
              disabled={submitting !== null}
            />
          </div>

          {error && (
            <p className="inline-error-text" role="alert">
              {error}
            </p>
          )}

          <div className="decision-actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={submitting !== null}
              onClick={() => void handleDecision("APPROVED")}
            >
              <CheckMarkIcon />
              {submitting === "APPROVED" ? "Aprobando..." : "Aprobar propuesta"}
            </button>

            <button
              type="button"
              className="btn btn--danger-outline"
              disabled={submitting !== null}
              onClick={() => void handleDecision("REJECTED")}
            >
              <BlockIcon />
              {submitting === "REJECTED" ? "Rechazando..." : "Rechazar"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
