import { useId, useMemo, useState } from "react";
import type { B2BAccount, PlanTier } from "../types/api";
import {
  formatUsd,
  getAttentionLabel,
  isPriorityAttention,
} from "../utils/format";
import { SearchIcon } from "./Icons";

type PlanFilter = "Todos" | PlanTier;
type AttentionFilter = "Todas" | "Atención prioritaria" | "Estables";
type SortOption = "usage_drop" | "arr_desc" | "name_asc";

interface PortfolioDirectoryProps {
  accounts: B2BAccount[];
  loading: boolean;
  error: string | null;
  onSelectAccount: (accountId: string) => void;
  onRetry: () => void;
}

const PLAN_OPTIONS: PlanFilter[] = ["Todos", "Enterprise", "Growth", "Starter"];
const ATTENTION_OPTIONS: AttentionFilter[] = [
  "Todas",
  "Atención prioritaria",
  "Estables",
];

export function PortfolioDirectory({
  accounts,
  loading,
  error,
  onSelectAccount,
  onRetry,
}: PortfolioDirectoryProps) {
  const searchId = useId();
  const sortId = useId();

  const [query, setQuery] = useState("");
  const [planFilter, setPlanFilter] = useState<PlanFilter>("Todos");
  const [attentionFilter, setAttentionFilter] =
    useState<AttentionFilter>("Todas");
  const [sortBy, setSortBy] = useState<SortOption>("usage_drop");

  const priorityCount = useMemo(
    () => accounts.filter(isPriorityAttention).length,
    [accounts]
  );

  const visibleAccounts = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const list = accounts.filter((acc) => {
      if (normalized && !acc.company_alias.toLowerCase().includes(normalized)) {
        return false;
      }
      if (planFilter !== "Todos" && acc.plan_tier !== planFilter) {
        return false;
      }
      const priority = isPriorityAttention(acc);
      if (attentionFilter === "Atención prioritaria" && !priority) {
        return false;
      }
      if (attentionFilter === "Estables" && priority) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === "usage_drop") {
        return b.usage_drop_pct - a.usage_drop_pct || b.arr_usd - a.arr_usd;
      }
      if (sortBy === "arr_desc") {
        return b.arr_usd - a.arr_usd;
      }
      return a.company_alias.localeCompare(b.company_alias, "es");
    });
  }, [accounts, query, planFilter, attentionFilter, sortBy]);

  const hasActiveFilters =
    query.trim() !== "" ||
    planFilter !== "Todos" ||
    attentionFilter !== "Todas";

  function resetFilters() {
    setQuery("");
    setPlanFilter("Todos");
    setAttentionFilter("Todas");
  }

  return (
    <section className="directory-view" aria-labelledby="directory-heading">
      <div className="directory-view__inner">
        <div className="directory-header">
          <div>
            <h1 id="directory-heading" className="directory-title">
              Cartera de empresas
            </h1>
            <p className="directory-summary tabular-nums">
              {accounts.length} cuentas activas · {priorityCount} con atención
              prioritaria
            </p>
          </div>
        </div>

        <div className="directory-toolbar">
          <div className="directory-search">
            <label htmlFor={searchId} className="sr-only">
              Buscar empresa en cartera
            </label>
            <span className="directory-search__icon">
              <SearchIcon />
            </span>
            <input
              id={searchId}
              type="search"
              className="text-input directory-search__input"
              placeholder="Buscar por nombre de empresa..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          <div className="directory-sort">
            <label htmlFor={sortId} className="directory-sort__label">
              Ordenar por
            </label>
            <select
              id={sortId}
              className="select-input"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as SortOption)}
            >
              <option value="usage_drop">Mayor riesgo de uso</option>
              <option value="arr_desc">Mayor ingreso anual</option>
              <option value="name_asc">Nombre A-Z</option>
            </select>
          </div>
        </div>

        <div className="directory-filters">
          <div
            className="filter-group"
            role="group"
            aria-label="Filtrar por plan"
          >
            {PLAN_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                className={`filter-pill ${
                  planFilter === option ? "filter-pill--active" : ""
                }`}
                aria-pressed={planFilter === option}
                onClick={() => setPlanFilter(option)}
              >
                {option}
              </button>
            ))}
          </div>

          <div
            className="filter-group"
            role="group"
            aria-label="Filtrar por nivel de atención"
          >
            {ATTENTION_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                className={`filter-pill ${
                  attentionFilter === option ? "filter-pill--active" : ""
                }`}
                aria-pressed={attentionFilter === option}
                onClick={() => setAttentionFilter(option)}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        {loading && accounts.length === 0 ? (
          <div className="directory-skeletons" aria-label="Cargando cartera">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="directory-skeleton-row" />
            ))}
          </div>
        ) : error && accounts.length === 0 ? (
          <div className="state-panel" role="alert">
            <p className="state-panel__title">
              No fue posible cargar las cuentas
            </p>
            <p className="state-panel__copy">{error}</p>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={onRetry}
            >
              Intentar nuevamente
            </button>
          </div>
        ) : visibleAccounts.length === 0 ? (
          <div className="state-panel">
            <p className="state-panel__title">Sin empresas con estos filtros</p>
            <p className="state-panel__copy">
              Ajusta la búsqueda o limpia los filtros activos para ver toda la
              cartera.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                className="btn btn--secondary"
                onClick={resetFilters}
              >
                Limpiar filtros
              </button>
            )}
          </div>
        ) : (
          <div className="directory-list-wrap">
            <div className="directory-list-head" aria-hidden="true">
              <span>Empresa</span>
              <span>Plan</span>
              <span className="align-right">Ingreso anual</span>
              <span className="align-right">Caída de uso</span>
              <span className="align-right">Tickets / SLA</span>
              <span>Estado</span>
            </div>

            <ul className="directory-list">
              {visibleAccounts.map((acc) => {
                const priority = isPriorityAttention(acc);
                return (
                  <li key={acc.account_id} className="directory-list__item">
                    <button
                      type="button"
                      className="directory-row"
                      onClick={() => onSelectAccount(acc.account_id)}
                    >
                      <span className="directory-row__company">
                        <span className="directory-row__name">
                          {acc.company_alias}
                        </span>
                        <span className="directory-row__sub">
                          Tope {acc.max_discount_policy_pct}% descuento
                        </span>
                      </span>

                      <span className="directory-row__plan">
                        <span className="directory-mobile-label">Plan</span>
                        <span>{acc.plan_tier}</span>
                      </span>

                      <span className="directory-row__metric align-right tabular-nums">
                        <span className="directory-mobile-label">ARR anual</span>
                        <span>{formatUsd(acc.arr_usd)}</span>
                      </span>

                      <span
                        className={`directory-row__metric align-right tabular-nums ${
                          acc.usage_drop_pct >= 40
                            ? "text-danger"
                            : acc.usage_drop_pct >= 20
                              ? "text-warn"
                              : ""
                        }`}
                      >
                        <span className="directory-mobile-label">Uso</span>
                        <span>-{acc.usage_drop_pct}%</span>
                      </span>

                      <span className="directory-row__metric align-right tabular-nums">
                        <span className="directory-mobile-label">
                          Tickets / SLA
                        </span>
                        <span>
                          {acc.open_tickets} · {acc.sla_breaches} SLA
                        </span>
                      </span>

                      <span className="directory-row__status">
                        <span
                          className={`status-tag ${
                            priority ? "status-tag--danger" : "status-tag--ok"
                          }`}
                        >
                          {getAttentionLabel(acc)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
