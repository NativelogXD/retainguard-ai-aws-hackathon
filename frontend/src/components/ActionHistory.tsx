import { useId, useState } from "react";
import type { ActionRecord, ApprovalDecision, B2BAccount } from "../types/api";
import { ServiceError, submitApproval } from "../services/api";
import { formatDateTime, formatUsd, getStatusLabel } from "../utils/format";
import {
  BlockIcon,
  ChatBubbleIcon,
  CheckMarkIcon,
  RefreshIcon,
} from "./Icons";

interface ActionHistoryProps {
  account: B2BAccount | null;
  actions: ActionRecord[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onGoToChat: () => void;
  onActionDecided: (updated: ActionRecord) => void;
}

interface PendingRowControlsProps {
  record: ActionRecord;
  onDecided: (updated: ActionRecord) => void;
}

function PendingRowControls({ record, onDecided }: PendingRowControlsProps) {
  const noteId = useId();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: ApprovalDecision) {
    if (busy) return;
    setBusy(decision);
    setError(null);
    try {
      const result = await submitApproval({
        action_id: record.action_id,
        created_at: record.created_at,
        decision,
        reviewer_note: note.trim(),
      });
      onDecided(result.action);
    } catch (err) {
      setError(
        err instanceof ServiceError
          ? err.message
          : "No fue posible registrar la decisión. Intenta nuevamente."
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="history-inline-approval">
      <div className="history-inline-approval__field">
        <label htmlFor={noteId} className="sr-only">
          Nota opcional para esta propuesta
        </label>
        <input
          id={noteId}
          type="text"
          className="text-input text-input--compact"
          maxLength={250}
          placeholder="Nota opcional de aprobación o rechazo..."
          value={note}
          onChange={(event) => setNote(event.target.value)}
          disabled={busy !== null}
        />
      </div>

      {error && (
        <p className="inline-error-text" role="alert">
          {error}
        </p>
      )}

      <div className="history-inline-approval__actions">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy !== null}
          onClick={() => void decide("APPROVED")}
        >
          <CheckMarkIcon />
          {busy === "APPROVED" ? "Aprobando..." : "Aprobar"}
        </button>
        <button
          type="button"
          className="btn btn--danger-outline btn--sm"
          disabled={busy !== null}
          onClick={() => void decide("REJECTED")}
        >
          <BlockIcon />
          {busy === "REJECTED" ? "Rechazando..." : "Rechazar"}
        </button>
      </div>
    </div>
  );
}

export function ActionHistory({
  account,
  actions,
  loading,
  error,
  onRefresh,
  onGoToChat,
  onActionDecided,
}: ActionHistoryProps) {
  return (
    <section className="history-view" aria-labelledby="history-heading">
      <div className="history-view__inner">
        <div className="history-header">
          <div>
            <h2 id="history-heading" className="history-title">
              Historial de propuestas
            </h2>
            {account && (
              <p className="history-subtitle">
                Propuestas comerciales registradas para {account.company_alias}
              </p>
            )}
          </div>

          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={onRefresh}
            disabled={loading || !account}
          >
            <RefreshIcon className={loading ? "spin-icon" : ""} />
            {loading ? "Actualizando..." : "Actualizar"}
          </button>
        </div>

        {error ? (
          <div className="state-panel" role="alert">
            <p className="state-panel__title">
              No fue posible consultar el historial
            </p>
            <p className="state-panel__copy">{error}</p>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={onRefresh}
            >
              Intentar nuevamente
            </button>
          </div>
        ) : loading && actions.length === 0 ? (
          <div
            className="history-skeletons"
            aria-label="Cargando historial de propuestas"
          >
            <div className="history-skeleton-row" />
            <div className="history-skeleton-row" />
          </div>
        ) : actions.length === 0 ? (
          <div className="state-panel">
            <p className="state-panel__title">Sin propuestas registradas</p>
            <p className="state-panel__copy">
              Solicita un plan de retención en el chat para generar la primera
              propuesta sujeta a aprobación.
            </p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={onGoToChat}
            >
              <ChatBubbleIcon />
              Ir al chat
            </button>
          </div>
        ) : (
          <ul className="history-list">
            {actions.map((item) => {
              const statusTone =
                item.status === "APPROVED"
                  ? "status-tag--ok"
                  : item.status === "REJECTED"
                    ? "status-tag--danger"
                    : "status-tag--warn";

              return (
                <li key={`${item.action_id}-${item.created_at}`} className="history-item">
                  <div className="history-item__top">
                    <span className="history-item__offer">
                      {item.recommended_offer}
                    </span>
                    <span className={`status-tag ${statusTone}`}>
                      {getStatusLabel(item.status)}
                    </span>
                  </div>

                  <div className="history-item__metrics tabular-nums">
                    <span>
                      Ingreso protegido:{" "}
                      <strong>{formatUsd(item.expected_arr_saved_usd)}</strong>
                    </span>
                    <span>
                      Beneficio neto:{" "}
                      <strong>{formatUsd(item.net_value_usd)}</strong>
                    </span>
                    <span className="history-item__date">
                      {formatDateTime(item.decided_at || item.created_at)}
                    </span>
                  </div>

                  {item.reviewer_note && (
                    <p className="history-item__note">
                      Nota: {item.reviewer_note}
                    </p>
                  )}

                  {item.status === "PENDING_APPROVAL" && (
                    <PendingRowControls
                      record={item}
                      onDecided={onActionDecided}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
