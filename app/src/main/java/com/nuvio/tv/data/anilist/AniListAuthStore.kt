package com.nuvio.tv.data.anilist

import com.nuvio.tv.core.profile.ProfileScopedCredentialStore
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import okio.ByteString.Companion.decodeBase64
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

data class AniListScope(val profileId: Int, val generation: Long)
data class AniListAuthorization(val scope: AniListScope, val token: String, val userId: Int)
data class AniListAuthState(
    val profileId: Int = 1,
    val connected: Boolean = false,
    val username: String? = null,
    val expiresAt: Long = 0,
    val reportingEnabled: Boolean = true,
    val pendingUrl: String? = null,
    val pendingExpiresAt: Long = 0
)
interface AniListAuthPersistence {
    fun read(profileId: Int): String?
    fun write(profileId: Int, value: String?)
    fun clear()
}
@Serializable
private data class StoredAccount(
    val token: String? = null, val userId: Int = 0, val username: String? = null,
    val expiresAt: Long = 0, val reportingEnabled: Boolean = true,
    val pendingState: String? = null, val pendingExpiresAt: Long = 0, val pendingUrl: String? = null
)

/** Generation checks reject late verification, callbacks and writes after profile changes. */
class AniListAuthStore(private val persistence: AniListAuthPersistence, private val now: () -> Long = System::currentTimeMillis) : ProfileScopedCredentialStore {
    private val lock = Any()
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private var scope = AniListScope(1, 0)
    private var stored = load(1)
    private val mutableState = MutableStateFlow(stateFor())
    val state = mutableState.asStateFlow()

    fun scope(): AniListScope = synchronized(lock) { scope }
    fun isCurrent(expected: AniListScope): Boolean = synchronized(lock) { scope == expected }
    fun selectProfile(profileId: Int) = synchronized(lock) {
        if (scope.profileId != profileId) {
            scope = AniListScope(profileId, scope.generation + 1)
            stored = load(profileId);publish()
        }
    }
    fun authorization(): AniListAuthorization? = synchronized(lock) {
        if (stored.token.isNullOrBlank() || stored.expiresAt <= now() || stored.userId <= 0) {
            publish();null
        } else AniListAuthorization(scope, stored.token!!, stored.userId)
    }
    fun begin(clientId: String, redirect: String, nonce: String): String = synchronized(lock) {
        require(clientId.matches(Regex("[0-9]+")) && nonce.matches(Regex("[a-zA-Z0-9-]{16,128}")))
        val url = "https://anilist.co/api/v2/oauth/authorize?client_id=$clientId&response_type=token&redirect_uri=" +
            URLEncoder.encode(redirect, "UTF-8") + "&state=$nonce"
        commit(stored.copy(pendingState = nonce, pendingExpiresAt = now() + 15 * 60000, pendingUrl = url))
        url
    }
    fun callbackToken(url: String): Pair<AniListScope, String>? = synchronized(lock) {
        val token = parseAniListCallback(url, stored.pendingState, stored.pendingExpiresAt, now()) ?: return@synchronized null
        // Claim once, before the network request. A duplicate intent cannot verify twice.
        commit(stored.copy(pendingState = null, pendingExpiresAt = 0, pendingUrl = null))
        scope to token
    }
    fun cancel(expected: AniListScope? = null) = synchronized(lock) {
        if (expected != null && scope != expected) return@synchronized
        commit(stored.copy(pendingState = null, pendingExpiresAt = 0, pendingUrl = null))
    }
    fun connect(expected: AniListScope, token: String, userId: Int, username: String, expiresAt: Long): Boolean = synchronized(lock) {
        if (scope != expected || userId <= 0 || expiresAt <= now()) return@synchronized false
        commit(StoredAccount(token, userId, username, expiresAt, stored.reportingEnabled));true
    }
    fun setReporting(enabled: Boolean) = synchronized(lock) { commit(stored.copy(reportingEnabled = enabled)) }
    fun disconnect() = synchronized(lock) { commit(StoredAccount()) }
    override fun removeProfile(profileId: Int) = synchronized(lock) {
        persistence.write(profileId, null)
        if (scope.profileId == profileId) { scope = scope.copy(generation = scope.generation + 1);stored = StoredAccount();publish() }
    }
    override fun clearAllProfiles() = synchronized(lock) {
        persistence.clear();scope = scope.copy(generation = scope.generation + 1);stored = StoredAccount();publish()
    }
    private fun load(profileId: Int) = runCatching {
        persistence.read(profileId)?.let { json.decodeFromString<StoredAccount>(it) }
    }.getOrNull() ?: StoredAccount()
    private fun commit(value: StoredAccount) {
        persistence.write(scope.profileId, json.encodeToString(value))
        stored = value;scope = scope.copy(generation = scope.generation + 1);publish()
    }
    private fun publish() { mutableState.value = stateFor() }
    private fun stateFor() = AniListAuthState(scope.profileId, !stored.token.isNullOrBlank() && stored.expiresAt > now(),
        stored.username, stored.expiresAt, stored.reportingEnabled,
        stored.pendingUrl.takeIf { stored.pendingExpiresAt > now() }, stored.pendingExpiresAt)
}

fun aniListTokenExpiry(token: String): Long? = runCatching {
    require(token.length in 16..16384 && !token.any(Char::isWhitespace))
    val pieces = token.split('.')
    require(pieces.size == 3)
    val payload = pieces[1].decodeBase64()?.utf8() ?: return null
    val seconds = Json.parseToJsonElement(payload).jsonObject["exp"]?.jsonPrimitive?.longOrNull ?: return null
    seconds.takeIf { it in 1..(Long.MAX_VALUE / 1000) }?.times(1000)
}.getOrNull()

fun parseAniListCallback(url: String, expectedState: String?, deadline: Long, now: Long): String? = runCatching {
    require(!expectedState.isNullOrBlank() && deadline > now && url.length <= 20000)
    val uri = URI(url)
    require(uri.scheme == "tiktaktv" && uri.host == "anilist" && uri.path == "/auth" && uri.userInfo == null && uri.port == -1)
    val pairs = uri.rawQuery.orEmpty().split('&').map { pair ->
        val key = URLDecoder.decode(pair.substringBefore('='), "UTF-8")
        key to URLDecoder.decode(pair.substringAfter('=', ""), "UTF-8")
    }
    require(pairs.map { it.first }.distinct().size == pairs.size)
    val values = pairs.toMap()
    require(values["state"] == expectedState && values["error"] == null)
    val token = values["access_token"] ?: return null
    require((aniListTokenExpiry(token) ?: 0) > now)
    token
}.getOrNull()
