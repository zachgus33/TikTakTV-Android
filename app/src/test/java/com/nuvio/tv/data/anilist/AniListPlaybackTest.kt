package com.nuvio.tv.data.anilist

import com.nuvio.tv.core.tracking.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class AniListPlaybackTest {
    private fun media(id: Long? = 21, season: Int = 1, episode: Int = 3) = TrackingMediaReference(
        TrackingMediaKind.ANIME, ids = TrackingExternalIds(anilist = id), episode = TrackingEpisode(season, episode))
    private fun entry(progress: Int, status: String = "CURRENT", total: Int? = 12, format: String = "TV") = buildJsonObject {
        put("id", 21);put("format", format);total?.let { put("episodes", it) }
        put("mediaListEntry", buildJsonObject { put("progress", progress);put("status", status) })
    }
    @Test fun `exact episode identity takes precedence and later seasons are never guessed`() {
        assertEquals(AniListPlaybackTarget(21, null, 3), directAniListTarget(media()))
        assertNull(directAniListTarget(media(season = 2)))
        val mappedVideo = media(season = 2).copy(catalog = TrackingCatalogReference("anilist:21", "series", "anilist:99:3"))
        assertEquals(99, directAniListTarget(mappedVideo)!!.anilistId)
        assertNull(directAniListTarget(media(id = null)))
        assertNull(directAniListTarget(media(episode = 0)))
    }
    @Test fun `list updates preserve existing progress completion and unknown episode counts`() {
        assertNull(aniListProgressUpdate(entry(5), 3))
        assertNull(aniListProgressUpdate(entry(12, "COMPLETED"), 12))
        assertNull(aniListProgressUpdate(entry(1), 13))
        assertEquals("COMPLETED", aniListProgressUpdate(entry(11), 12)!!["status"]!!.jsonPrimitive.content)
        assertEquals("CURRENT", aniListProgressUpdate(entry(1, total = null), 2)!!["status"]!!.jsonPrimitive.content)
        assertFalse(aniListProgressUpdate(entry(1, "REPEATING"), 2)!!.containsKey("status"))
        assertNull(aniListProgressUpdate(entry(0), null))
        assertEquals(1, aniListProgressUpdate(entry(0, format = "MOVIE", total = 1), null)!!["progress"]!!.jsonPrimitive.int)
    }
    @Test fun `only completed playback writes and replay does not reduce or duplicate progress`() = runBlocking {
        val store = AniListAuthStore(MemoryAniListPersistence())
        val token = testAniListToken();store.connect(store.scope(), token, 42, "Viewer", aniListTokenExpiry(token)!!)
        var progress = 0;var writes = 0
        val api = object : AniListApi {
            override suspend fun query(token: String, query: String, variables: JsonObject): JsonObject {
                if (query.startsWith("mutation")) { writes++;progress = variables["progress"]!!.jsonPrimitive.int;return buildJsonObject {} }
                return buildJsonObject { put("Media", entry(progress)) }
            }
        }
        val resolver = object : AniListPlaybackResolver { override suspend fun resolve(media: TrackingMediaReference) = directAniListTarget(media) }
        val reporter = AniListPlaybackReporter(store, api, resolver)
        reporter.report(TrackingScrobbleAction.START, TrackingScrobbleEvent(media(), 100.0))
        reporter.report(TrackingScrobbleAction.STOP, TrackingScrobbleEvent(media(), 50.0));assertEquals(0, writes)
        reporter.report(TrackingScrobbleAction.STOP, TrackingScrobbleEvent(media(), 95.0));assertEquals(1, writes)
        reporter.report(TrackingScrobbleAction.STOP, TrackingScrobbleEvent(media(), 100.0));assertEquals(1, writes)
        store.setReporting(false)
        reporter.report(TrackingScrobbleAction.STOP, TrackingScrobbleEvent(media(episode = 4), 100.0));assertEquals(1, writes)
    }
    @Test fun `changing profile during metadata fetch prevents the playback write`() = runBlocking {
        val store = AniListAuthStore(MemoryAniListPersistence())
        val token = testAniListToken();store.connect(store.scope(), token, 42, "Viewer", aniListTokenExpiry(token)!!)
        var writes = 0
        val api = object : AniListApi {
            override suspend fun query(token: String, query: String, variables: JsonObject): JsonObject {
                if (query.startsWith("mutation")) writes++ else store.selectProfile(2)
                return buildJsonObject { put("Media", entry(0)) }
            }
        }
        val resolver = object : AniListPlaybackResolver { override suspend fun resolve(media: TrackingMediaReference) = directAniListTarget(media) }
        AniListPlaybackReporter(store, api, resolver).report(TrackingScrobbleAction.STOP, TrackingScrobbleEvent(media(), 100.0))
        assertEquals(0, writes)
    }
    @Test fun `an episode resumed beyond the completion bar still reports through the coordinator`() = runBlocking {
        val store = AniListAuthStore(MemoryAniListPersistence())
        val token = testAniListToken();store.connect(store.scope(), token, 42, "Viewer", aniListTokenExpiry(token)!!)
        var writes = 0
        val api = object : AniListApi {
            override suspend fun query(token: String, query: String, variables: JsonObject): JsonObject {
                if (query.startsWith("mutation")) writes++
                return buildJsonObject { put("Media", entry(0)) }
            }
        }
        val resolver = object : AniListPlaybackResolver { override suspend fun resolve(media: TrackingMediaReference) = directAniListTarget(media) }
        val scrobbler = AniListTrackingScrobbler(store, api, resolver)
        val failures = dispatchTrackingScrobble(listOf(scrobbler), TrackingScrobbleAction.STOP,
            TrackingScrobbleEvent(media(), 100.0, sessionless = true, startProgressPercent = 90.0))
        assertTrue(failures.isEmpty());assertEquals(1, writes)
    }
}
