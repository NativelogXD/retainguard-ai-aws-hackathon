import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { B2BAccount } from "../types/api";
import type { ResolvedTheme } from "../hooks/useTheme";
import { isPriorityAttention } from "../utils/format";
import {
  CloseIcon,
  GuideCompassIcon,
  MoonIcon,
  PortfolioGridIcon,
  SearchIcon,
  ShieldAxisMark,
  SidebarCollapseIcon,
  SunIcon,
} from "./Icons";

interface SidebarProps {
  accounts: B2BAccount[];
  loading: boolean;
  error: string | null;
  activeView: "workspace" | "directory";
  selectedAccountId: string;
  collapsedDesktop: boolean;
  mobileOpen: boolean;
  resolvedTheme: ResolvedTheme;
  onSelectAccount: (accountId: string) => void;
  onOpenDirectory: () => void;
  onRetryAccounts: () => void;
  onToggleCollapseDesktop: () => void;
  onCloseMobile: () => void;
  onReplayTour: () => void;
  onToggleTheme: () => void;
}

export function Sidebar({
  accounts,
  loading,
  error,
  activeView,
  selectedAccountId,
  collapsedDesktop,
  mobileOpen,
  resolvedTheme,
  onSelectAccount,
  onOpenDirectory,
  onRetryAccounts,
  onToggleCollapseDesktop,
  onCloseMobile,
  onReplayTour,
  onToggleTheme,
}: SidebarProps) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const drawerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseMobile();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const filteredAccounts = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return accounts;
    return accounts.filter(
      (acc) =>
        acc.company_alias.toLowerCase().includes(normalized) ||
        acc.plan_tier.toLowerCase().includes(normalized)
    );
  }, [accounts, query]);

  const isDark = resolvedTheme === "dark";

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={onCloseMobile}
        />
      )}

      <aside
        ref={drawerRef}
        data-tour="sidebar"
        aria-label="Navegación de empresas"
        className={`sidebar ${collapsedDesktop ? "sidebar--collapsed" : ""} ${
          mobileOpen ? "sidebar--mobile-open" : ""
        }`}
      >
        <div className="sidebar__header">
          <div className="sidebar__brand">
            <span className="brand-emblem">
              <ShieldAxisMark />
            </span>
            <span className="sidebar__brand-name">RetainGuard</span>
          </div>

          <button
            type="button"
            className="icon-btn sidebar__collapse-btn"
            onClick={onToggleCollapseDesktop}
            aria-label="Contraer barra lateral"
            title="Contraer barra lateral"
          >
            <SidebarCollapseIcon />
          </button>

          <button
            type="button"
            className="icon-btn sidebar__close-mobile"
            onClick={onCloseMobile}
            aria-label="Cerrar menú de empresas"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="sidebar__search">
          <label htmlFor={searchId} className="sr-only">
            Buscar empresa
          </label>
          <span className="sidebar__search-icon">
            <SearchIcon />
          </span>
          <input
            id={searchId}
            type="search"
            className="sidebar__search-input"
            placeholder="Buscar empresa..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            disabled={loading && accounts.length === 0}
          />
        </div>

        <div className="sidebar__directory-wrap">
          <button
            type="button"
            className={`sidebar__directory-btn ${
              activeView === "directory" ? "sidebar__directory-btn--active" : ""
            }`}
            aria-current={activeView === "directory" ? "page" : undefined}
            onClick={() => {
              onOpenDirectory();
              onCloseMobile();
            }}
          >
            <PortfolioGridIcon />
            <span>Todas las empresas</span>
            <span className="sidebar__count tabular-nums">{accounts.length}</span>
          </button>
        </div>

        <div className="sidebar__section-label">Cartera B2B</div>

        <nav className="sidebar__list" aria-label="Empresas B2B">
          {loading && accounts.length === 0 ? (
            <div className="sidebar__skeletons" aria-label="Cargando empresas">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="sidebar__skeleton-row" />
              ))}
            </div>
          ) : error && accounts.length === 0 ? (
            <div className="sidebar__state-box" role="alert">
              <p className="sidebar__state-text">{error}</p>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={onRetryAccounts}
              >
                Reintentar
              </button>
            </div>
          ) : filteredAccounts.length === 0 ? (
            <div className="sidebar__state-box">
              <p className="sidebar__state-text">
                No hay coincidencias para &ldquo;{query.trim()}&rdquo;.
              </p>
              {query && (
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setQuery("")}
                >
                  Limpiar búsqueda
                </button>
              )}
            </div>
          ) : (
            <ul className="account-nav-list">
              {filteredAccounts.map((acc) => {
                const isActive =
                  activeView === "workspace" && acc.account_id === selectedAccountId;
                const needsAttention = isPriorityAttention(acc);
                return (
                  <li key={acc.account_id}>
                    <button
                      type="button"
                      className={`account-nav-item ${
                        isActive ? "account-nav-item--active" : ""
                      }`}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => {
                        onSelectAccount(acc.account_id);
                        onCloseMobile();
                      }}
                    >
                      <span className="account-nav-item__main">
                        <span className="account-nav-item__name">
                          {acc.company_alias}
                        </span>
                        <span className="account-nav-item__plan">
                          {acc.plan_tier}
                        </span>
                      </span>
                      <span
                        className={`account-nav-item__signal tabular-nums ${
                          needsAttention
                            ? "account-nav-item__signal--attention"
                            : "account-nav-item__signal--stable"
                        }`}
                      >
                        {acc.usage_drop_pct > 0
                          ? `-${acc.usage_drop_pct}%`
                          : "Estable"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <div className="sidebar__footer">
          <button
            type="button"
            className="sidebar__util-btn"
            onClick={() => {
              onCloseMobile();
              onReplayTour();
            }}
          >
            <GuideCompassIcon />
            <span>Guía rápida</span>
          </button>

          <button
            type="button"
            className="sidebar__util-btn"
            onClick={onToggleTheme}
            aria-pressed={isDark}
            aria-label={isDark ? "Cambiar a tema claro" : "Cambiar a tema oscuro"}
          >
            {isDark ? <SunIcon /> : <MoonIcon />}
            <span>{isDark ? "Claro" : "Oscuro"}</span>
          </button>
        </div>
      </aside>
    </>
  );
}
