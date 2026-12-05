import { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Link2, RefreshCw, Unplug } from 'lucide-react';
import { updateTrackingConnection, importTrackingData } from '../lib/account';
import type { ProviderCredentialRow } from '../lib/providerCredentials';
import { ANILIST_AUTH_CHANNEL, ANILIST_AUTH_PREFIX, beginAniListAuth, pendingAniListAuth,
  takeAniListResult, cancelAniListAuth } from '../../../shared/anilist-auth.mjs';
import { TRACKERS, connectionFor, fetchTrackingSnapshot, integrationRequest, verifyTracking, trackingTokenExpiry,
  type TrackingConnection, type TrackingImport } from '../lib/trackingServices';

export function TrackingIntegrations({ profileIndex, accountId, credentials, ready, onCredentials, onImported }: {
  profileIndex: number; accountId: string; credentials: ProviderCredentialRow[]; ready: boolean; onCredentials(rows: ProviderCredentialRow[]): void;
  onImported(data: TrackingImport): Promise<void>;
}) {
  const [available, setAvailable] = useState<Record<string, boolean> | null>(null);
  useEffect(() => {
    let current = true;
    integrationRequest({action:'config'}).then(config => {
      if (current) setAvailable(Object.fromEntries(TRACKERS.map(service => [service.id, config[service.id]?.ready === true])));
    }).catch(() => { if (current) setAvailable({}); });
    return () => { current = false; };
  }, []);
  return <section className="tracking-integrations" aria-label="Tracking accounts">
    <h2>Watch history &amp; lists</h2>
    <p>Connect your accounts to bring in your watchlist, watched history and saved playback progress.</p>
    <div className="tracking-grid">{TRACKERS.map(service => <TrackingCard key={service.id + ':' + accountId + ':' + profileIndex}
      service={service} profileIndex={profileIndex} accountId={accountId} ready={ready} signInAvailable={available === null ? undefined : available[service.id] === true} connection={connectionFor(credentials, service.id)}
      savedApiKey={service.id === 'mdblist' ? String(credentials.find(row => row.provider === 'mdblist')?.credentialJson.api_key || '') : ''}
      onCredentials={onCredentials} onImported={onImported} />)}</div>
  </section>;
}
function TrackingCard({ service, profileIndex, accountId, connection, ready, signInAvailable, savedApiKey, onCredentials, onImported }: {
  service: typeof TRACKERS[number]; profileIndex: number; accountId: string; connection: TrackingConnection; savedApiKey: string; ready: boolean; signInAvailable: boolean | undefined;
  onCredentials(rows: ProviderCredentialRow[]): void; onImported(data: TrackingImport): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [clientId, setClientId] = useState(service.id === 'anilist' ? '' : connection.client_id || '');
  const [tokenClientId, setTokenClientId] = useState('');
  const [token, setToken] = useState(savedApiKey);
  const [tokenLink, setTokenLink] = useState<{ uri: string; clientId: string } | null>(null);
  const [unsavedConnection, setUnsavedConnection] = useState<TrackingConnection | null>(null);
  const apiKeyMode = service.auth === 'key' || service.id === 'mdblist';
  const [pairing, setPairing] = useState<{ user_code: string; verification_uri: string; expires: number } | null>(null);
  const generation = useRef(0);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const receiveAuth = useRef<() => Promise<void>>(async () => {});
  const claimingAuth = useRef(false);
  const connected = !!(connection.access_token || connection.api_key);
  useEffect(() => () => { generation.current++; clearTimeout(pollTimer.current); }, []);
  receiveAuth.current = async () => {
    if (claimingAuth.current || service.id !== 'anilist' || !ready) return;
    claimingAuth.current = true;
    let current = generation.current;
    let claimed = false;
    try {
      const result = takeAniListResult(profileIndex, accountId);
      if (!result) return;
      claimed = true;
      current = ++generation.current;setBusy(true);setPairing(null);
      if (result.error) { setMessage(result.error);return; }
      await verify({ access_token: result.access_token, client_id: result.client_id, expires_at: result.expires_at }, current);
    } catch (error) {
      if (generation.current === current) setMessage(error instanceof Error ? error.message : 'Could not verify AniList.');
    } finally {
      claimingAuth.current = false;
      if (claimed && generation.current === current) setBusy(false);
    }
  };
  useEffect(() => {
    if (service.id !== 'anilist' || !ready) return;
    const pending = pendingAniListAuth(profileIndex, accountId);
    if (pending) {
      setPairing({ user_code: '', verification_uri: pending.verificationUri, expires: pending.expires });
      setMessage('Waiting for AniList approval.');
    }
    let disposed = false;
    const check = () => { queueMicrotask(() => { if (!disposed) void receiveAuth.current(); }); };
    const storageChanged = (event: StorageEvent) => { if (event.key?.startsWith(ANILIST_AUTH_PREFIX)) check(); };
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(ANILIST_AUTH_CHANNEL) : null;
    if (channel) channel.onmessage = check;
    window.addEventListener('storage', storageChanged);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      disposed = true;
      channel?.close();window.removeEventListener('storage', storageChanged);window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [profileIndex, accountId, service.id, ready]);
  function cancelPending() {
    if (service.id !== 'anilist') return;
    const pending = pendingAniListAuth(profileIndex, accountId);
    if (pending) cancelAniListAuth(pending.state);
  }
  async function save(value: TrackingConnection, current: number) {
    const rows = await updateTrackingConnection(profileIndex, service.id, value);
    if (generation.current === current) onCredentials(rows);
  }
  async function verify(value: TrackingConnection, current: number) {
    const username = await verifyTracking(service.id, value);
    if (generation.current !== current) return;
    const verified={ ...value, username, enabled: service.id === 'trakt' || value.enabled !== false,
      expires_at: value.expires_at || (service.id === 'anilist' ? trackingTokenExpiry(value.access_token || '') : undefined) };
    setUnsavedConnection(verified);
    await save(verified, current);
    if (generation.current !== current) return;
    setUnsavedConnection(null);
    setPairing(null);setMessage('Connected as ' + username + '. Import your lists and progress below.');
  }
  async function useToken() {
    const current = ++generation.current;clearTimeout(pollTimer.current);setBusy(true);setMessage('Checking account…');
    cancelPending();setPairing(null);
    try {
      const value = { client_id: tokenClientId || clientId, ...(apiKeyMode ? { api_key: token.trim() } : { access_token: token.trim() }) };
      await verify(value, current);setToken('');
    } catch (error) { if (current === generation.current) setMessage(error instanceof Error ? error.message : 'Could not connect.'); }
    finally { if (current === generation.current) setBusy(false); }
  }
  async function connect() {
    const current = ++generation.current;clearTimeout(pollTimer.current);setBusy(true);setMessage('Opening sign-in…');
    setUnsavedConnection(null);
    try {
      const state = crypto.randomUUID();
      const result = await integrationRequest({ action: 'begin', provider: service.id, state, connection: { client_id: clientId } });
      if (generation.current !== current) return;
      if (result.manual) {
        const pending = beginAniListAuth({ state, profileIndex, accountId, clientId: result.client_id, verificationUri: result.verification_uri });
        if (result.token_uri && result.token_client_id) setTokenLink({ uri: result.token_uri, clientId: result.token_client_id });
        setPairing({ user_code: '', verification_uri: result.verification_uri, expires: pending.expires });
        setMessage(result.automatic === false
          ? 'AniList returns to your registered website. Paste its access token below to connect this build on another address.'
          : 'Approve TikTakTV on AniList, then return here. You can also paste an access token below.');setBusy(false);return;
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
      {service.id === 'trakt' ? <p>Scrobbling is on automatically while Trakt is connected.</p> : <label className="tracking-switch"><input type="checkbox" checked={connection.enabled !== false} disabled={busy}
        onChange={async event => { const current = ++generation.current;setBusy(true);try { await save({ ...connection, enabled: event.target.checked }, current); }
          catch { setMessage('Could not save tracking preference.'); } finally { setBusy(false); } }} /> Save playback progress to {service.name}</label>}
      <div className="tracking-card-actions"><button className="secondary" disabled={busy} onClick={() => void sync()}><RefreshCw size={16} />Import lists &amp; progress</button>
        <button className="secondary" disabled={busy} onClick={async () => { const current = ++generation.current;setBusy(true);
          try { await save({}, current);setMessage('Disconnected from this profile.'); } catch { setMessage('Could not disconnect.'); } finally { setBusy(false); } }}><Unplug size={16} />Disconnect</button></div>
    </> : <>
      {unsavedConnection && <button className="secondary" disabled={busy || !ready} onClick={async()=>{
        const current=++generation.current;setBusy(true);
        try {await save(unsavedConnection,current);if(generation.current===current){setUnsavedConnection(null);setPairing(null);setMessage('Connected. Your account connection is saved.');}}
        catch(error){if(generation.current===current)setMessage(error instanceof Error?error.message:'Could not save this connection. Retry.');}
        finally{if(generation.current===current)setBusy(false);}
      }}>Retry saving connection</button>}
      {service.auth !== 'key' && (signInAvailable || clientId.trim()) && <button className="secondary" disabled={busy || !ready} onClick={() => void connect()}><Link2 size={16} />Connect {service.name}</button>}
      {service.auth !== 'key' && signInAvailable === false && !clientId.trim() && <p>{apiKeyMode ? 'Connect MDBList with your API key below.' : service.name + ' sign-in is not available on this server yet. You can connect an existing access token below.'}</p>}
      {pairing && <div className="tracking-pairing">{pairing.user_code && <strong>{pairing.user_code}</strong>}
        <a href={pairing.verification_uri} target="_blank" rel="noreferrer">Approve on {service.name}<ExternalLink size={14} /></a>
        <button className="secondary" onClick={() => { generation.current++;clearTimeout(pollTimer.current);cancelPending();setPairing(null);setBusy(false);setMessage('Sign-in cancelled.'); }}>Cancel sign-in</button></div>}
      <details open={apiKeyMode || service.auth === 'pin' && !!pairing}>
        <summary>{apiKeyMode ? 'Connect with your API key' : service.auth === 'pin' ? 'Paste AniList access token' : 'Use your own app or access token'}</summary>
        {service.auth !== 'key' && <label>App client ID<input value={clientId} onChange={event => { setClientId(event.target.value);setTokenClientId(''); }} autoComplete="off" /></label>}
        <label>{apiKeyMode ? 'API key' : 'Access token'}<input type="password" value={token} onChange={event => setToken(event.target.value)} autoComplete="off" /></label>
        {service.id === 'anilist' && tokenLink && <a className="tracking-service-link" href={tokenLink.uri} target="_blank" rel="noreferrer"
          onClick={() => setTokenClientId(tokenLink.clientId)}>Get an AniList access token<ExternalLink size={14} /></a>}
        <button className="secondary" disabled={!ready || busy && !pairing || !token.trim()} onClick={() => void useToken()}>Verify &amp; connect</button>
        <a className="tracking-service-link" href={service.website} target="_blank" rel="noreferrer">{service.name} account settings<ExternalLink size={14} /></a>
      </details>
    </>}
    {message && <p role="status">{message}</p>}
  </article>;
}
