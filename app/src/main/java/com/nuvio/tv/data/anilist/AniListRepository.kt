package com.nuvio.tv.data.anilist

import com.nuvio.tv.BuildConfig
import com.nuvio.tv.core.tracking.TrackingMediaReference
import com.nuvio.tv.core.tracking.TrackingScrobbleAction
import com.nuvio.tv.core.tracking.TrackingScrobbleEvent
import com.nuvio.tv.core.tracking.TRACKING_COMPLETION_BAR_PERCENT
import com.nuvio.tv.core.tracking.parseTrackingExternalIds
import com.nuvio.tv.data.repository.SimklIdResolver
import java.io.IOException
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

@Singleton
class AniListRepository @Inject constructor(val store: AniListAuthStore, private val api: AniListApi) {
    val state = store.state
    val callbackConfigured get() = BuildConfig.ANILIST_TV_CLIENT_ID.matches(Regex("[0-9]+"))
    val pinUrl: String? get() = BuildConfig.ANILIST_PIN_CLIENT_ID.takeIf { it.matches(Regex("[0-9]+")) }?.let {
        "https://anilist.co/api/v2/oauth/authorize?client_id=$it&response_type=token&redirect_uri=https%3A%2F%2Fanilist.co%2Fapi%2Fv2%2Foauth%2Fpin"
    }
    fun begin(): String {
        check(callbackConfigured) { "AniList TV registration is not configured." }
        return store.begin(BuildConfig.ANILIST_TV_CLIENT_ID, "https://www.tiktaktv.me/anilist-tv-callback.html", UUID.randomUUID().toString())
    }
    suspend fun acceptCallback(url: String): Boolean {
        val (scope, token) = store.callbackToken(url) ?: return false
        return connectToken(token, scope)
    }
    suspend fun connectToken(input: String, scope: AniListScope = store.scope()): Boolean {
        val token = input.trim()
        val expiresAt = aniListTokenExpiry(token)?.takeIf { it > System.currentTimeMillis() }
            ?: throw IOException("This AniList token is incomplete or expired.")
        if (!store.isCurrent(scope)) return false
        val viewer = api.query(token, "query { Viewer { id name } }")["Viewer"]?.jsonObject
            ?: throw IOException("AniList did not return an account.")
        val id = viewer["id"]?.jsonPrimitive?.intOrNull ?: throw IOException("AniList did not return an account.")
        val name = viewer["name"]?.jsonPrimitive?.contentOrNull ?: "AniList"
        return store.connect(scope, token, id, name, expiresAt)
    }
}

data class AniListPlaybackTarget(val anilistId: Int? = null, val malId: Int? = null, val episode: Int? = null)

/** Anime entries may represent one season. Never apply season two to season one's ID. */
fun directAniListTarget(media: TrackingMediaReference): AniListPlaybackTarget? {
    val videoIds = parseTrackingExternalIds(media.catalog?.videoId)
    val videoSpecific = videoIds.anilist != null || videoIds.mal != null
    if (!videoSpecific && (media.episode?.season ?: 1) > 1) return null
    val ids = if (videoSpecific) videoIds else media.ids
    val anilist = ids.anilist?.takeIf { it in 1..Int.MAX_VALUE }?.toInt()
    val mal = ids.mal?.takeIf { it in 1..Int.MAX_VALUE }?.toInt()
    if (anilist == null && mal == null) return null
    val episode = media.episode?.number
    if (episode != null && episode <= 0) return null
    return AniListPlaybackTarget(anilist, mal, episode)
}

interface AniListPlaybackResolver { suspend fun resolve(media: TrackingMediaReference): AniListPlaybackTarget? }

@Singleton
class MappedAniListPlaybackResolver @Inject constructor(private val mappings: SimklIdResolver) : AniListPlaybackResolver {
    override suspend fun resolve(media: TrackingMediaReference): AniListPlaybackTarget? {
        directAniListTarget(media)?.let { return it }
        val imdb = media.ids.imdb ?: return null
        val episode = media.episode
        val ids = if (episode != null) {
            val season = episode.season?.takeIf { it > 0 } ?: return null
            mappings.resolveIdsForImdbEpisode(imdb, season, episode.number)
        } else mappings.resolveIds("imdb", imdb, "movie")
        if (ids == null || ids.type != "anime") return null
        val mappedEpisode = if (episode == null) null else {
            mappings.getEpisodeMapping(ids.simklId, ids.type).firstOrNull {
                it.tvdbSeason == episode.season && it.tvdbEpisode == episode.number
            }?.animeEpisode ?: return null
        }
        val anilist = ids.anilist?.toIntOrNull()?.takeIf { it > 0 }
        val mal = ids.mal?.toIntOrNull()?.takeIf { it > 0 }
        return if (anilist != null || mal != null) AniListPlaybackTarget(anilist, mal, mappedEpisode) else null
    }
}

/** A list update is monotonic. A replay must not reduce progress or reopen a completed list. */
fun aniListProgressUpdate(media: JsonObject, episode: Int?): JsonObject? {
    val id = media["id"]?.jsonPrimitive?.intOrNull?.takeIf { it > 0 } ?: return null
    val format = media["format"]?.jsonPrimitive?.contentOrNull
    val total = media["episodes"]?.jsonPrimitive?.intOrNull?.takeIf { it > 0 }
    val progress = episode ?: if (format == "MOVIE") 1 else return null
    if (progress <= 0 || total != null && progress > total) return null
    val entry = media["mediaListEntry"] as? JsonObject
    val oldProgress = entry?.get("progress")?.jsonPrimitive?.intOrNull ?: 0
    val oldStatus = entry?.get("status")?.jsonPrimitive?.contentOrNull
    if (oldProgress >= progress || oldStatus == "COMPLETED") return null
    return buildJsonObject {
        put("id", id);put("progress", progress)
        when {
            format == "MOVIE" || total != null && progress == total -> put("status", "COMPLETED")
            oldStatus != "REPEATING" -> put("status", "CURRENT")
        }
    }
}

class AniListPlaybackReporter(
    private val store: AniListAuthStore, private val api: AniListApi, private val resolver: AniListPlaybackResolver
) {
    private val mutex = Mutex()
    suspend fun report(action: TrackingScrobbleAction, event: TrackingScrobbleEvent): Unit = mutex.withLock {
        if (action != TrackingScrobbleAction.STOP || !event.progressPercent.isFinite() ||
            event.progressPercent < TRACKING_COMPLETION_BAR_PERCENT || !store.state.value.reportingEnabled) return@withLock
        val auth = store.authorization() ?: return@withLock
        val target = resolver.resolve(event.media) ?: return@withLock
        if (!store.isCurrent(auth.scope)) return@withLock
        val data = api.query(auth.token,
            "query (\$id:Int,\$mal:Int) { Media(id:\$id,idMal:\$mal,type:ANIME) { id format episodes mediaListEntry { progress status } } }",
            buildJsonObject { target.anilistId?.let { put("id", it) };target.malId?.let { put("mal", it) } })
        val media = data["Media"] as? JsonObject ?: return@withLock
        val update = aniListProgressUpdate(media, target.episode) ?: return@withLock
        if (!store.isCurrent(auth.scope) || !store.state.value.reportingEnabled) return@withLock
        api.query(auth.token, "mutation (\$id:Int,\$progress:Int,\$status:MediaListStatus) { SaveMediaListEntry(mediaId:\$id,progress:\$progress,status:\$status) { id progress } }", update)
        Unit
    }
}
