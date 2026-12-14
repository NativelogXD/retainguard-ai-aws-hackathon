export type PlanTier = "Starter" | "Growth" | "Enterprise";
export type RiskLevel = "ALTO" | "MEDIO" | "BAJO";
export type VerifierVerdict = "pass" | "fail" | "unsure";
export type ActionStatus = "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
export type ApprovalDecision = "APPROVED" | "REJECTED";

export interface HealthResponse {
  ok: boolean;
  service?: string;
  time?: string;
}

export interface B2BAccount {
  account_id: string;
  company_alias: string;
  plan_tier: PlanTier;
  arr_usd: number;
  tenure_months: number;
  usage_drop_pct: number;
  open_tickets: number;
  sla_breaches: number;
  payment_delay_days: number;
  max_discount_policy_pct: number;
}

export interface AccountsResponse {
  accounts: B2BAccount[];
}

export interface ScenarioOutcome {
  label: string;
  discount_offered_pct: number;
  priority_support_offered: number;
  contract_extension_days: number;
  churn_probability: number;
  risk_reduction_pct_pts: number;
  expected_arr_saved_usd: number;
  incentive_cost_usd: number;
  net_value_usd: number;
  policy_compliant: boolean;
}

export interface VerifierResult {
  reason: string;
  verdict: VerifierVerdict;
  policy_violations: string[];
  missing_citations: string[];
}

export interface CopilotRequest {
  account_id: string;
  question: string;
  budget_limit_usd?: number | null;
}

export interface CopilotResponse {
  account: B2BAccount;
  risk_level: RiskLevel;
  base_churn_probability: number;
  scenarios: ScenarioOutcome[];
  recommendation_markdown: string;
  pending_action_id: string | null;
  pending_action_created_at: string | null;
  verifier: VerifierResult;
}

export interface ActionRecord {
  action_id: string;
  created_at: string;
  account_id: string;
  company_alias: string;
  recommended_offer: string;
  discount_pct: number;
  priority_support: boolean;
  contract_extension_days: number;
  expected_arr_saved_usd: number;
  net_value_usd: number;
  status: ActionStatus;
  decided_at?: string;
  reviewer_note?: string;
}

export interface AccountActionsResponse {
  account_id: string;
  actions: ActionRecord[];
}

export interface ApprovalRequest {
  action_id: string;
  created_at: string;
  decision: ApprovalDecision;
  reviewer_note: string;
}

export interface ApprovalResponse {
  ok: boolean;
  action: ActionRecord;
}

export interface ConversationTurn {
  id: string;
  accountId: string;
  accountAlias: string;
  question: string;
  budgetLimitUsd: number | null;
  submittedAt: string;
  status: "loading" | "done" | "error";
  response?: CopilotResponse;
  errorMessage?: string;
  hitlDecision?: {
    status: ApprovalDecision;
    decidedAt?: string;
    reviewerNote: string;
  };
}
