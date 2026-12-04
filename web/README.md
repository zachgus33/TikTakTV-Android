# Running the TikTakTV web development build

From the repository root:

```sh
npm ci --prefix web/client
npm run build --prefix web/client
npm run serve --prefix web/client
```

Open `http://127.0.0.1:8000`. For source development, `npm run dev --prefix web/client` runs Vite with the same API handlers. Both commands load `web/server/.env`. Rebuild after editing the authored IPTV files in `web/dist`; `predev` also copies them before Vite starts.

The server requires a current Node version supporting `process.loadEnvFile` and `AbortSignal.any`. Install FFmpeg on its PATH for audio conversion. Browser files alone do not provide the media relay, audio conversion, TorBox gateway, or tracking account sign-in. A production deployment must route those API paths to the Node server and set `TIKTAKTV_ORIGIN` to the site's exact HTTPS origin. The development server binds to loopback by default; `TIKTAKTV_HOST` and `PORT` are configurable.

## Accounts and metadata

Copy `server/.env.example` to `server/.env` and fill in app registrations owned by TikTakTV. Keep `.env` outside Git. Trakt and Simkl use device approval. Simkl supports V2 tokens, refresh and media read/write scope. MDBList also accepts a personal API key. PublicMetaDB uses a personal API key. WeTrakr needs a client registration before device sign-in can start.

AniList uses the existing website registration at `https://www.tiktaktv.me/anilist-callback.html`. Set `ANILIST_REDIRECT_URI` to that exact address. For a separate development registration, the default callback is `/anilist-callback.html` on the current origin; `/oauth/anilist` remains an alias. Web approval is bound to the initiating profile and expiring state, survives a closed original tab, and returns to Settings → Integrations. Unknown, cancelled, expired and already-consumed state cannot automatically connect an account. The callback removes the URL fragment immediately.

The registered production callback cannot automatically complete sign-in on a local origin. If `ANILIST_PIN_CLIENT_ID` is configured with an existing AniList auth-pin registration, the connection form offers **Get an AniList access token** for local builds. Approve on AniList, paste the token, then verify it. `ANILIST_CLIENT_ID` is the web registration; `ANILIST_TV_CLIENT_ID` identifies the separate TV registration. Do not interchange them.

`/anilist-tv-callback.html` is served separately and prepares the existing `tiktaktv://anilist/auth` app link. It never sends TV tokens into a web profile. The Android fork now handles this URI and verifies the account against the pending TV sign-in. Its local phone/PIN option works without deploying the new website callback. See the root README for native setup. WeTrakr registration is deferred to the owner.

The six tracking cards provide connection verification, explicit list/history/resume import and optional playback reporting. Imports merge with local data and preserve newer local progress. AniList playback updates currently require an exact AniList content ID; this is not complete Android tracking feature parity. Native-only VPN, DVR and download behavior is not provided by this web build.

Save TMDB and MDBList metadata keys in Settings → Integrations. Saving a key enables its enrichment setting; its master switch can still be disabled explicitly. TMDB accepts both API keys and API Read Access Tokens. MDBList metadata ratings and MDBList tracking are separate account controls.

## Playback and guide behavior

Playback sources register with the same-origin media relay, which preserves byte ranges and rewrites HLS playlists. Unsupported audio tracks can use server conversion while the browser decodes video. This does not add every video codec to every browser. Streams still need valid provider credentials, reachable upstream hosts, and playable video. The server refuses private network sources unless `TIKTAKTV_ALLOW_PRIVATE_MEDIA=1` is set intentionally for a local IPTV source.

Channels, guide listings and playback progress are kept in browser storage. Cached guides appear while updates download and parse in a worker. Sports matching uses the full channel list, guide titles/subtitles/descriptions, team aliases, broadcaster names and explicit saved links. A schedule feed alone cannot prove which provider channel carries a game; broadcaster and dedicated team-feed suggestions are labeled “check listing.”

## Verification

```sh
npm run check --prefix web/client
npm test --prefix web/client
npm run build --prefix web/client
```

Browser checks cover desktop Chromium and Firefox plus a mobile Chromium viewport. They exercise add-on catalogs, metadata, library, Friend Code export, sports rows/logos/follows, sports-first Multiview, full-playlist matching, streamed/cached guides, a real no-CORS media fixture, unsupported audio conversion, and Continue Watching after reload. These are development checks, not certification on physical iOS or Fire TV devices. Production remains a separate deployment.
