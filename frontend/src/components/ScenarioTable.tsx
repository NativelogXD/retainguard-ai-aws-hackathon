import type { ScenarioOutcome } from "../types/api";
import {
  formatPctPoints,
  formatProbabilityPct,
  formatUsd,
} from "../utils/format";

interface ScenarioTableProps {
  scenarios: ScenarioOutcome[];
  bestScenarioLabel: string | null;
}

export function ScenarioTable({
  scenarios,
  bestScenarioLabel,
}: ScenarioTableProps) {
  if (!scenarios.length) return null;

  return (
    <details className="scenario-disclosure">
      <summary className="scenario-disclosure__summary">
        <span>Comparativa de opciones ({scenarios.length})</span>
        <span className="scenario-disclosure__hint">Ver detalle</span>
      </summary>

      <div className="scenario-table-wrap">
        <table className="scenario-table">
          <thead>
            <tr>
              <th scope="col">Opción</th>
              <th scope="col" className="align-right">
                Riesgo final
              </th>
              <th scope="col" className="align-right">
                Ingreso protegido
              </th>
              <th scope="col" className="align-right">
                Costo
              </th>
              <th scope="col" className="align-right">
                Beneficio neto
              </th>
              <th scope="col">Política</th>
            </tr>
          </thead>
          <tbody>
            {scenarios.map((scenario) => {
              const isBest =
                bestScenarioLabel !== null &&
                scenario.label === bestScenarioLabel;
              return (
                <tr
                  key={scenario.label}
                  className={isBest ? "scenario-row--recommended" : ""}
                >
                  <td data-label="Opción">
                    <span className="scenario-label">
                      <span>{scenario.label}</span>
                      {isBest && (
                        <span className="status-tag status-tag--accent">
                          Recomendada
                        </span>
                      )}
                    </span>
                  </td>
                  <td
                    data-label="Riesgo final"
                    className="align-right tabular-nums"
                  >
                    {formatProbabilityPct(scenario.churn_probability)}
                    <span className="scenario-sub">
                      {formatPctPoints(scenario.risk_reduction_pct_pts)}
                    </span>
                  </td>
                  <td
                    data-label="Ingreso protegido"
                    className="align-right tabular-nums"
                  >
                    {formatUsd(scenario.expected_arr_saved_usd)}
                  </td>
                  <td
                    data-label="Costo"
                    className="align-right tabular-nums"
                  >
                    {formatUsd(scenario.incentive_cost_usd)}
                  </td>
                  <td
                    data-label="Beneficio neto"
                    className={`align-right tabular-nums ${
                      scenario.net_value_usd > 0
                        ? "text-ok"
                        : scenario.net_value_usd < 0
                          ? "text-danger"
                          : ""
                    }`}
                  >
                    <strong>{formatUsd(scenario.net_value_usd)}</strong>
                  </td>
                  <td data-label="Política">
                    <span
                      className={`status-tag ${
                        scenario.policy_compliant
                          ? "status-tag--ok"
                          : "status-tag--danger"
                      }`}
                    >
                      {scenario.policy_compliant
                        ? "En política"
                        : "Fuera de tope"}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
