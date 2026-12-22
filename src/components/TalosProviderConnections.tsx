import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';

/**
 * Provider connections for the integrations advertised on the landing page.
 *
 * This surface only reflects what the backend actually reports. A provider is
 * never shown as connected because a card exists: `health` comes from a
 * verified credential probe, and an unconfigured operator integration explains
 * the exact missing requirement instead of offering a button that cannot work.
 *
 * The two OAuth providers (Meta Ads, Google Ads) use a popup. The callback page
 * is served by Brandzy itself and hands back only a single-use ticket; the
 * provider token is redeemed server-side and never reaches this component.
 */

export interface ProviderAccount {
  id: string;
  displayName: string;
  lastSyncAt?: string;
  lastSyncStatus?: string;
}

export interface ProviderConnector {
  connectorId: string;
  name: string;
  category: string;
  readiness: string;
  health: string;
  detail: string;
  accounts: ProviderAccount[];
  operatorRequirements: string[];
  limitations: string[];
}

interface OAuthAccountChoice {
  id: string;
  name: string;
  currency?: string;
  status?: string;
  timezone?: string;
  detail?: string;
}

interface OAuthPending {
  provider: 'meta_ads' | 'google_ads';
  ticket: string;
  accounts: OAuthAccountChoice[];
  selected: string;
}

interface OAuthMessage {
  type: string;
  ok: boolean;
  provider: string;
  ticket?: string;
  accounts?: OAuthAccountChoice[];
  message?: string;
}

/** Providers advertised in the landing page "Channels & Ecosystem" grid. */
const ADVERTISED = [
  'shopify',
  'instagram',
  'meta_ads',
  'klaviyo',
  'google_ads',
  'tiktok',
  'woocommerce',
] as const;

type AdvertisedId = (typeof ADVERTISED)[number];

const ACCOUNT_EXTRA_KEY: Record<string, string> = {
  meta_ads: 'adAccountId',
  google_ads: 'customerId',
};

const CONNECT_KIND: Record<AdvertisedId, 'oauth' | 'woocommerce' | 'klaviyo' | 'instagram' | 'shopify' | 'unavailable'> = {
  shopify: 'shopify',
  instagram: 'instagram',
  meta_ads: 'oauth',
  klaviyo: 'klaviyo',
  google_ads: 'oauth',
  tiktok: 'unavailable',
  woocommerce: 'woocommerce',
};

const STATUS_LABEL: Record<string, string> = {
  connected: 'Connected',
  degraded: 'Needs attention',
  error: 'Sync failed',
  not_connected: 'Not connected',
  requires_credentials: 'Needs setup',
  unavailable: 'Unavailable',
  disconnected: 'Disconnected',
};

function messageFor(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Something went wrong.';
}

function isConnected(connector: ProviderConnector): boolean {
  return ['connected', 'degraded', 'error'].includes(connector.health) || connector.accounts.length > 0;
}

export interface TalosProviderConnectionsProps {
  connectors: ProviderConnector[];
  onChanged: () => void | Promise<void>;
}

export const TalosProviderConnections: React.FC<TalosProviderConnectionsProps> = ({ connectors, onChanged }) => {
  const [openProvider, setOpenProvider] = useState<AdvertisedId | null>(null);
  const [oauth, setOauth] = useState<OAuthPending | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'ok' | 'warn' | 'error' } | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState<string | null>(null);

  // Credential forms. Values live only in this component and are cleared as
  // soon as the connection attempt finishes.
  const [wooStoreUrl, setWooStoreUrl] = useState('');
  const [wooKey, setWooKey] = useState('');
  const [wooSecret, setWooSecret] = useState('');
  const [klaviyoKey, setKlaviyoKey] = useState('');
  const [instagramToken, setInstagramToken] = useState('');

  const popupRef = useRef<Window | null>(null);
  const listenerRef = useRef<((event: MessageEvent) => void) | null>(null);

  const cleanupListener = useCallback(() => {
    if (listenerRef.current) {
      window.removeEventListener('message', listenerRef.current);
      listenerRef.current = null;
    }
  }, []);

  useEffect(() => cleanupListener, [cleanupListener]);

  const closePopup = useCallback(() => {
    cleanupListener();
    try {
      popupRef.current?.close();
    } catch {
      /* the popup may already be closed */
    }
    popupRef.current = null;
  }, [cleanupListener]);

  const byId = new Map(connectors.map((c) => [c.connectorId, c]));

  // The Business Brain can deep-link here (event detail: { connectorId }). The
  // provider's own connect form opens; nothing connects without the merchant.
  useEffect(() => {
    const openProvider = (event: Event) => {
      const id = (event as CustomEvent<{ connectorId?: string }>).detail?.connectorId as AdvertisedId | undefined;
      if (!id || !(ADVERTISED as readonly string[]).includes(id)) return;
      if (CONNECT_KIND[id] === 'unavailable' || CONNECT_KIND[id] === 'shopify') return;
      setNotice(null);
      setOauth(null);
      setOpenProvider(id);
    };
    window.addEventListener('brandzy:open-sources', openProvider);
    return () => window.removeEventListener('brandzy:open-sources', openProvider);
  }, []);

  /**
   * Opens the provider consent screen and resolves with the single-use ticket
   * the callback posts back. The message is accepted only from the popup this
   * component opened; the ticket itself is tenant-bound and single-use
   * server-side.
   */
  const waitForOAuth = (provider: AdvertisedId, popup: Window): Promise<OAuthMessage> =>
    new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanupListener();
        reject(new Error('The authorization window timed out. Start the connection again.'));
      }, 5 * 60 * 1000);

      const poll = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(poll);
          window.clearTimeout(timeout);
          cleanupListener();
          reject(new Error('The authorization window was closed before it completed.'));
        }
      }, 700);

      const listener = (event: MessageEvent) => {
        if (event.source !== popup) return;
        const data = event.data as OAuthMessage | null;
        if (!data || data.type !== 'brandzy-oauth-complete' || data.provider !== provider) return;
        window.clearInterval(poll);
        window.clearTimeout(timeout);
        cleanupListener();
        if (!data.ok || !data.ticket) {
          reject(new Error(data.message || 'The provider did not complete the authorization.'));
          return;
        }
        resolve(data);
      };
      listenerRef.current = listener;
      window.addEventListener('message', listener);
    });

  const startOAuth = async (provider: 'meta_ads' | 'google_ads') => {
    setBusy(`oauth:${provider}`);
    setNotice(null);
    setOauth(null);
    const popup = window.open('about:blank', `brandzy_${provider}_oauth`, 'width=560,height=720');
    if (!popup) {
      setBusy(null);
      setNotice({ text: 'The authorization window was blocked. Allow popups for Brandzy and try again.', kind: 'warn' });
      return;
    }
    popupRef.current = popup;
    popup.document.body.innerHTML = '<p style="font-family:system-ui;padding:2rem;color:#f5f1e8;background:#060606">Connecting to the provider…</p>';
    try {
      const started = await apiClient<{ authorizeUrl?: string; error?: string; requirements?: string[] }>(
        `/api/sources/${provider}/oauth/start`
      );
      if (!started.authorizeUrl) {
        throw new Error(started.error || 'The server did not return an authorization URL.');
      }
      popup.location.href = started.authorizeUrl;
      const result = await waitForOAuth(provider, popup);
      closePopup();
      const accounts = result.accounts || [];
      if (accounts.length === 0) {
        throw new Error('The provider authorized the app but returned no selectable account.');
      }
      setOauth({ provider, ticket: result.ticket!, accounts, selected: accounts[0].id });
      setOpenProvider(provider);
    } catch (err) {
      closePopup();
      setNotice({ text: messageFor(err), kind: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const redeemOAuth = async () => {
    if (!oauth) return;
    const extraKey = ACCOUNT_EXTRA_KEY[oauth.provider];
    setBusy(`redeem:${oauth.provider}`);
    setNotice(null);
    try {
      await apiClient(`/api/sources/${oauth.provider}/connect`, {
        method: 'POST',
        body: JSON.stringify({
          connectionTicket: oauth.ticket,
          extras: { [extraKey]: oauth.selected },
        }),
      });
      setNotice({ text: `${byId.get(oauth.provider)?.name || 'Provider'} connected.`, kind: 'ok' });
      setOauth(null);
      setOpenProvider(null);
      await onChanged();
    } catch (err) {
      setNotice({ text: messageFor(err), kind: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const connectWithCredential = async (
    provider: AdvertisedId,
    body: Record<string, unknown>,
    clear: () => void
  ) => {
    setBusy(`connect:${provider}`);
    setNotice(null);
    try {
      await apiClient(`/api/sources/${provider}/connect`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setNotice({ text: `${byId.get(provider)?.name || 'Source'} connected.`, kind: 'ok' });
      clear();
      setOpenProvider(null);
      await onChanged();
    } catch (err) {
      setNotice({ text: messageFor(err), kind: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async (provider: string, accountId: string) => {
    setBusy(`disconnect:${accountId}`);
    setNotice(null);
    try {
      const result = await apiClient<{ revoked?: boolean; revocation?: string }>(
        `/api/sources/${provider}/disconnect`,
        { method: 'POST', body: JSON.stringify({ accountId }) }
      );
      const revocation = result?.revocation;
      setNotice({
        text:
          revocation === 'revoked'
            ? 'Disconnected. The provider was told to revoke the credential.'
            : revocation === 'failed'
              ? 'Disconnected locally, but the provider did not confirm revocation. Revoke it in the provider console as well.'
              : 'Disconnected. The stored credential was removed.',
        kind: revocation === 'failed' ? 'warn' : 'ok',
      });
      setConfirmDisconnect(null);
      await onChanged();
    } catch (err) {
      setNotice({ text: messageFor(err), kind: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const renderForm = (provider: AdvertisedId) => {
    if (openProvider !== provider) return null;

    if (provider === 'meta_ads' || provider === 'google_ads') {
      if (!oauth || oauth.provider !== provider) {
        return (
          <div className="talos-connection-form">
            <p className="talos-sources-muted">
              {provider === 'meta_ads'
                ? 'Authorize read-only access to the ad account you choose. Brandzy requests ads_read only; it cannot change campaigns.'
                : 'Authorize read-only access after selecting an accessible Google Ads customer account. Campaign edits are never performed.'}
            </p>
            <button
              type="button"
              className="talos-sources-action talos-sources-action--small"
              onClick={() => void startOAuth(provider)}
              disabled={busy === `oauth:${provider}`}
            >
              {busy === `oauth:${provider}` ? 'Opening…' : 'Authorize with provider'}
            </button>
          </div>
        );
      }
      return (
        <div className="talos-connection-form">
          <label className="talos-connection-label">Choose the account Brandzy may read</label>
          <div className="talos-connection-accounts">
            {oauth.accounts.map((account) => (
              <label key={account.id} className="talos-connection-account">
                <input
                  type="radio"
                  name={`talos-account-${provider}`}
                  value={account.id}
                  checked={oauth.selected === account.id}
                  onChange={() => setOauth({ ...oauth, selected: account.id })}
                />
                <span>
                  {account.name}
                  <span className="talos-sources-muted">
                    {' '}
                    · {account.id}
                    {account.currency ? ` · ${account.currency}` : ''}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <button
            type="button"
            className="talos-sources-action talos-sources-action--small"
            onClick={() => void redeemOAuth()}
            disabled={busy === `redeem:${provider}`}
          >
            {busy === `redeem:${provider}` ? 'Connecting…' : 'Connect selected account'}
          </button>
        </div>
      );
    }

    if (provider === 'woocommerce') {
      return (
        <form
          className="talos-connection-form"
          onSubmit={(e) => {
            e.preventDefault();
            void connectWithCredential(
              'woocommerce',
              { apiKey: wooKey, extras: { storeUrl: wooStoreUrl, consumerSecret: wooSecret } },
              () => {
                setWooKey('');
                setWooSecret('');
              }
            );
          }}
        >
          <p className="talos-sources-muted">
            Create a read-only REST API key in WooCommerce → Settings → Advanced → REST API. The
            secret is sealed server-side and never returned to this page.
          </p>
          <label className="talos-connection-label">Store URL</label>
          <input
            className="talos-connection-input"
            type="url"
            required
            placeholder="https://store.example.com"
            value={wooStoreUrl}
            onChange={(e) => setWooStoreUrl(e.target.value)}
          />
          <label className="talos-connection-label">Consumer key</label>
          <input
            className="talos-connection-input"
            required
            autoComplete="off"
            placeholder="ck_..."
            value={wooKey}
            onChange={(e) => setWooKey(e.target.value)}
          />
          <label className="talos-connection-label">Consumer secret</label>
          <input
            className="talos-connection-input"
            type="password"
            required
            autoComplete="new-password"
            placeholder="cs_..."
            value={wooSecret}
            onChange={(e) => setWooSecret(e.target.value)}
          />
          <button type="submit" className="talos-sources-action talos-sources-action--small" disabled={busy === 'connect:woocommerce'}>
            {busy === 'connect:woocommerce' ? 'Verifying…' : 'Verify and connect'}
          </button>
        </form>
      );
    }

    if (provider === 'klaviyo') {
      return (
        <form
          className="talos-connection-form"
          onSubmit={(e) => {
            e.preventDefault();
            void connectWithCredential('klaviyo', { apiKey: klaviyoKey }, () => setKlaviyoKey(''));
          }}
        >
          <p className="talos-sources-muted">
            Use a Klaviyo private API key with read access to Campaigns and Lists. Only aggregate
            campaign and audience numbers are read; profiles are never requested.
          </p>
          <label className="talos-connection-label">Private API key</label>
          <input
            className="talos-connection-input"
            type="password"
            required
            autoComplete="new-password"
            placeholder="pk_..."
            value={klaviyoKey}
            onChange={(e) => setKlaviyoKey(e.target.value)}
          />
          <button type="submit" className="talos-sources-action talos-sources-action--small" disabled={busy === 'connect:klaviyo'}>
            {busy === 'connect:klaviyo' ? 'Verifying…' : 'Verify and connect'}
          </button>
        </form>
      );
    }

    if (provider === 'instagram') {
      return (
        <form
          className="talos-connection-form"
          onSubmit={(e) => {
            e.preventDefault();
            void connectWithCredential('instagram', { accessToken: instagramToken }, () => setInstagramToken(''));
          }}
        >
          <p className="talos-sources-muted">
            Paste a long-lived Meta Page access token for a Page with a linked Instagram Business
            account. Brandzy reads public post counts and permitted insights only.
          </p>
          <label className="talos-connection-label">Page access token</label>
          <input
            className="talos-connection-input"
            type="password"
            required
            autoComplete="new-password"
            value={instagramToken}
            onChange={(e) => setInstagramToken(e.target.value)}
          />
          <button type="submit" className="talos-sources-action talos-sources-action--small" disabled={busy === 'connect:instagram'}>
            {busy === 'connect:instagram' ? 'Verifying…' : 'Verify and connect'}
          </button>
        </form>
      );
    }

    return null;
  };

  const visible = ADVERTISED.map((id) => ({ id, connector: byId.get(id) })).filter(
    (entry): entry is { id: AdvertisedId; connector: ProviderConnector } => Boolean(entry.connector)
  );

  return (
    <section className="talos-sources-card" aria-label="Connected platforms">
      <div className="talos-sources-card-head">
        <h3>Connected platforms</h3>
        <span className="talos-sources-muted">Advertising, commerce and retention</span>
      </div>

      {notice && <div className={`talos-sources-notice talos-sources-notice--${notice.kind}`}>{notice.text}</div>}

      <ul className="talos-sources-list">
        {visible.map(({ id, connector }) => {
          const connected = isConnected(connector);
          const kind = CONNECT_KIND[id];
          const unavailable = kind === 'unavailable' || connector.readiness === 'requires_app_review';
          const canConnect = !connected && !unavailable && kind !== 'shopify';
          return (
            <li key={id} className="talos-sources-row">
              <div className="talos-sources-row-main">
                <span className="talos-sources-name">{connector.name}</span>
                <span className={`talos-sources-badge talos-sources-badge--${connected ? 'connected' : connector.health}`}>
                  {connected ? 'Connected' : STATUS_LABEL[connector.health] || connector.health}
                </span>
              </div>
              <p className="talos-sources-detail">{connector.detail}</p>

              {connector.accounts.length > 0 && (
                <ul className="talos-connection-list">
                  {connector.accounts.map((account) => (
                    <li key={account.id} className="talos-connection-account-row">
                      <span>
                        {account.displayName}
                        <span className="talos-sources-muted">
                          {' '}
                          ·{' '}
                          {account.lastSyncAt
                            ? `last sync ${new Date(account.lastSyncAt.replace(' ', 'T')).toLocaleString()}`
                            : 'never synced'}
                        </span>
                      </span>
                      {confirmDisconnect === account.id ? (
                        <span className="talos-connection-confirm">
                          <button
                            type="button"
                            className="talos-sources-link"
                            onClick={() => void disconnect(id, account.id)}
                            disabled={busy === `disconnect:${account.id}`}
                          >
                            {busy === `disconnect:${account.id}` ? 'Disconnecting…' : 'Confirm disconnect'}
                          </button>
                          <button
                            type="button"
                            className="talos-sources-link"
                            onClick={() => setConfirmDisconnect(null)}
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="talos-sources-link"
                          onClick={() => setConfirmDisconnect(account.id)}
                        >
                          Disconnect
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {canConnect && (
                <div className="talos-sources-row-foot">
                  <button
                    type="button"
                    className="talos-sources-link"
                    onClick={() => {
                      setNotice(null);
                      setOauth(null);
                      setOpenProvider((prev) => (prev === id ? null : id));
                    }}
                  >
                    {openProvider === id ? 'Cancel' : 'Connect'}
                  </button>
                </div>
              )}

              {kind === 'shopify' && !connected && (
                <p className="talos-sources-muted">
                  Connect Shopify from the setup step with OAuth, or from store settings. Brandzy never
                  accepts a Shopify password.
                </p>
              )}

              {unavailable && (
                <details className="talos-sources-requirements">
                  <summary>What this source needs</summary>
                  <ul>
                    {connector.operatorRequirements.map((requirement) => (
                      <li key={requirement}>{requirement}</li>
                    ))}
                  </ul>
                </details>
              )}

              {renderForm(id)}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
