package com.nuvio.tv.data.anilist

import java.io.IOException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class AniListRepositoryTest {
    private fun viewer() = buildJsonObject { put("Viewer", buildJsonObject { put("id", 42);put("name", "Verified Viewer") }) }
    @Test fun `a valid token only connects after the provider verifies the account`() = runBlocking {
        val store = AniListAuthStore(MemoryAniListPersistence())
        var requests = 0
        val api = object : AniListApi {
            override suspend fun query(token: String, query: String, variables: JsonObject): JsonObject { requests++;return viewer() }
        }
        val repository = AniListRepository(store, api)
        assertTrue(repository.connectToken(testAniListToken()))
        assertEquals(1, requests);assertEquals(42, store.authorization()!!.userId)
        assertEquals("Verified Viewer", store.state.value.username)
    }
    @Test fun `invalid or revoked tokens never create a connection`() = runBlocking {
        val store = AniListAuthStore(MemoryAniListPersistence())
        var requests = 0
        val api = object : AniListApi {
            override suspend fun query(token: String, query: String, variables: JsonObject): JsonObject {
                requests++;throw IOException("Revoked")
            }
        }
        val repository = AniListRepository(store, api)
        try { repository.connectToken("incomplete");fail("Expected invalid token") } catch (_: IOException) {}
        assertEquals(0, requests)
        try { repository.connectToken(testAniListToken());fail("Expected rejection") } catch (_: IOException) {}
        assertEquals(1, requests);assertNull(store.authorization())
    }
    @Test fun `late verification cannot connect after cancellation or profile change`() = runBlocking {
        for (switchProfile in listOf(false, true)) {
            val store = AniListAuthStore(MemoryAniListPersistence())
            val api = object : AniListApi {
                override suspend fun query(token: String, query: String, variables: JsonObject): JsonObject {
                    if (switchProfile) store.selectProfile(2) else store.cancel()
                    return viewer()
                }
            }
            assertFalse(AniListRepository(store, api).connectToken(testAniListToken()))
            assertNull(store.authorization())
        }
    }
}
