# Running the TikTakTV web development build

From the repository root:

```sh
npm ci --prefix web/client
npm run build --prefix web/client
npm run serve --prefix web/client
```

Open `http://127.0.0.1:8000`. For source development, `npm run dev --prefix web/client` runs Vite with the same API handlers. Both commands load `web/server/.env`. Rebuild after editing the authored IPTV files in `web/dist`; `predev` also copies them before Vite starts.

The owner's local preview runs as the user service `tiktaktv-web-preview.service`, independent of a terminal session. After rebuilding, restart it with `systemctl --user restart tiktaktv-web-preview.service`; inspect its state with `systemctl --user status tiktaktv-web-preview.service`. Both loopback names (`127.0.0.1` and `localhost`) work, but their browser storage is separate.

The server requires a current Node version supporting `process.loadEnvFile` and `AbortSignal.any`. Install FFmpeg on its PATH for audio conversion. Browser files alone do not provide the media relay, audio conversion, TorBox gateway, or tracking account sign-in. A production deployment must route those API paths to the Node server and set `TIKTAKTV_ORIGIN` to the site's exact HTTPS origin. The development server binds to loopback by default; `TIKTAKTV_HOST` and `PORT` are configurable.

`web/Dockerfile` packages the website and Node backend with FFmpeg on Node 26 LTS. The runtime uses the unprivileged `node` account; local environment/credential files are excluded from the build context. `web/deploy/compose.yaml` is an isolated deployment candidate on loopback port 18000, with read-only files, a temporary filesystem and explicit resource limits. It does not install a reverse proxy or change an existing website. Copy `web/server/.env.example` to the ignored `web/deploy/server.env` for server-side app registrations. Supply the public `NUVIO_SUPABASE_URL`/`NUVIO_SUPABASE_ANON_KEY` build arguments and the exact HTTPS `TIKTAKTV_ORIGIN` at runtime. Resource limits are initial preview defaults and need load testing against the intended public concurrency before launch. Inspect and back up any old deployment before choosing the cutover routes or stopping it.

An existing Node 24 LTS/FFmpeg host can use the smaller `tiktaktv-web-release.tar.gz` CI artifact and `web/deploy/tiktaktv-web.service`, without installing Docker. That service expects a dedicated `tiktaktv-web` system user, a release under `/opt/tiktaktv-web/current`, and a root-owned mode-600 `/etc/tiktaktv-web/server.env`. It starts only on loopback port 18000. The workflow tests Node 24 as well as the Node 26 image and publishes both deployment formats after the browser checks pass. Installing the service, configuring public HTTPS/DNS and retiring the old services are separate deployment steps.

## Accounts and metadata

Copy `server/.env.example` to `server/.env` and fill in app registrations owned by TikTakTV. Keep `.env` outside Git. Trakt and Simkl use device approval. Simkl supports V2 tokens, refresh and media read/write scope. MDBList also accepts a personal API key. PublicMetaDB uses a personal API key. WeTrakr needs a client registration before device sign-in can start.

AniList uses the existing website registration at `https://www.tiktaktv.me/anilist-callback.html`. Set `ANILIST_REDIRECT_URI` to that exact address. For a separate development registration, the default callback is `/anilist-callback.html` on the current origin; `/oauth/anilist` remains an alias. Web approval is bound to the initiating profile and expiring state, survives a closed original tab, and returns to Settings → Integrations. Unknown, cancelled, expired and already-consumed state cannot automatically connect an account. The callback removes the URL fragment immediately.

The registered production callback cannot automatically complete sign-in on a local origin. If `ANILIST_PIN_CLIENT_ID` is configured with an existing AniList auth-pin registration, the connection form offers **Get an AniList access token** for local builds. Approve on AniList, paste the token, then verify it. `ANILIST_CLIENT_ID` is the web registration; `ANILIST_TV_CLIENT_ID` identifies the separate TV registration. Do not interchange them.

`/anilist-tv-callback.html` is served separately and prepares the existing `tiktaktv://anilist/auth` app link. It never sends TV tokens into a web profile. The Android fork now handles this URI and verifies the account against the pending TV sign-in. Its local phone/PIN option works without deploying the new website callback. See the root README for native setup. WeTrakr registration is deferred to the owner.

The six tracking cards provide connection verification and explicit list/history/resume import. Trakt scrobbling is always automatic while connected, including existing connections that previously stored a disabled reporting flag. Playing, pause and resume reports do not depend on Continue Watching writes succeeding. Other services retain their reporting preference. Imports merge with local data and preserve newer local progress. AniList playback updates currently require an exact AniList content ID; this is not complete Android tracking feature parity. Native-only VPN, DVR and download behavior is not provided by this web build.

Web tracking connections are saved in the `tiktaktv_tracking` feature of the account's TV profile-settings row, shared by desktop/mobile web clients. The account provider-credential RPC only accepts its supported metadata/debrid providers; it rejects invented `tracking:*` IDs. Those IDs are used only in the web app's combined in-memory view and are filtered from provider-credential writes. A verified connection whose account save fails offers **Retry saving connection** while the page remains open. The native app still uses its own tracking authorization stores.

Ordinary native TV settings exports retain remote features owned by the website, including `tiktaktv_tracking`, as well as the portable Friend Code document. Native preference stores still own their own values. Tracking sign-in controls use the server's configured registrations; MDBList also offers its personal API-key flow.

The embedded Live TV view stays hidden until its account setup has been applied. Its messages use an origin check and a fresh per-instance nonce, so WebKit WindowProxy differences after switching pages do not drop valid Friend Code imports. Messages from other origins or old/unbound iframe instances are rejected.

Settings → Content & discovery → Collections supports JSON file/paste import, preview, export, refresh and deletion for the active profile. Imports retain full Nuvio collection/folder/source records and update matching collection IDs. The TV settings entry opens the native Collections manager. Collection changes update the account setup shared by the website and TV.

Save TMDB and MDBList metadata keys in Settings → Integrations. Saving a key enables its enrichment setting; its master switch can still be disabled explicitly. TMDB accepts both API keys and API Read Access Tokens. MDBList metadata ratings and MDBList tracking are separate account controls.

## Friend Codes and account setup

Friend Code imports are saved under the recipient's signed-in account and profile. Both clients use the `tv` profile-settings row for the portable `tiktaktv_shared_setup` feature; normal web appearance/playback settings keep their own platform rows. The same account backend must be configured in both builds. The web build reads `NUVIO_SUPABASE_URL` and `NUVIO_SUPABASE_ANON_KEY` from `web/client/.env.local`; native preview builds read the corresponding GitHub repository variables. These are public account-server settings, not service-role credentials.

The TV checks for saved setup after sign-in and profile changes, then every 30 seconds. The website checks after sign-in, when focused, and every 30 seconds. Settings → Integrations → Friend Codes on TV and the website Friend Code screen also offer **Sync now**. Selected categories retain their complete imported payload, including addon configuration URLs and a shared TorBox key. Downloaded guide programmes stay in each device's cache. Provider-based setup sync carries the Xtream login or M3U source URL; a fresh client downloads its own channels and guide, while an existing browser reuses matching cached channels. Selecting Live TV does not include unrelated VPN/Usenet credentials from the general TV backup. An import creates the recipient's setup; it does not subscribe them to changes in the sender's account.

Existing native accounts can also restore TorBox from their standard provider credential and TV `debrid_settings` rows, without another Friend Code. An explicitly imported TorBox category takes precedence. Creating a TorBox-only code includes its key and complete saved native preferences while excluding Premiumize/Real-Debrid keys; editing the key also replaces any older duplicate key in those preferences. Account updates send only changed categories into the Live TV view, so an unrelated TorBox change does not rebuild its channels or reset Multiview.

Failed account writes keep a scoped local outbox and can retry after restart. The web iframe cache is scoped to backend, account and profile. **Use on this device** remains local storage and explicitly reports that signing in is required for TV sync. A physical Fire TV Stick 4K restored the real account's provider setup and 56,260 channels without another provider login or Friend Code. A real Friend Code import on the website appeared on that TV; deleting its temporary test collection on TV returned to the website automatically, with every field of the four original collections exactly preserved. Physical iOS checks and the remaining playback/integration acceptance checks are still required before deployment.

## Playback and guide behavior

Playback sources register with the same-origin media relay, which preserves byte ranges and rewrites HLS playlists. Unsupported audio tracks can use server conversion while the browser decodes video. This does not add every video codec to every browser. Streams still need valid provider credentials, reachable upstream hosts, and playable video. The server refuses private network sources unless `TIKTAKTV_ALLOW_PRIVATE_MEDIA=1` is set intentionally for a local IPTV source.

Browser playback is available by default on iPhone and iPad, including their third-party browsers. Player selection retains explicit external-app preferences. Continue Watching uses the browser player unless the viewer chose an external player. Mobile regression checks play H.264/AAC Matroska through the native remux path with `AudioDecoder` absent, and verify Trakt start/pause/resume in an iPhone WebKit profile and a second iPhone-UA browser profile. Physical iPhone playback still requires owner confirmation on the updated release.

Channels, guide listings and playback progress are kept in browser storage. Provider API and playlist downloads, single-channel playback and Multiview use the same-origin relay, including HTTP sources and providers without CORS headers. Playlist downloads retain original channel URLs and resolve relative paths against the final redirected source, rather than saving expiring playback relay URLs. Cached guides appear while updates download and parse in a worker. Reimporting the same provider retains the real local guide; an empty cache downloads even if an import contains a recent cache timestamp. Account setup messages omit downloaded guide data and provider channel caches. Entering Multiview releases the hidden single-channel preview; leaving it releases its pane streams. Sports matching uses the full channel list, guide titles/subtitles/descriptions, team aliases, broadcaster names and explicit saved links. A schedule feed alone cannot prove which provider channel carries a game; broadcaster and dedicated team-feed suggestions are labeled “check listing.”

The Live TV **Add to Multiview** action carries the currently selected channel into an empty/new pane and focuses an existing pane for duplicates. Four occupied screens are preserved with a clear capacity message. The sidebar continues to navigate directly to Multiview. College football and college basketball are included in the initial sports feeds; Multiview requests the full supported sports catalog and additional sport filters independently. Its picker includes recognized generic guide coverage such as **Live: College Football** when no named match is available, and offers **Show more events** beyond the first 60 results.

## Verification

```sh
npm run check --prefix web/client
npm test --prefix web/client
npm run build --prefix web/client
npm exec --prefix web/client -- playwright install chromium firefox
# With the local server running on port 8000 and TIKTAKTV_ALLOW_PRIVATE_MEDIA=1 for its local provider fixture:
npm run verify:setup --prefix web/client
npm run verify:tracking --prefix web/client
npm run verify:live --prefix web/client
# Optional Safari-engine checks (install Playwright WebKit and its host dependencies first):
TIKTAKTV_TEST_WEBKIT=1 npm run verify:setup --prefix web/client
TIKTAKTV_TEST_WEBKIT=1 npm run verify:tracking --prefix web/client
TIKTAKTV_TEST_WEBKIT=1 npm run verify:live --prefix web/client
```

The setup browser check uses a controlled account-backend fixture and independent browser contexts; it does not sign into a real user account. It verifies Chromium → Firefox restore, native-format → web restore, mobile restore, rebuilding channels from a saved provider login and redirected playlist with direct browser access blocked, account separation, retained TV settings and failed-upload recovery after reload. Screenshots are saved to `/tmp/tiktaktv-shared-setup` (override with `TIKTAKTV_BROWSER_ARTIFACTS`). The tracking check imports/deletes complete collections and exercises Trakt start, pause and rapid resume in Chromium and Firefox while progress-saving requests fail. Its API requests use a controlled fixture, not the owner's Trakt account.

The live playback check starts an isolated HTTPS website and an HTTP H.264/AAC HLS provider with no CORS headers. It verifies single-channel playback, four advancing Multiview panes, exactly one unmuted pane, changing audio selection, stopping hidden streams and restoring pane selections on return. It requires FFmpeg and OpenSSL. The four-stream fixture does not establish that a particular IPTV subscription permits four simultaneous connections.

Browser checks cover desktop Chromium and Firefox plus a mobile Chromium viewport. The optional WebKit run adds an iPhone viewport account restore and collection/Trakt playback checks. These pass locally with WebKit's media dependencies installed; they do not replace testing on a physical iPhone. Checks also exercise add-on catalogs, metadata, library, Friend Code export, sports rows/logos/follows, sports-first Multiview, full-playlist matching, streamed/cached guides, a real no-CORS media fixture, unsupported audio conversion, and Continue Watching after reload. These are development checks, not certification on physical iOS or Fire TV devices. Production remains a separate deployment.
