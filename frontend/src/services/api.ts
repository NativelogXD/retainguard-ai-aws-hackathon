import type {
  AccountActionsResponse,
  AccountsResponse,
  ApprovalRequest,
  ApprovalResponse,
  CopilotRequest,
  CopilotResponse,
  HealthResponse,
} from "../types/api";

export const SERVICE_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "https://3j2fk4zrbj.execute-api.us-east-2.amazonaws.com"
).replace(/\/+$/, "");

export class ServiceError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ServiceError";
    this.status = status;
    this.details = details;
  }
}

async function requestService<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 30000
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${SERVICE_BASE_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });

    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errorObj = parsed as { error?: string; details?: Array<{ msg?: string }> } | null;
      const detailMsg = errorObj?.details?.[0]?.msg;
      const fallback =
        response.status === 400 || response.status === 422
          ? "Revisa los datos ingresados e intenta nuevamente."
          : "No fue posible completar la solicitud en este momento. Intenta nuevamente.";
      const rawMessage = detailMsg
        ? `${errorObj?.error ?? "Dato no válido"}: ${detailMsg}`
        : errorObj?.error || fallback;
      const safeMessage = /http|aws|amazon|sagemaker|bedrock|dynamodb|lambda|json|endpoint/i.test(
        rawMessage
      )
        ? fallback
        : rawMessage;
      throw new ServiceError(safeMessage, response.status, errorObj?.details);
    }

    return parsed as T;
  } catch (err) {
    if (err instanceof ServiceError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ServiceError(
        "La consulta tardó más de lo esperado. Revisa tu conexión e intenta nuevamente.",
        408
      );
    }
    throw new ServiceError(
      "No fue posible conectar con RetainGuard en este momento. Revisa tu conexión e intenta nuevamente.",
      0
    );
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function fetchHealth(): Promise<HealthResponse> {
  return requestService<HealthResponse>("/health", { method: "GET" }, 10000);
}

export function fetchAccounts(): Promise<AccountsResponse> {
  return requestService<AccountsResponse>("/accounts", { method: "GET" }, 12000);
}

export function fetchAccountActions(accountId: string): Promise<AccountActionsResponse> {
  return requestService<AccountActionsResponse>(
    `/accounts/${encodeURIComponent(accountId)}/actions`,
    { method: "GET" },
    12000
  );
}

export function invokeCopilot(payload: CopilotRequest): Promise<CopilotResponse> {
  const body: Record<string, unknown> = {
    account_id: payload.account_id,
    question: payload.question.trim(),
  };
  if (typeof payload.budget_limit_usd === "number" && Number.isFinite(payload.budget_limit_usd)) {
    body.budget_limit_usd = payload.budget_limit_usd;
  }
  return requestService<CopilotResponse>(
    "/copilot",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
    45000
  );
}

export function submitApproval(payload: ApprovalRequest): Promise<ApprovalResponse> {
  return requestService<ApprovalResponse>(
    "/approve",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    15000
  );
}
