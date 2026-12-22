import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiClient } from './api';
import { useAuth } from './auth-context';
import { isSupportedCurrency, type SupportedCurrency } from './money';

export interface FxRateView {
  base: string;
  quote: string;
  rate: number;
  asOf: string;
  provider: string;
  stale: boolean;
}

interface CurrencyContextType {
  displayCurrency: SupportedCurrency;
  /** Persist the org-wide preference (owner/admin) + local copy. */
  setDisplayCurrency: (currency: SupportedCurrency) => Promise<void>;
  fxRates: FxRateView[];
  fxReady: boolean;
  /** True while the org preference is being loaded for a signed-in user. */
  loading: boolean;
}

const LOCAL_KEY = 'brandzy-display-currency';

const CurrencyContext = createContext<CurrencyContextType>({
  displayCurrency: 'INR',
  setDisplayCurrency: async () => {},
  fxRates: [],
  fxReady: false,
  loading: false,
});

export const useCurrency = () => useContext(CurrencyContext);

function readLocal(): SupportedCurrency {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (isSupportedCurrency(raw)) return raw;
  } catch {
    /* ignore */
  }
  return 'INR';
}

export const CurrencyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, activeOrganization } = useAuth();
  const [displayCurrency, setDisplayCurrencyState] = useState<SupportedCurrency>(() =>
    typeof window === 'undefined' ? 'INR' : readLocal()
  );
  const [fxRates, setFxRates] = useState<FxRateView[]>([]);
  const [loading, setLoading] = useState(false);

  // Public rate table (also serves the logged-out demo honestly).
  useEffect(() => {
    let cancelled = false;
    apiClient<{ rates: FxRateView[] }>('/api/fx/rates')
      .then((data) => {
        if (!cancelled) setFxRates(data.rates || []);
      })
      .catch(() => {
        /* offline-safe: callers fall back to unconverted originals */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Signed-in: the organization preference is the source of truth.
  useEffect(() => {
    if (!currentUser || !activeOrganization) return;
    let cancelled = false;
    setLoading(true);
    apiClient<{ currency: SupportedCurrency }>('/api/settings/display-currency')
      .then((data) => {
        if (cancelled) return;
        if (isSupportedCurrency(data.currency)) {
          setDisplayCurrencyState(data.currency);
          try {
            window.localStorage.setItem(LOCAL_KEY, data.currency);
          } catch {
            /* ignore */
          }
        }
      })
      .catch(() => {
        /* keep local value; views still render with explicit currencies */
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser, activeOrganization]);

  const setDisplayCurrency = useCallback(
    async (currency: SupportedCurrency) => {
      if (!isSupportedCurrency(currency)) throw new Error(`Unsupported currency '${currency}'.`);
      setDisplayCurrencyState(currency);
      try {
        window.localStorage.setItem(LOCAL_KEY, currency);
      } catch {
        /* ignore */
      }
      if (currentUser && activeOrganization) {
        // Server is authoritative for the org; revert locally on failure.
        const previous = displayCurrency;
        try {
          const saved = await apiClient<{ currency: SupportedCurrency }>('/api/settings/display-currency', {
            method: 'PUT',
            body: JSON.stringify({ currency }),
          });
          if (isSupportedCurrency(saved.currency)) setDisplayCurrencyState(saved.currency);
        } catch (err) {
          setDisplayCurrencyState(previous);
          throw err;
        }
      }
    },
    [currentUser, activeOrganization, displayCurrency]
  );

  const value = useMemo(
    () => ({ displayCurrency, setDisplayCurrency, fxRates, fxReady: fxRates.length > 0, loading }),
    [displayCurrency, setDisplayCurrency, fxRates, loading]
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
};
