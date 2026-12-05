package com.nuvio.tv.data.setup

import android.content.Context
import androidx.datastore.preferences.core.*
import com.nuvio.tv.core.auth.AuthManager
import com.nuvio.tv.core.profile.ProfileManager
import com.nuvio.tv.core.sync.SyncClientIdentity
import com.nuvio.tv.core.sync.putSyncOriginClientId
import com.nuvio.tv.data.local.*
import com.nuvio.tv.data.remote.supabase.SupabaseProfileSettingsBlob
import com.nuvio.tv.domain.model.AuthState
import com.nuvio.tv.livetv.data.LiveTvPreferences
import com.nuvio.tv.livetv.data.LiveTvRepository
import com.nuvio.tv.livetv.model.PlaylistSource
import com.nuvio.tv.livetv.model.EpgSource
import dagger.hilt.android.qualifiers.ApplicationContext
import io.github.jan.supabase.postgrest.Postgrest
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import org.json.JSONObject
import java.io.File
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

private data class SetupScope(val userId: String, val profileId: Int)

/** Portable Friend Code imports belong to the recipient's signed-in profile.
 * The code itself is never needed again on another device. */
@Singleton
class SharedSetupService @Inject constructor(
    @ApplicationContext private val context: Context,
    private val auth: AuthManager,
    private val profiles: ProfileManager,
    private val factory: ProfileDataStoreFactory,
    private val postgrest: Postgrest,
    private val client: SyncClientIdentity,
    private val addons: AddonPreferences,
    private val collections: CollectionsDataStore,
    private val debrid: DebridSettingsDataStore,
    private val livePrefs: LiveTvPreferences,
    private val addonSync: com.nuvio.tv.core.sync.AddonSyncService,
    private val collectionSync: com.nuvio.tv.core.sync.CollectionSyncService,
    private val live: LiveTvRepository,
    private val authority: SharedSetupAuthority = SharedSetupAuthority()
) {
    private val worker = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()
    private val documentKey = stringPreferencesKey("applied_document")
    private val outboxKey = SharedSetupOutbox.PATCH
    private val outboxOwner = SharedSetupOutbox.OWNER
    val status = MutableStateFlow("Sign in to sync Friend Code setup with your account.")

    init {
        worker.launch {
            combine(auth.authState, profiles.activeProfileId, profiles.activeProfileReady) { account, profile, ready ->
                if (ready) (account as? AuthState.FullAccount)?.let { SetupScope(it.userId, profile) } else null
            }.distinctUntilChanged().collectLatest { expected ->
                if (expected == null) {
                    authority.signedOut()
                    if (auth.currentUserId == null) status.value = "Sign in to sync Friend Code setup with your account."
                    return@collectLatest
                }
                authority.loading(expected.userId, expected.profileId)
                suspend fun attempt() {
                    runCatching { sync(expected) }.onFailure {
                        if (it is CancellationException) throw it
                        status.value = "Account sync unavailable. Imported setup stays on this TV; use Sync now to retry."
                    }
                }
                coroutineScope {
                    launch {
                        while (currentCoroutineContext().isActive) { attempt(); delay(30_000) }
                    }
                    // Only local pending patches trigger this path. Remote application
                    // changes the applied-document key and never echoes a new patch.
                    store(expected).data.map { it[outboxKey] }.distinctUntilChanged().filterNotNull().collect { attempt() }
                }
            }
        }
    }

    private fun current(): SetupScope {
        check(profiles.activeProfileReady.value) { "Wait for your profile to load." }
        return SetupScope(auth.currentUserId ?: error("Sign in first."), profiles.activeProfileId.value)
    }
    private suspend fun syncOwner(expected: SetupScope): String {
        val owner=auth.getEffectiveUserId(fallbackToOwnIdOnFailure=false) ?: error("Account sync owner is unavailable.")
        requireScope(expected)
        return owner
    }
    private fun requireScope(expected: SetupScope) { check(current() == expected) { "Account or profile changed." } }
    private fun store(expected: SetupScope) = factory.get(expected.profileId, SharedSetupOutbox.FEATURE)

    private suspend fun request(name: String, params: JsonObject) = try { postgrest.rpc(name, params) }
    catch (error: Exception) { if (!auth.refreshSessionIfJwtExpired(error)) throw error; postgrest.rpc(name,params) }

    private suspend fun pull(expected: SetupScope): JsonObject {
        requireScope(expected)
        val rows=request("sync_pull_profile_settings_blob",buildJsonObject {
            put("p_profile_id",expected.profileId);put("p_platform",SharedSetupCodec.PLATFORM)
        }).decodeList<SupabaseProfileSettingsBlob>()
        requireScope(expected)
        return rows.firstOrNull()?.settingsJson ?: buildJsonObject { put("version",3);put("features",buildJsonObject {}) }
    }

    internal fun close() { worker.cancel() }
    suspend fun syncNow() { sync(current()) }
    private suspend fun sync(expected: SetupScope) = lock.withLock {
        requireScope(expected)
        if (!authority.matches(expected.userId, expected.profileId)) authority.loading(expected.userId, expected.profileId)
        val owner=syncOwner(expected)
        var blob=pull(expected)
        val prefs=store(expected).data.first()
        val pending=prefs[outboxKey]?.takeIf { prefs[outboxOwner] == owner }
        val document=if (pending != null) {
            val (next,saved)=SharedSetupCodec.patch(blob,owner,Json.parseToJsonElement(pending).jsonObject,UUID.randomUUID().toString())
            requireScope(expected)
            request("sync_push_profile_settings_blob",buildJsonObject {
                put("p_profile_id",expected.profileId);put("p_platform",SharedSetupCodec.PLATFORM)
                put("p_settings_json",next);putSyncOriginClientId(client)
            })
            requireScope(expected)
            var superseded = false
            store(expected).edit {
                if (it[outboxKey] == pending && it[outboxOwner] == owner) {
                    it.remove(outboxKey);it.remove(outboxOwner)
                } else superseded = true
            }
            // Another local edit can arrive while the request is in flight.
            // Leave that patch queued and do not restore the older snapshot.
            if (superseded) {
                status.value = "Newer setup changes are queued for account sync."
                return@withLock
            }
            blob=next;saved
        } else SharedSetupCodec.read(blob,owner)
        authority.checked(expected.userId, expected.profileId,
            (document?.get("setup") as? JsonObject)?.containsKey("liveTv") == true)
        if (document != null && prefs[documentKey] != document.toString()) {
            val prior=runCatching { prefs[documentKey]?.let { Json.parseToJsonElement(it).jsonObject } }.getOrNull()
                ?.takeIf { it["ownerId"]?.jsonPrimitive?.content == owner }?.get("setup") as? JsonObject
            val setup=document.getValue("setup").jsonObject
            val changed=JsonObject(setup.filter { (key,value) -> prior?.get(key) != value })
            validate(changed)
            apply(expected,changed)
            publishCategories(expected,changed)
            requireScope(expected)
            store(expected).edit { it[documentKey]=document.toString() }
        }
        status.value = "Friend Code setup is synced with your account."
    }

    suspend fun importCode(code: String) {
        val expected=current()
        val owner=syncOwner(expected)
        val patch=SharedSetupCodec.portable(SharedSetupCodec.decode(code))
        validate(patch)
        lock.withLock {
            requireScope(expected)
            val prefs=store(expected).data.first()
            val previous=prefs[outboxKey]?.takeIf { prefs[outboxOwner] == owner }
                ?.let { Json.parseToJsonElement(it).jsonObject } ?: JsonObject(emptyMap())
            store(expected).edit { it[outboxKey]=JsonObject(previous+patch).toString();it[outboxOwner]=owner }
            if (patch.containsKey("liveTv")) {
                if (!authority.matches(expected.userId, expected.profileId)) authority.loading(expected.userId, expected.profileId)
                authority.checked(expected.userId, expected.profileId, true)
            }
            apply(expected,patch)
        }
        try { sync(expected) } catch (error: CancellationException) { throw error }
        catch (_: Exception) { status.value="Setup applied on this TV. Account sync is pending; use Sync now before switching devices." }
    }

    private suspend fun publishCategories(expected: SetupScope, patch: JsonObject) {
        requireScope(expected)
        if (patch.containsKey("addons")) addonSync.pushToRemote().getOrThrow()
        requireScope(expected)
        if ((patch["collections"] as? JsonArray)?.all { it.jsonObject["folders"] is JsonArray } == true) collectionSync.pushToRemote(mirrorSetup = false).getOrThrow()
        requireScope(expected)
        (patch["torbox"] as? JsonObject)?.let { torbox ->
            val rows=request("sync_pull_provider_credentials",buildJsonObject {put("p_profile_id",expected.profileId)})
                .decodeList<com.nuvio.tv.data.remote.supabase.SupabaseProviderCredential>()
            requireScope(expected)
            val name="debrid:torbox"
            val prior=rows.firstOrNull { it.provider==name }?.credentialJson ?: buildJsonObject {}
            val credential=JsonObject(prior + ("api_key" to torbox.getValue("apiKey")))
            request("sync_push_provider_credentials",buildJsonObject {
                put("p_profile_id",expected.profileId);putSyncOriginClientId(client)
                put("p_credentials",buildJsonArray {
                    rows.filter { it.provider!=name }.forEach { row -> add(buildJsonObject {put("provider",row.provider);put("credential_json",row.credentialJson)}) }
                    add(buildJsonObject {put("provider",name);put("credential_json",credential)})
                })
            })
        }
    }

    private fun validate(setup: JsonObject) {
        setup["addons"]?.jsonArray?.forEach { entry ->
            requireHttp(entry.jsonObject.getValue("url").jsonPrimitive.content)
        }
        setup["torbox"]?.jsonObject?.let { torbox ->
            val key=torbox.getValue("apiKey").jsonPrimitive.content
            require(key.isNotBlank() && key.length <= 512 && key.none(Char::isWhitespace)) { "Invalid TorBox key." }
        }
        setup["liveTv"]?.jsonObject?.let { tv ->
            tv["channels"]?.jsonArray?.forEach { requireHttp(it.jsonObject.getValue("url").jsonPrimitive.content) }
            tv["playlistUrl"]?.jsonPrimitive?.content?.takeIf(String::isNotBlank)?.let(::requireHttp)
            tv["guideUrl"]?.jsonPrimitive?.content?.takeIf(String::isNotBlank)?.let(::requireHttp)
            tv["xtream"]?.takeUnless { it is JsonNull }?.jsonObject?.let { requireHttp(it.getValue("server").jsonPrimitive.content) }
        }
        setup["collections"]?.jsonArray // Fail before any writes if the category is malformed.
    }
    private fun requireHttp(value: String) {
        val url=java.net.URI(value)
        require(url.scheme?.lowercase() in setOf("http","https") && url.host != null && url.rawUserInfo == null) { "Invalid setup URL." }
    }

    private suspend fun apply(expected: SetupScope, setup: JsonObject) {
        requireScope(expected)
        setup["addons"]?.jsonArray?.let { rows ->
            require(profiles.activeProfile?.usesPrimaryAddons != true || expected.profileId == 1) { "Switch to the primary profile to replace shared add-ons." }
            addons.setAddonOrder(rows.map { it.jsonObject.getValue("url").jsonPrimitive.content })
            requireScope(expected)
            rows.forEach { entry ->
                val row=entry.jsonObject
                addons.setAddonEnabled(row.getValue("url").jsonPrimitive.content,row["enabled"]?.jsonPrimitive?.booleanOrNull != false)
            }
            addons.setUserSetNames(rows.associate { entry ->
                val row=entry.jsonObject
                addonBase(row.getValue("url").jsonPrimitive.content) to (row["name"]?.jsonPrimitive?.contentOrNull
                    ?: (row["manifest"] as? JsonObject)?.get("name")?.jsonPrimitive?.contentOrNull ?: "Add-on")
            })
        }
        requireScope(expected)
        setup["collections"]?.jsonArray?.let { rows ->
            // Preserve old manual-item collection data in the document; current
            // native collections use complete folders/catalog sources.
            if (rows.all { (it as? JsonObject)?.get("folders") is JsonArray }) {
                collections.setCollections(collections.importFromJson(rows.toString()), rawJson = rows.toString())
            }
        }
        requireScope(expected)
        setup["torbox"]?.jsonObject?.let { torbox ->
            debrid.setTorboxApiKey(torbox.getValue("apiKey").jsonPrimitive.content)
            debrid.setEnabled(true)
            (torbox["nativePreferences"] as? JsonObject)?.let { values ->
                factory.get(expected.profileId,"debrid_settings").edit { prefs ->
                    values.forEach { (name,value) ->
                        if (name in setOf("premiumize_api_key","real_debrid_api_key")) return@forEach
                        val entry=value.jsonObject
                        when(entry["type"]?.jsonPrimitive?.content) {
                            "string" -> prefs[stringPreferencesKey(name)]=entry.getValue("value").jsonPrimitive.content
                            "boolean" -> prefs[booleanPreferencesKey(name)]=entry.getValue("value").jsonPrimitive.boolean
                            "int" -> prefs[intPreferencesKey(name)]=entry.getValue("value").jsonPrimitive.int
                        }
                    }
                }
                // The explicit shared key is authoritative over older stored preferences.
                debrid.setTorboxApiKey(torbox.getValue("apiKey").jsonPrimitive.content)
            }
        }
        requireScope(expected)
        setup["liveTv"]?.jsonObject?.let { tv ->
            applyLiveTv(expected,tv)
            requireScope(expected)
            (tv["sports"] as? JsonObject)?.let { sports ->
                val teams=(sports["teams"] as? JsonArray).orEmpty().map { entry ->
                    val team=entry.jsonObject
                    com.nuvio.tv.livetv.sports.FollowedTeam(team.getValue("leagueId").jsonPrimitive.content,
                        team.getValue("id").jsonPrimitive.content,team.getValue("name").jsonPrimitive.content,
                        team["abbr"]?.jsonPrimitive?.content.orEmpty(),null,team["logo"]?.jsonPrimitive?.contentOrNull)
                }
                val sportsNames=(sports["sports"] as? JsonArray).orEmpty().map { it.jsonPrimitive.content }.toSet()
                val leagues=(sports["leagues"] as? JsonArray).orEmpty().map { it.jsonPrimitive.content }.toSet() +
                    com.nuvio.tv.livetv.sports.SportsCatalog.all.filter { it.sport.label in sportsNames }.map { it.id }
                livePrefs.editSportsMine { raw -> com.nuvio.tv.livetv.sports.SportsFollows.fromJson(raw)
                    .copy(teams=teams,leagues=emptySet(),pins=leagues.toList(),setUp=true).toJson() }
            }
            // Native favorites use channel keys; portable favorites use stream
            // URLs, which survive a playlist being reconstructed on a new TV.
            (tv["favorites"] as? JsonArray)?.let { entries ->
                val urls=entries.map { it.jsonPrimitive.content }.toSet()
                val sourceIds=livePrefs.currentPlaylists().map { it.id }.toSet()
                worker.launch {
                    runCatching {
                        val channels=withTimeout(60_000) { live.channels.first { values ->
                            values.any { it.sourceId in sourceIds && (urls.isEmpty() || it.url in urls) }
                        } }
                        requireScope(expected)
                        livePrefs.setFavoritesIn(channels.map { it.key },channels.filter { it.url in urls }.map { it.key }.toSet())
                    }
                }
            }
        }
    }

    private suspend fun applyLiveTv(expected: SetupScope, tv: JsonObject) {
        val native=tv["nativeSettings"] as? JsonObject
        if (native != null) {
            // Channel files are local caches. Recreate them from the portable
            // channel records before restoring a setup exported by another TV.
            val rawPlaylists=(native["playlists"] as? JsonObject)?.get("v")?.jsonPrimitive?.contentOrNull
            rawPlaylists?.let { Json.parseToJsonElement(it).jsonArray }?.forEach { source ->
                source.jsonObject["url"]?.jsonPrimitive?.contentOrNull?.takeIf { it.startsWith("tiktaktv-shared:") }?.let {
                    writeChannelFile(tv,it.removePrefix("tiktaktv-shared:"))
                }
            }
            val changed=livePrefs.importFromSync(JSONObject(native.toString()))
            requireScope(expected);live.reloadAfterSync(changed);return
        }
        val id="tiktaktv-friend-${expected.profileId}"
        val xtream=tv["xtream"]?.takeUnless { it is JsonNull } as? JsonObject
        val playlist=if (xtream != null) PlaylistSource(id,"TikTakTV", "",
            xtreamServer=xtream.getValue("server").jsonPrimitive.content,
            xtreamUsername=xtream.getValue("user").jsonPrimitive.content,
            xtreamPassword=xtream.getValue("password").jsonPrimitive.content,
            importLive=xtream["live"]?.jsonPrimitive?.booleanOrNull != false,
            importVod=xtream["vod"]?.jsonPrimitive?.booleanOrNull != false)
        else if ((tv["playlistUrl"] as? JsonPrimitive)?.contentOrNull?.isNotBlank() == true) {
            PlaylistSource(id,"TikTakTV",tv.getValue("playlistUrl").jsonPrimitive.content)
        } else {
            val filename="profile-${expected.profileId}.m3u"
            writeChannelFile(tv,filename)
            PlaylistSource(id,"TikTakTV", "tiktaktv-shared:$filename")
        }
        requireScope(expected)
        livePrefs.updatePlaylists { listOf(playlist) }
        val guide=tv["guideUrl"]?.jsonPrimitive?.content.orEmpty()
        livePrefs.updateEpgSources { if (guide.isBlank()) emptyList() else listOf(EpgSource("$id-guide","TikTakTV guide",guide)) }
        live.reloadAfterSync(setOf(id,"$id-guide"))
    }

    private fun writeChannelFile(tv: JsonObject, filename: String) {
        require(filename.matches(Regex("profile-[1-9][0-9]*\\.m3u"))) { "Invalid saved playlist." }
        val dir=File(context.filesDir,"shared-setup").apply { mkdirs() }
        val m3u=buildString {
            appendLine("#EXTM3U")
            (tv["channels"] as? JsonArray).orEmpty().forEach { entry ->
                val channel=entry.jsonObject
                fun field(key:String)=channel[key]?.jsonPrimitive?.content.orEmpty().replace(Regex("[\\r\\n\"]")," ")
                appendLine("#EXTINF:-1 tvg-id=\"${field("id")}\" tvg-logo=\"${field("logo")}\" group-title=\"${field("group")}\",${field("name")}")
                appendLine(channel.getValue("url").jsonPrimitive.content)
            }
        }
        val temporary=File(dir,"$filename.tmp")
        temporary.writeText(m3u)
        check(temporary.renameTo(File(dir,filename))) { "Could not save shared channels." }
    }

    private fun addonBase(url: String): String = url.substringBefore('?').removeSuffix("/manifest.json").trimEnd('/') +
        url.substringAfter('?', "").let { if (it.isBlank()) "" else "?$it" }

    suspend fun createCode(selected: Set<String>): String {
        val expected=current()
        val owner=syncOwner(expected)
        val previous=store(expected).data.first()[documentKey]?.let { runCatching {
            Json.parseToJsonElement(it).jsonObject.takeIf { doc -> doc["ownerId"]?.jsonPrimitive?.content == owner }
                ?.get("setup")?.jsonObject
        }.getOrNull() } ?: JsonObject(emptyMap())
        val setup=buildJsonObject {
            if ("addons" in selected) {
                val old=(previous["addons"] as? JsonArray).orEmpty().associateBy { it.jsonObject["url"]?.jsonPrimitive?.content?.let(::addonBase) }
                val enabled=addons.addonEnabledStates.first();val names=addons.userSetNames.first()
                put("addons",buildJsonArray { addons.installedAddonUrls.first().forEach { base ->
                    val url=if (base.substringBefore('?').endsWith("/manifest.json")) base else base.substringBefore('?').trimEnd('/')+"/manifest.json"+base.substringAfter('?',"").let { if(it.isBlank()) "" else "?$it" }
                    val prior=old[addonBase(base)] as? JsonObject ?: buildJsonObject {}
                    add(JsonObject(prior+buildJsonObject { put("url",url);put("enabled",enabled[base] != false)
                        put("manifest",prior["manifest"] ?: buildJsonObject {put("id",base);put("name",names[base] ?: "Add-on")}) }))
                } })
            }
            if ("collections" in selected) put("collections",Json.parseToJsonElement(collections.exportCurrentProfileJson() ?: "[]"))
            if ("torbox" in selected) {
                val settings=debrid.settings.first()
                require(settings.torboxApiKey.isNotBlank()) { "Configure TorBox before sharing it." }
                val preferences=factory.get(expected.profileId,"debrid_settings").data.first()
                put("torbox",buildJsonObject {
                    (previous["torbox"] as? JsonObject)?.forEach { (key,value) -> put(key,value) }
                    put("apiKey",settings.torboxApiKey)
                    put("nativePreferences",buildJsonObject { preferences.asMap().forEach { (key,value) ->
                        if(key.name in setOf("premiumize_api_key","real_debrid_api_key")) return@forEach
                        val encoded=when(value) {
                            is String -> buildJsonObject {put("type","string");put("value",value)}
                            is Boolean -> buildJsonObject {put("type","boolean");put("value",value)}
                            is Int -> buildJsonObject {put("type","int");put("value",value)}
                            else -> null
                        }
                        if(encoded != null) put(key.name,encoded)
                    } })
                })
            }
            if ("liveTv" in selected) put("liveTv",buildJsonObject {
                (previous["liveTv"] as? JsonObject)?.forEach { (key,value) -> put(key,value) }
                put("nativeSettings",Json.parseToJsonElement(livePrefs.exportForSync().toString()))
                livePrefs.currentPlaylists().singleOrNull()?.let { source ->
                    if (source.xtreamServer.isNotBlank()) put("xtream",buildJsonObject {
                        put("server",source.xtreamServer);put("user",source.xtreamUsername);put("password",source.xtreamPassword)
                        put("live",source.importLive);put("vod",source.importVod)
                    }) else if (source.url.startsWith("https://") || source.url.startsWith("http://")) put("playlistUrl",source.url)
                }
                put("channels",buildJsonArray { live.channels.value.forEach { channel ->
                    if(channel.url.startsWith("https://") || channel.url.startsWith("http://")) add(buildJsonObject {
                        put("id",channel.tvgId ?: channel.name);put("name",channel.name);put("group",channel.group)
                        put("url",channel.url);put("logo",channel.logo.orEmpty())
                    })
                } })
                put("guideUrl",livePrefs.currentEpgSources().firstOrNull { it.url.startsWith("https://") || it.url.startsWith("http://") }?.url.orEmpty())
                val favorites=livePrefs.userState.first().favorites.toSet()
                put("favorites",buildJsonArray { live.channels.value.filter { it.key in favorites }.forEach { add(JsonPrimitive(it.url)) } })
                val follows=com.nuvio.tv.livetv.sports.SportsFollows.fromJson(livePrefs.sportsMineJson.first())
                put("sports",buildJsonObject {
                    put("sports",buildJsonArray {});put("channels",buildJsonObject {})
                    (previous["liveTv"] as? JsonObject)?.get("sports")?.let { it as? JsonObject }?.forEach { (key,value) -> put(key,value) }
                    put("leagues",buildJsonArray { (follows.leagues + follows.pins).forEach { add(JsonPrimitive(it)) } })
                    put("teams",buildJsonArray { follows.teams.forEach { team -> add(buildJsonObject {
                        put("id",team.teamId);put("leagueId",team.leagueId);put("name",team.name)
                        put("abbr",team.abbr);put("logo",team.logo.orEmpty())
                    }) } })
                })
            })
        }
        requireScope(expected)
        return SharedSetupCodec.encode(setup,selected)
    }
}
