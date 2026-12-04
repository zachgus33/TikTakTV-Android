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
    private val live: LiveTvRepository
) {
    private val worker = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()
    private val documentKey = stringPreferencesKey("applied_document")
    private val outboxKey = stringPreferencesKey("pending_patch")
    private val outboxOwner = stringPreferencesKey("pending_owner")
    val status = MutableStateFlow("Sign in to sync Friend Code setup with your account.")

    init {
        worker.launch {
            combine(auth.authState, profiles.activeProfileId) { account, profile ->
                (account as? AuthState.FullAccount)?.let { SetupScope(it.userId, profile) }
            }.distinctUntilChanged().collectLatest { expected ->
                if (expected == null) { status.value = "Sign in to sync Friend Code setup with your account."; return@collectLatest }
                while (currentCoroutineContext().isActive) {
                    runCatching { sync(expected) }.onFailure {
                        if (it is CancellationException) throw it
                        status.value = "Account sync unavailable. Imported setup stays on this TV; use Sync now to retry."
                    }
                    delay(30_000)
                }
            }
        }
    }

    private fun current(): SetupScope = SetupScope(auth.currentUserId ?: error("Sign in first."), profiles.activeProfileId.value)
    private fun requireScope(expected: SetupScope) { check(current() == expected) { "Account or profile changed." } }
    private fun store(expected: SetupScope) = factory.get(expected.profileId, "tiktaktv_setup_state")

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

    suspend fun syncNow() { sync(current()) }
    private suspend fun sync(expected: SetupScope) = lock.withLock {
        requireScope(expected)
        var blob=pull(expected)
        val prefs=store(expected).data.first()
        val pending=prefs[outboxKey]?.takeIf { prefs[outboxOwner] == expected.userId }
        val document=if (pending != null) {
            val (next,saved)=SharedSetupCodec.patch(blob,expected.userId,Json.parseToJsonElement(pending).jsonObject,UUID.randomUUID().toString())
            requireScope(expected)
            request("sync_push_profile_settings_blob",buildJsonObject {
                put("p_profile_id",expected.profileId);put("p_platform",SharedSetupCodec.PLATFORM)
                put("p_settings_json",next);putSyncOriginClientId(client)
            })
            requireScope(expected)
            store(expected).edit { it.remove(outboxKey);it.remove(outboxOwner) }
            blob=next;saved
        } else SharedSetupCodec.read(blob,expected.userId)
        if (document != null && prefs[documentKey] != document.toString()) {
            val prior=runCatching { prefs[documentKey]?.let { Json.parseToJsonElement(it).jsonObject } }.getOrNull()
                ?.takeIf { it["ownerId"]?.jsonPrimitive?.content == expected.userId }?.get("setup") as? JsonObject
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
        val patch=SharedSetupCodec.portable(SharedSetupCodec.decode(code))
        validate(patch)
        lock.withLock {
            requireScope(expected)
            val prefs=store(expected).data.first()
            val previous=prefs[outboxKey]?.takeIf { prefs[outboxOwner] == expected.userId }
                ?.let { Json.parseToJsonElement(it).jsonObject } ?: JsonObject(emptyMap())
            store(expected).edit { it[outboxKey]=JsonObject(previous+patch).toString();it[outboxOwner]=expected.userId }
            apply(expected,patch)
        }
        try { sync(expected) } catch (error: CancellationException) { throw error }
        catch (_: Exception) { status.value="Setup applied on this TV. Account sync is pending; use Sync now before switching devices." }
    }

    private suspend fun publishCategories(expected: SetupScope, patch: JsonObject) {
        requireScope(expected)
        if (patch.containsKey("addons")) addonSync.pushToRemote().getOrThrow()
        requireScope(expected)
        if ((patch["collections"] as? JsonArray)?.all { it.jsonObject["folders"] is JsonArray } == true) collectionSync.pushToRemote().getOrThrow()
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
                row.getValue("url").jsonPrimitive.content to (row["name"]?.jsonPrimitive?.contentOrNull
                    ?: (row["manifest"] as? JsonObject)?.get("name")?.jsonPrimitive?.contentOrNull ?: "Add-on")
            })
        }
        requireScope(expected)
        setup["collections"]?.jsonArray?.let { rows ->
            // Preserve old manual-item collection data in the document; current
            // native collections use complete folders/catalog sources.
            if (rows.all { (it as? JsonObject)?.get("folders") is JsonArray }) {
                collections.setCollections(collections.importFromJson(rows.toString()))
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
        setup["liveTv"]?.jsonObject?.let { tv -> applyLiveTv(expected,tv) }
    }

    private suspend fun applyLiveTv(expected: SetupScope, tv: JsonObject) {
        val native=tv["nativeSettings"] as? JsonObject
        if (native != null) {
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
        else {
            val filename="profile-${expected.profileId}.m3u"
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
            File(dir,filename).writeText(m3u)
            PlaylistSource(id,"TikTakTV", "tiktaktv-shared:$filename")
        }
        requireScope(expected)
        livePrefs.updatePlaylists { listOf(playlist) }
        val guide=tv["guideUrl"]?.jsonPrimitive?.content.orEmpty()
        livePrefs.updateEpgSources { if (guide.isBlank()) emptyList() else listOf(EpgSource("$id-guide","TikTakTV guide",guide)) }
        live.reloadAfterSync(setOf(id,"$id-guide"))
    }

    suspend fun createCode(selected: Set<String>): String {
        val expected=current()
        val previous=store(expected).data.first()[documentKey]?.let { runCatching {
            Json.parseToJsonElement(it).jsonObject.takeIf { doc -> doc["ownerId"]?.jsonPrimitive?.content == expected.userId }
                ?.get("setup")?.jsonObject
        }.getOrNull() } ?: JsonObject(emptyMap())
        val setup=buildJsonObject {
            if ("addons" in selected) {
                val old=(previous["addons"] as? JsonArray).orEmpty().associateBy { it.jsonObject["url"]?.jsonPrimitive?.content?.removeSuffix("/manifest.json") }
                val enabled=addons.addonEnabledStates.first();val names=addons.userSetNames.first()
                put("addons",buildJsonArray { addons.installedAddonUrls.first().forEach { base ->
                    val url=if (base.substringBefore('?').endsWith("/manifest.json")) base else base.substringBefore('?').trimEnd('/')+"/manifest.json"+base.substringAfter('?',"").let { if(it.isBlank()) "" else "?$it" }
                    val prior=old[base] as? JsonObject ?: buildJsonObject {}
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
                put("nativeSettings",Json.parseToJsonElement(livePrefs.exportForSync().toString()))
                put("channels",buildJsonArray { live.channels.value.forEach { channel ->
                    if(channel.url.startsWith("https://") || channel.url.startsWith("http://")) add(buildJsonObject {
                        put("id",channel.tvgId ?: channel.name);put("name",channel.name);put("group",channel.group)
                        put("url",channel.url);put("logo",channel.logo.orEmpty())
                    })
                } })
                put("guideUrl",livePrefs.currentEpgSources().firstOrNull()?.url.orEmpty())
                put("favorites",buildJsonArray {})
            })
        }
        requireScope(expected)
        return SharedSetupCodec.encode(setup,selected)
    }
}
