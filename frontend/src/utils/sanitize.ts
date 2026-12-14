import type { VerifierVerdict } from "../types/api";

const CLOUD_PROSE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bAmazon\s+SageMaker\b/gi, "el análisis de retención"],
  [/\bSageMaker\b/gi, "el análisis de retención"],
  [/\bAmazon\s+Bedrock\b/gi, "el asistente comercial"],
  [/\bBedrock\b/gi, "el asistente comercial"],
  [/\bRetainGuardAccounts\b/gi, "el registro de la cuenta"],
  [/\bAmazon\s+DynamoDB\b/gi, "el registro de la cuenta"],
  [/\bDynamoDB\b/gi, "el registro de la cuenta"],
  [/\bAWS\s+Lambda\b/gi, "el sistema comercial"],
  [/\bCloudFront\b/gi, "la plataforma"],
  [/\bAWS\b/gi, "la plataforma"],
  [/\bus-east-2\b/gi, "la operación activa"],
  [/\s*\u2014\s*/g, ", "],
];

const VERIFIER_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bAmazon\s+SageMaker\b/gi, "el análisis predictivo"],
  [/\bSageMaker\b/gi, "el análisis predictivo"],
  [/\bRetainGuardAccounts\b/gi, "el registro de cuentas"],
  [/\bAmazon\s+DynamoDB\b/gi, "el registro de cuentas"],
  [/\bDynamoDB\b/gi, "el registro de cuentas"],
  [/\bAmazon\s+Bedrock\b/gi, "el motor de recomendación"],
  [/\bBedrock\b/gi, "el motor de recomendación"],
  [/\bAWS\b/gi, "el sistema"],
  [/\bLambda\b/gi, "el sistema"],
  [/\s*\u2014\s*/g, ", "],
];

/**
 * Scrubs accidental infrastructure names from model prose without altering
 * any financial figures, percentages, or commercial recommendations.
 */
export function sanitizeRecommendationMarkdown(markdown: string): string {
  if (!markdown) return "";
  let cleaned = markdown;
  for (const [pattern, replacement] of CLOUD_PROSE_REPLACEMENTS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  return cleaned;
}

/**
 * Translates policy verification notices into plain business Spanish.
 */
export function sanitizeVerifierReason(verdict: VerifierVerdict, rawReason: string): string {
  if (verdict === "pass") {
    return "Alineada con la política comercial";
  }
  if (!rawReason || !rawReason.trim()) {
    return verdict === "fail"
      ? "La opción supera los límites de la política comercial."
      : "Conviene revisar esta recomendación antes de aprobarla.";
  }
  let cleaned = rawReason.trim();
  for (const [pattern, replacement] of VERIFIER_REPLACEMENTS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  return cleaned;
}
