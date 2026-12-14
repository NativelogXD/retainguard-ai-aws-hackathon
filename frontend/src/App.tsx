import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type {
  ActionRecord,
  ApprovalDecision,
  B2BAccount,
  ConversationTurn,
} from "./types/api";
import {
  ServiceError,
  fetchAccountActions,
  fetchAccounts,
  fetchHealth,
  invokeCopilot,
} from "./services/api";
import { useTheme } from "./hooks/useTheme";
import { AccountProfileView } from "./components/AccountProfileView";
import { ActionHistory } from "./components/ActionHistory";
import { AssistantTurn } from "./components/AssistantTurn";
import { ChatComposer } from "./components/ChatComposer";
import { MenuListIcon, SidebarCollapseIcon } from "./components/Icons";
import { OnboardingTour } from "./components/OnboardingTour";
import { PortfolioDirectory } from "./components/PortfolioDirectory";
import { Sidebar } from "./components/Sidebar";

type WorkspaceView = "workspace" | "directory";
type WorkspaceTab = "chat" | "account" | "history";

interface QuickPrompt {
  id: string;
  label: string;
  question: string;
  budgetLimitUsd: number | null;
}

const TOUR_STORAGE_KEY = "retainguard:tour:v2";

const QUICK_PROMPTS: QuickPrompt[] = [
  {
    id: "recommended",
    label: "Evaluar plan recomendado",
    question:
      "Analiza el riesgo de cancelación y propone el mejor plan de retención dentro de política.",
    budgetLimitUsd: null,
  },
  {
    id: "budget",
    label: "Plan con tope de USD 4,000",
    question:
      "Propone el mejor plan de retención respetando un presupuesto máximo de USD 4,000.",
    budgetLimitUsd: 4000,
  },
  {
    id: "policy",
    label: "Validar límite de descuento (40%)",
    question:
      "Evalúa si es posible otorgar un 40% de descuento inmediato para retener esta cuenta.",
    budgetLimitUsd: null,
  },
];

const WORKSPACE_TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "chat", label: "Chat" },
  { id: "account", label: "Cuenta" },
  { id: "history", label: "Historial" },
];

function shouldAutoStartTour(): boolean {
  try {
    return window.localStorage.getItem(TOUR_STORAGE_KEY) === null;
  } catch {
    return false;
  }
}

function saveTourState(state: "completed" | "dismissed") {
  try {
    window.localStorage.setItem(TOUR_STORAGE_KEY, state);
  } catch {
    /* Storage unavailable; keep session dismissal in memory. */
  }
}

export function App() {
  const { resolvedTheme, toggleTheme } = useTheme();

  const [healthStatus, setHealthStatus] = useState<
    "loading" | "online" | "offline"
  >("loading");

  const [accounts, setAccounts] = useState<B2BAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");

  const [activeView, setActiveView] = useState<WorkspaceView>("workspace");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("chat");

  const [collapsedDesktop, setCollapsedDesktop] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [actionsByAccount, setActionsByAccount] = useState<
    Record<string, ActionRecord[]>
  >({});
  const [actionsLoading, setActionsLoading] = useState(false);
  const [actionsError, setActionsError] = useState<string | null>(null);

  const [turnsByAccount, setTurnsByAccount] = useState<
    Record<string, ConversationTurn[]>
  >({});
  const [question, setQuestion] = useState("");
  const [budgetInput, setBudgetInput] = useState("");
  const [isCopilotBusy, setIsCopilotBusy] = useState(false);
  const [composerFocusTrigger, setComposerFocusTrigger] = useState(0);

  const [tourOpen, setTourOpen] = useState(false);
  const tourInitializedRef = useRef(false);

  const mobileTriggerRef = useRef<HTMLButtonElement | null>(null);
  const conversationEndRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<WorkspaceTab, HTMLButtonElement | null>>({
    chat: null,
    account: null,
    history: null,
  });

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.account_id === selectedAccountId) ?? null,
    [accounts, selectedAccountId]
  );

  const activeTurns = useMemo(
    () => (selectedAccountId ? turnsByAccount[selectedAccountId] ?? [] : []),
    [turnsByAccount, selectedAccountId]
  );

  const activeActions = useMemo(
    () => (selectedAccountId ? actionsByAccount[selectedAccountId] ?? [] : []),
    [actionsByAccount, selectedAccountId]
  );

  const pendingActionsCount = useMemo(
    () =>
      activeActions.filter((item) => item.status === "PENDING_APPROVAL").length,
    [activeActions]
  );

  const loadHealth = useCallback(async () => {
    setHealthStatus("loading");
    try {
      const data = await fetchHealth();
      setHealthStatus(data.ok ? "online" : "offline");
    } catch {
      setHealthStatus("offline");
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    setAccountsLoading(true);
    setAccountsError(null);
    try {
      const data = await fetchAccounts();
      setAccounts(data.accounts);
      setSelectedAccountId((prev) => {
        if (prev && data.accounts.some((a) => a.account_id === prev)) {
          return prev;
        }
        return data.accounts[0]?.account_id ?? "";
      });
    } catch (err) {
      setAccountsError(
        err instanceof ServiceError
          ? err.message
          : "No fue posible cargar las cuentas en este momento. Intenta nuevamente."
      );
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  const loadActions = useCallback(async (accountId: string) => {
    if (!accountId) return;
    setActionsLoading(true);
    setActionsError(null);
    try {
      const data = await fetchAccountActions(accountId);
      setActionsByAccount((prev) => ({
        ...prev,
        [accountId]: data.actions,
      }));
    } catch (err) {
      setActionsError(
        err instanceof ServiceError
          ? err.message
          : "No fue posible consultar el historial en este momento. Intenta nuevamente."
      );
    } finally {
      setActionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    void loadAccounts();
  }, [loadHealth, loadAccounts]);

  useEffect(() => {
    if (selectedAccountId) {
      void loadActions(selectedAccountId);
    }
  }, [selectedAccountId, loadActions]);

  useEffect(() => {
    if (tourInitializedRef.current || accountsLoading) return;
    tourInitializedRef.current = true;
    if (shouldAutoStartTour()) {
      const timer = window.setTimeout(() => setTourOpen(true), 240);
      return () => window.clearTimeout(timer);
    }
  }, [accountsLoading]);

  const scrollToLatest = useCallback(() => {
    window.requestAnimationFrame(() => {
      conversationEndRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
        block: "end",
      });
    });
  }, []);

  const handleSelectAccount = useCallback((accountId: string) => {
    setSelectedAccountId(accountId);
    setActiveView("workspace");
    setActiveTab("chat");
  }, []);

  const handleCloseMobileDrawer = useCallback(() => {
    setMobileDrawerOpen(false);
    window.requestAnimationFrame(() => {
      mobileTriggerRef.current?.focus();
    });
  }, []);

  const handleGoToChat = useCallback(() => {
    setActiveView("workspace");
    setActiveTab("chat");
    setComposerFocusTrigger((n) => n + 1);
  }, []);

  const handleReplayTour = useCallback(() => {
    setCollapsedDesktop(false);
    setActiveView("workspace");
    setActiveTab("chat");
    window.requestAnimationFrame(() => setTourOpen(true));
  }, []);

  const executeQuery = useCallback(
    async (
      targetAccount: B2BAccount,
      promptText: string,
      budgetLimitUsd: number | null
    ) => {
      if (isCopilotBusy) return;

      const accountId = targetAccount.account_id;
      const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const pendingTurn: ConversationTurn = {
        id: turnId,
        accountId,
        accountAlias: targetAccount.company_alias,
        question: promptText,
        budgetLimitUsd,
        submittedAt: new Date().toISOString(),
        status: "loading",
      };

      setTurnsByAccount((prev) => ({
        ...prev,
        [accountId]: [...(prev[accountId] ?? []), pendingTurn],
      }));
      setQuestion("");
      setIsCopilotBusy(true);
      setActiveTab("chat");
      scrollToLatest();

      try {
        const response = await invokeCopilot({
          account_id: accountId,
          question: promptText,
          budget_limit_usd: budgetLimitUsd,
        });

        setTurnsByAccount((prev) => ({
          ...prev,
          [accountId]: (prev[accountId] ?? []).map((item) =>
            item.id === turnId ? { ...item, status: "done", response } : item
          ),
        }));
        void loadActions(accountId);
        scrollToLatest();
      } catch (err) {
        const errorMessage =
          err instanceof ServiceError
            ? err.message
            : "No fue posible preparar la recomendación en este momento. Intenta nuevamente.";
        setTurnsByAccount((prev) => ({
          ...prev,
          [accountId]: (prev[accountId] ?? []).map((item) =>
            item.id === turnId
              ? { ...item, status: "error", errorMessage }
              : item
          ),
        }));
      } finally {
        setIsCopilotBusy(false);
      }
    },
    [isCopilotBusy, loadActions, scrollToLatest]
  );

  function handleQuickPrompt(preset: QuickPrompt) {
    if (!selectedAccount || isCopilotBusy) return;
    setBudgetInput(
      preset.budgetLimitUsd !== null ? String(preset.budgetLimitUsd) : ""
    );
    void executeQuery(selectedAccount, preset.question, preset.budgetLimitUsd);
  }

  function handleDecisionRecorded(
    turnId: string,
    decision: {
      status: ApprovalDecision;
      decidedAt?: string;
      reviewerNote: string;
    }
  ) {
    if (!selectedAccountId) return;
    setTurnsByAccount((prev) => ({
      ...prev,
      [selectedAccountId]: (prev[selectedAccountId] ?? []).map((item) =>
        item.id === turnId ? { ...item, hitlDecision: decision } : item
      ),
    }));
    void loadActions(selectedAccountId);
  }

  function handleHistoryActionDecided(updated: ActionRecord) {
    const accountId = updated.account_id || selectedAccountId;
    if (!accountId) return;
    setActionsByAccount((prev) => ({
      ...prev,
      [accountId]: (prev[accountId] ?? []).map((item) =>
        item.action_id === updated.action_id ? updated : item
      ),
    }));
    if (updated.status === "APPROVED" || updated.status === "REJECTED") {
      const finalDecision: ApprovalDecision = updated.status;
      setTurnsByAccount((prev) => ({
        ...prev,
        [accountId]: (prev[accountId] ?? []).map((turn) =>
          turn.response?.pending_action_id === updated.action_id
            ? {
                ...turn,
                hitlDecision: {
                  status: finalDecision,
                  decidedAt: updated.decided_at,
                  reviewerNote: updated.reviewer_note ?? "",
                },
              }
            : turn
        ),
      }));
    }
  }

  function handleRetryTurn(turn: ConversationTurn) {
    const account =
      accounts.find((a) => a.account_id === turn.accountId) ?? selectedAccount;
    if (!account) return;
    void executeQuery(account, turn.question, turn.budgetLimitUsd);
  }

  function handleTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % WORKSPACE_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex =
        (currentIndex - 1 + WORKSPACE_TABS.length) % WORKSPACE_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = WORKSPACE_TABS.length - 1;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      const targetTab = WORKSPACE_TABS[nextIndex].id;
      setActiveTab(targetTab);
      tabRefs.current[targetTab]?.focus();
    }
  }

  return (
    <div
      className={`app-shell ${collapsedDesktop ? "app-shell--collapsed" : ""}`}
    >
      <a className="skip-link" href="#main-workspace">
        Ir al contenido principal
      </a>

      <Sidebar
        accounts={accounts}
        loading={accountsLoading}
        error={accountsError}
        activeView={activeView}
        selectedAccountId={selectedAccountId}
        collapsedDesktop={collapsedDesktop}
        mobileOpen={mobileDrawerOpen}
        resolvedTheme={resolvedTheme}
        onSelectAccount={handleSelectAccount}
        onOpenDirectory={() => setActiveView("directory")}
        onRetryAccounts={() => void loadAccounts()}
        onToggleCollapseDesktop={() => setCollapsedDesktop((prev) => !prev)}
        onCloseMobile={handleCloseMobileDrawer}
        onReplayTour={handleReplayTour}
        onToggleTheme={toggleTheme}
      />

      <div className="workspace-column">
        <header className="workspace-topbar">
          <div className="workspace-topbar__left">
            <button
              ref={mobileTriggerRef}
              type="button"
              data-tour="mobile-companies"
              className="btn-topbar-menu"
              onClick={() => setMobileDrawerOpen(true)}
              aria-expanded={mobileDrawerOpen}
              aria-label="Abrir lista de empresas"
            >
              <MenuListIcon />
              <span>Empresas</span>
            </button>

            {collapsedDesktop && (
              <button
                type="button"
                className="icon-btn topbar-expand-btn"
                onClick={() => setCollapsedDesktop(false)}
                aria-label="Mostrar barra lateral"
                title="Mostrar barra lateral"
              >
                <SidebarCollapseIcon />
              </button>
            )}

            {activeView === "workspace" ? (
              <div className="workspace-identity">
                <h1 className="workspace-company-name">
                  {selectedAccount
                    ? selectedAccount.company_alias
                    : accountsLoading
                      ? "Cargando cartera..."
                      : "RetainGuard"}
                </h1>
                {selectedAccount && (
                  <span className="workspace-company-meta tabular-nums">
                    {selectedAccount.plan_tier} · Tope{" "}
                    {selectedAccount.max_discount_policy_pct}%
                  </span>
                )}
              </div>
            ) : (
              <div className="workspace-identity">
                <span className="workspace-company-name">
                  Todas las empresas
                </span>
              </div>
            )}
          </div>

          <div className="workspace-topbar__right">
            {activeView === "workspace" && (
              <div
                className="workspace-tabs"
                role="tablist"
                aria-label="Vistas de la cuenta"
                data-tour="tabs"
              >
                {WORKSPACE_TABS.map((tab, idx) => {
                  const isSelected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabRefs.current[tab.id] = el;
                      }}
                      id={`tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      aria-controls={`panel-${tab.id}`}
                      tabIndex={isSelected ? 0 : -1}
                      className={`workspace-tab ${
                        isSelected ? "workspace-tab--active" : ""
                      }`}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(event) => handleTabKeyDown(event, idx)}
                    >
                      <span>{tab.label}</span>
                      {tab.id === "history" && pendingActionsCount > 0 && (
                        <span
                          className="workspace-tab__badge tabular-nums"
                          aria-label={`${pendingActionsCount} pendientes`}
                        >
                          {pendingActionsCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <span
              className={`service-status service-status--${healthStatus}`}
              title={
                healthStatus === "online"
                  ? "Servicio disponible"
                  : healthStatus === "offline"
                    ? "Sin conexión"
                    : "Verificando estado"
              }
            >
              <span className="service-status__dot" aria-hidden="true" />
              <span className="service-status__label">
                {healthStatus === "online"
                  ? "En línea"
                  : healthStatus === "offline"
                    ? "Sin conexión"
                    : "Conectando"}
              </span>
            </span>
          </div>
        </header>

        <main id="main-workspace" className="workspace-main" tabIndex={-1}>
          {activeView === "directory" ? (
            <PortfolioDirectory
              accounts={accounts}
              loading={accountsLoading}
              error={accountsError}
              onSelectAccount={handleSelectAccount}
              onRetry={() => void loadAccounts()}
            />
          ) : !selectedAccount ? (
            <div className="workspace-empty-outer">
              {accountsLoading ? (
                <div className="state-panel">
                  <p className="state-panel__title">Cargando cuentas...</p>
                  <p className="state-panel__copy">
                    Preparando la cartera comercial de RetainGuard.
                  </p>
                </div>
              ) : accountsError ? (
                <div className="state-panel" role="alert">
                  <p className="state-panel__title">
                    No fue posible cargar las cuentas
                  </p>
                  <p className="state-panel__copy">{accountsError}</p>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => void loadAccounts()}
                  >
                    Intentar nuevamente
                  </button>
                </div>
              ) : (
                <div className="state-panel">
                  <p className="state-panel__title">Sin cuentas disponibles</p>
                  <p className="state-panel__copy">
                    Cuando haya empresas en la cartera, aparecerán aquí.
                  </p>
                </div>
              )}
            </div>
          ) : activeTab === "chat" ? (
            <div
              id="panel-chat"
              role="tabpanel"
              aria-labelledby="tab-chat"
              className="chat-panel"
            >
              <div className="chat-scroll" data-tour="chat">
                <div className="chat-stream">
                  {activeTurns.length === 0 ? (
                    <div className="chat-empty">
                      <h2 className="chat-empty__title">
                        ¿Qué evaluamos para {selectedAccount.company_alias}?
                      </h2>
                      <p className="chat-empty__lead">
                        Solicita un plan de retención dentro de política o fija
                        un tope en USD.
                      </p>

                      <div
                        className="suggestion-pills"
                        role="group"
                        aria-label="Consultas rápidas"
                      >
                        {QUICK_PROMPTS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className="suggestion-pill"
                            disabled={isCopilotBusy}
                            onClick={() => handleQuickPrompt(preset)}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="turns-stack">
                      <div className="turns-stack__utility">
                        <button
                          type="button"
                          className="btn-link"
                          disabled={isCopilotBusy}
                          onClick={() =>
                            setTurnsByAccount((prev) => ({
                              ...prev,
                              [selectedAccount.account_id]: [],
                            }))
                          }
                        >
                          Limpiar chat
                        </button>
                      </div>

                      {activeTurns.map((turn, idx) => (
                        <AssistantTurn
                          key={turn.id}
                          turn={turn}
                          isLatest={idx === activeTurns.length - 1}
                          accountActions={activeActions}
                          onDecisionRecorded={handleDecisionRecorded}
                          onRetryTurn={handleRetryTurn}
                        />
                      ))}

                      <div
                        className="suggestion-pills suggestion-pills--inline"
                        role="group"
                        aria-label="Más consultas sugeridas"
                      >
                        {QUICK_PROMPTS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className="suggestion-pill suggestion-pill--compact"
                            disabled={isCopilotBusy}
                            onClick={() => handleQuickPrompt(preset)}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <div
                        ref={conversationEndRef}
                        className="chat-end-anchor"
                      />
                    </div>
                  )}
                </div>
              </div>

              <ChatComposer
                selectedAccount={selectedAccount}
                question={question}
                budgetInput={budgetInput}
                isBusy={isCopilotBusy}
                focusTrigger={composerFocusTrigger}
                onQuestionChange={setQuestion}
                onBudgetChange={setBudgetInput}
                onSubmit={(q, budget) => {
                  void executeQuery(selectedAccount, q, budget);
                }}
              />
            </div>
          ) : activeTab === "account" ? (
            <div
              id="panel-account"
              role="tabpanel"
              aria-labelledby="tab-account"
              className="tab-scroll-pane"
            >
              <AccountProfileView
                account={selectedAccount}
                onGoToChat={handleGoToChat}
              />
            </div>
          ) : (
            <div
              id="panel-history"
              role="tabpanel"
              aria-labelledby="tab-history"
              className="tab-scroll-pane"
            >
              <ActionHistory
                account={selectedAccount}
                actions={activeActions}
                loading={actionsLoading}
                error={actionsError}
                onRefresh={() => void loadActions(selectedAccount.account_id)}
                onGoToChat={handleGoToChat}
                onActionDecided={handleHistoryActionDecided}
              />
            </div>
          )}
        </main>
      </div>

      <OnboardingTour
        open={tourOpen}
        onDismiss={() => {
          saveTourState("dismissed");
          setTourOpen(false);
        }}
        onComplete={() => {
          saveTourState("completed");
          setTourOpen(false);
        }}
      />
    </div>
  );
}

export default App;
