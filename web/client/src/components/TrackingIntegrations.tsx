import { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Link2, RefreshCw, Unplug } from 'lucide-react';
import { updateTrackingConnection, importTrackingData } from '../lib/account';
import type { ProviderCredentialRow } from '../lib/providerCredentials';
import { TRACKERS, connectionFor, fetchTrackingSnapshot, integrationRequest, verifyTracking,
  type TrackingConnection, type TrackingImport } from '../lib/trackingServices';

export function TrackingIntegrations({ profileIndex, credentials, onCredentials, onImported }: {
  profileIndex: number; credentials: ProviderCredentialRow[]; onCredentials(rows: ProviderCredentialRow[]): void;
  onImported(data: TrackingImport): Promise<void>;
}) {
  return <section className="tracking-integrations" aria-label="Tracking accounts">
    <h2>Watch history &amp; lists</h2>
    <p>Connect your accounts to bring in your watchlist, watched history and saved playback progress.</p>
    <div className="tracking-grid">{TRACKERS.map(service => <TrackingCard key={service.id + ':' + profileIndex}
      service={service} profileIndex={profileIndex} connection={connectionFor(credentials, service.id)}
      savedApiKey={service.id === 'mdblist' ? String(credentials.find(row => row.provider === 'mdblist')?.credentialJson.api_key || '') : ''}
      onCredentials={onCredentials} onImported={onImported} />)}</div>
  </section>;
}
function TrackingCard({ service, profileIndex, connection, savedApiKey, onCredentials, onImported }: {
  service: typeof TRACKERS[number]; profileIndex: number; connection: TrackingConnection; savedApiKey: string;
  onCredentials(rows: ProviderCredentialRow[]): void; onImported(data: TrackingImport): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [clientId, setClientId] = useState(connection.client_id || '');
  const [token, setToken] = useState(savedApiKey);
  const apiKeyMode = service.auth === 'key' || service.id === 'mdblist';
  const [pairing, setPairing] = useState<{ user_code: string; verification_uri: string; expires: number } | null>(null);
  const generation = useRef(0);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const authChannel = useRef<BroadcastChannel | null>(null);
  const connected = !!(connection.access_token || connection.api_key);
  useEffect(() => () => { generation.current++; clearTimeout(pollTimer.current); authChannel.current?.close(); }, []);
  async function save(value: TrackingConnection, current: number) {
    const rows = await updateTrackingConnection(profileIndex, service.id, value);
    if (generation.current === current) onCredentials(rows);
  }
  async function verify(value: TrackingConnection, current: number) {
    const username = await verifyTracking(service.id, value);
    if (generation.current !== current) return;
    await save({ ...value, username, enabled: value.enabled !== false }, current);
    setPairing(null);setMessage('Connected as ' + username + '. Import your lists and progress below.');
  }
  async function useToken() {
    const current = ++generation.current;clearTimeout(pollTimer.current);setBusy(true);setMessage('Checking account…');
    try {
      const value = { client_id: clientId, ...(apiKeyMode ? { api_key: token.trim() } : { access_token: token.trim() }) };
      await verify(value, current);setToken('');
    } catch (error) { if (current === generation.current) setMessage(error instanceof Error ? error.message : 'Could not connect.'); }
    finally { if (current === generation.current) setBusy(false); }
  }
  async function connect() {
    const current = ++generation.current;clearTimeout(pollTimer.current);setBusy(true);setMessage('Opening sign-in…');
    try {
      const state = crypto.randomUUID();
      const result = await integrationRequest({ action: 'begin', provider: service.id, state, connection: { client_id: clientId } });
      if (generation.current !== current) return;
      if (result.manual) {
        authChannel.current?.close();
        if (typeof BroadcastChannel !== 'undefined') {
          const channel = new BroadcastChannel('tiktaktv-anilist-' + state);
          authChannel.current = channel;
          channel.onmessage = async event => {
            if (generation.current !== current || typeof event.data?.access_token !== 'string') return;
            setBusy(true);
            try { await verify({ access_token: event.data.access_token, client_id: result.client_id }, current); }
            catch (error) { if (generation.current === current) setMessage(error instanceof Error ? error.message : 'Could not verify AniList.'); }
            finally { if (generation.current === current) setBusy(false);channel.close(); }
          };
        }
        setPairing({ user_code: '', verification_uri: result.verification_uri, expires: Date.now() + 3600000 });
        setMessage('Approve TikTakTV on AniList, then return here. You can also paste an access token below.');setBusy(false);return;
      }
      const expires = Date.now() + Math.max(60, Number(result.expires_in || 600)) * 1000;
      setPairing({ user_code: result.user_code, verification_uri: result.verification_uri, expires });
      setMessage('Approve this code on ' + service.name + '.');
      let interval = Math.max(5, Number(result.interval || 5));
      const poll = async () => {
        if (generation.current !== current) return;
        if (Date.now() >= expires) { setBusy(false);setPairing(null);setMessage('Code expired. Connect again for a new code.');return; }
        try {
          const reply = await integrationRequest({ action: 'poll', provider: service.id,
            connection: { client_id: result.client_id, auth_version: result.auth_version }, code: result.device_code || result.user_code });
          if (generation.current !== current) return;
          if (reply.connection) { await verify(reply.connection, current);setBusy(false);return; }
          if (reply.slow) interval = Math.min(60, interval + 5);
          pollTimer.current = setTimeout(poll, interval * 1000);
        } catch (error) { if (generation.current === current) { setBusy(false);setPairing(null);setMessage(error instanceof Error ? error.message : 'Sign-in failed.'); } }
      };
      pollTimer.current = setTimeout(poll, interval * 1000);
    } catch (error) { if (generation.current === current) { setBusy(false);setMessage(error instanceof Error ? error.message : 'Could not start sign-in.'); } }
  }
  async function sync() {
    const current = ++generation.current;setBusy(true);setMessage('Reading your lists and history…');
    try {
      let active = connection;
      if (active.expires_at && active.expires_at < Date.now() + 60000) {
        active = (await integrationRequest({ action: 'refresh', provider: service.id, connection: active })).connection;
        await save(active, current);
      }
      const data = await fetchTrackingSnapshot(service.id, active);
      if (generation.current !== current) return;
      await importTrackingData(profileIndex, data);
      if (generation.current !== current) return;
      await onImported(data);
      await save({ ...active, last_sync: Date.now() }, current);
      setMessage(`Imported ${data.library.length} titles, ${data.watched.length} watched entries and ${data.progress.length} resume points.`);
    } catch (error) { if (generation.current === current) setMessage(error instanceof Error ? error.message : 'Could not import this account.'); }
    finally { if (generation.current === current) setBusy(false); }
  }
  return <article className="tracking-card" aria-label={service.name + ' account'}>
    <header><span className={'tracking-mark tracking-mark-' + service.id} aria-hidden="true">{service.name.slice(0, 1)}</span>
      <div><h3>{service.name}</h3><small>{connected ? connection.username || 'Connected' : 'Not connected'}</small></div>
      {connected && <Check size={18} aria-label="Connected" />}</header>
    {connected ? <>
      <label className="tracking-switch"><input type="checkbox" checked={connection.enabled !== false} disabled={busy}
        onChange={async event => { const current = ++generation.current;setBusy(true);try { await save({ ...connection, enabled: event.target.checked }, current); }
          catch { setMessage('Could not save tracking preference.'); } finally { setBusy(false); } }} /> Save playback progress to {service.name}</label>
      <div className="tracking-card-actions"><button className="secondary" disabled={busy} onClick={() => void sync()}><RefreshCw size={16} />Import lists &amp; progress</button>
        <button className="secondary" disabled={busy} onClick={async () => { const current = ++generation.current;setBusy(true);
          try { await save({}, current);setMessage('Disconnected from this profile.'); } catch { setMessage('Could not disconnect.'); } finally { setBusy(false); } }}><Unplug size={16} />Disconnect</button></div>
    </> : <>
      {service.auth !== 'key' && <button className="secondary" disabled={busy} onClick={() => void connect()}><Link2 size={16} />Connect {service.name}</button>}
      {pairing && <div className="tracking-pairing">{pairing.user_code && <strong>{pairing.user_code}</strong>}
        <a href={pairing.verification_uri} target="_blank" rel="noreferrer">Approve on {service.name}<ExternalLink size={14} /></a>
        <button className="secondary" onClick={() => { generation.current++;clearTimeout(pollTimer.current);authChannel.current?.close();setPairing(null);setBusy(false);setMessage('Sign-in cancelled.'); }}>Cancel sign-in</button></div>}
      <details open={apiKeyMode || service.auth === 'pin' && !!pairing}>
        <summary>{apiKeyMode ? 'Connect with your API key' : service.auth === 'pin' ? 'Paste AniList access token' : 'Use your own app or access token'}</summary>
        {service.auth !== 'key' && <label>App client ID<input value={clientId} onChange={event => setClientId(event.target.value)} autoComplete="off" /></label>}
        <label>{apiKeyMode ? 'API key' : 'Access token'}<input type="password" value={token} onChange={event => setToken(event.target.value)} autoComplete="off" /></label>
        <button className="secondary" disabled={busy && !pairing || !token.trim()} onClick={() => void useToken()}>Verify &amp; connect</button>
        <a className="tracking-service-link" href={service.website} target="_blank" rel="noreferrer">{service.name} account settings<ExternalLink size={14} /></a>
      </details>
    </>}
    {message && <p role="status">{message}</p>}
  </article>;
}
