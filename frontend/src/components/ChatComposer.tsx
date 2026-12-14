import { useEffect, useId, useRef, useState } from "react";
import type { B2BAccount } from "../types/api";
import { SendIcon } from "./Icons";

interface ChatComposerProps {
  selectedAccount: B2BAccount | null;
  question: string;
  budgetInput: string;
  isBusy: boolean;
  focusTrigger: number;
  onQuestionChange: (value: string) => void;
  onBudgetChange: (value: string) => void;
  onSubmit: (question: string, budgetLimitUsd: number | null) => void;
}

export function ChatComposer({
  selectedAccount,
  question,
  budgetInput,
  isBusy,
  focusTrigger,
  onQuestionChange,
  onBudgetChange,
  onSubmit,
}: ChatComposerProps) {
  const questionId = useId();
  const budgetId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [question]);

  useEffect(() => {
    if (focusTrigger > 0) {
      textareaRef.current?.focus();
    }
  }, [focusTrigger]);

  function handleFormSubmit(event?: React.FormEvent) {
    event?.preventDefault();
    if (!selectedAccount || isBusy) return;

    const trimmed = question.trim();
    if (trimmed.length < 3) {
      setValidationError("Escribe al menos 3 caracteres para enviar tu consulta.");
      textareaRef.current?.focus();
      return;
    }

    let parsedBudget: number | null = null;
    const trimmedBudget = budgetInput.trim();
    if (trimmedBudget !== "") {
      const numeric = Number(trimmedBudget);
      if (!Number.isFinite(numeric) || numeric < 0) {
        setValidationError("El tope de presupuesto debe ser un monto válido en USD.");
        return;
      }
      parsedBudget = numeric;
    }

    setValidationError(null);
    onSubmit(trimmed, parsedBudget);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleFormSubmit();
    }
  }

  return (
    <div className="composer-slot" data-tour="composer">
      <form
        className="composer-bar"
        onSubmit={handleFormSubmit}
        noValidate
        aria-label="Consulta de retención"
      >
        <div className="composer-bar__input-row">
          <label htmlFor={questionId} className="sr-only">
            Consulta sobre {selectedAccount?.company_alias ?? "la cuenta"}
          </label>
          <textarea
            ref={textareaRef}
            id={questionId}
            className="composer-textarea"
            rows={1}
            maxLength={1000}
            value={question}
            onChange={(event) => {
              onQuestionChange(event.target.value);
              if (validationError) setValidationError(null);
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              selectedAccount
                ? `Consulta sobre ${selectedAccount.company_alias}...`
                : "Selecciona una empresa para comenzar..."
            }
            disabled={!selectedAccount || isBusy}
          />
        </div>

        <div className="composer-bar__footer">
          <div className="composer-budget">
            <label htmlFor={budgetId} className="composer-budget__label">
              Tope USD
            </label>
            <input
              id={budgetId}
              type="number"
              inputMode="decimal"
              min={0}
              step={100}
              className="composer-budget__input tabular-nums"
              placeholder="Sin tope"
              value={budgetInput}
              onChange={(event) => {
                onBudgetChange(event.target.value);
                if (validationError) setValidationError(null);
              }}
              disabled={!selectedAccount || isBusy}
            />
          </div>

          <button
            type="submit"
            className="composer-send-btn"
            disabled={!selectedAccount || isBusy || question.trim().length < 3}
            aria-label="Enviar consulta"
          >
            <SendIcon />
            <span>{isBusy ? "Evaluando" : "Enviar"}</span>
          </button>
        </div>

        {validationError && (
          <p className="composer-error" role="alert">
            {validationError}
          </p>
        )}
      </form>
    </div>
  );
}
