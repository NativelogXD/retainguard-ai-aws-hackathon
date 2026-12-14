import type { B2BAccount } from "../types/api";
import {
  formatTenure,
  formatUsd,
  getAttentionLabel,
  isPriorityAttention,
} from "../utils/format";
import { ChatBubbleIcon } from "./Icons";

interface AccountProfileViewProps {
  account: B2BAccount;
  onGoToChat: () => void;
}

export function AccountProfileView({
  account,
  onGoToChat,
}: AccountProfileViewProps) {
  const priority = isPriorityAttention(account);

  return (
    <section
      className="profile-view"
      aria-labelledby="account-profile-heading"
    >
      <div className="profile-view__inner">
        <div className="profile-header">
          <div>
            <h2 id="account-profile-heading" className="profile-title">
              Perfil de {account.company_alias}
            </h2>
            <p className="profile-meta">
              Plan {account.plan_tier} · {getAttentionLabel(account)}
            </p>
          </div>

          <button
            type="button"
            className="btn btn--primary"
            onClick={onGoToChat}
          >
            <ChatBubbleIcon />
            Ir al chat
          </button>
        </div>

        <dl className="profile-ledger">
          <div className="profile-fact">
            <dt className="profile-fact__label">Ingreso anual (ARR)</dt>
            <dd className="profile-fact__value tabular-nums">
              {formatUsd(account.arr_usd)}
            </dd>
          </div>

          <div className="profile-fact">
            <dt className="profile-fact__label">Antigüedad</dt>
            <dd className="profile-fact__value tabular-nums">
              {formatTenure(account.tenure_months)}
            </dd>
          </div>

          <div className="profile-fact">
            <dt className="profile-fact__label">Caída de uso</dt>
            <dd
              className={`profile-fact__value tabular-nums ${
                account.usage_drop_pct >= 40
                  ? "text-danger"
                  : account.usage_drop_pct >= 20
                    ? "text-warn"
                    : ""
              }`}
            >
              -{account.usage_drop_pct}%
            </dd>
          </div>

          <div className="profile-fact">
            <dt className="profile-fact__label">Tickets abiertos</dt>
            <dd className="profile-fact__value tabular-nums">
              {account.open_tickets}
            </dd>
          </div>

          <div className="profile-fact">
            <dt className="profile-fact__label">Alertas de SLA</dt>
            <dd
              className={`profile-fact__value tabular-nums ${
                account.sla_breaches >= 2 ? "text-danger" : ""
              }`}
            >
              {account.sla_breaches}
            </dd>
          </div>

          <div className="profile-fact">
            <dt className="profile-fact__label">Retraso de pago</dt>
            <dd
              className={`profile-fact__value tabular-nums ${
                account.payment_delay_days >= 15 ? "text-warn" : ""
              }`}
            >
              {account.payment_delay_days === 0
                ? "Al día"
                : `${account.payment_delay_days} días`}
            </dd>
          </div>

          <div className="profile-fact profile-fact--policy">
            <dt className="profile-fact__label">
              Política de descuento máximo
            </dt>
            <dd className="profile-fact__value tabular-nums">
              Hasta {account.max_discount_policy_pct}%
            </dd>
          </div>

          <div className="profile-fact">
            <dt className="profile-fact__label">Estado operativo</dt>
            <dd className="profile-fact__value">
              <span
                className={`status-tag ${
                  priority ? "status-tag--danger" : "status-tag--ok"
                }`}
              >
                {getAttentionLabel(account)}
              </span>
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
