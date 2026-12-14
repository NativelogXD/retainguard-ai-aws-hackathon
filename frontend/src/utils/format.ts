import type { B2BAccount, RiskLevel } from "../types/api";

export function formatUsd(amount: number): string {
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat("es-MX", {
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return amount < 0 ? `-USD ${formatted}` : `USD ${formatted}`;
}

export function formatProbabilityPct(prob: number): string {
  return `${(prob * 100).toFixed(1)}%`;
}

export function formatPctPoints(pts: number): string {
  if (pts <= 0) return "0.0 pts";
  return `-${pts.toFixed(1)} pts`;
}

export function formatDateTime(isoString?: string): string {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat("es-MX", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function getStatusLabel(status: string): string {
  switch (status) {
    case "PENDING_APPROVAL":
      return "Pendiente";
    case "APPROVED":
      return "Aprobada";
    case "REJECTED":
      return "Rechazada";
    default:
      return status;
  }
}

export function getRiskLabel(risk: RiskLevel): string {
  switch (risk) {
    case "ALTO":
      return "Riesgo alto";
    case "MEDIO":
      return "Riesgo medio";
    case "BAJO":
      return "Riesgo bajo";
  }
}

export function isPriorityAttention(account: B2BAccount): boolean {
  return (
    account.usage_drop_pct >= 30 ||
    account.sla_breaches >= 2 ||
    account.payment_delay_days >= 15
  );
}

export function getAttentionLabel(account: B2BAccount): string {
  return isPriorityAttention(account) ? "Atención prioritaria" : "Estable";
}

export function formatTenure(months: number): string {
  if (months === 1) return "1 mes";
  if (months < 12) return `${months} meses`;
  const years = Math.floor(months / 12);
  const rem = months % 12;
  const yearLabel = years === 1 ? "1 año" : `${years} años`;
  if (rem === 0) return yearLabel;
  return `${yearLabel} y ${rem} ${rem === 1 ? "mes" : "meses"}`;
}
