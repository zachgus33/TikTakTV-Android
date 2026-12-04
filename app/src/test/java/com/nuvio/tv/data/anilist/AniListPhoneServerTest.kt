package com.nuvio.tv.data.anilist

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assert.*
import org.junit.Test

class AniListPhoneServerTest {
    @Test fun `phone authorization requires a live capability and same origin and never echoes account tokens`() {
        var now = 1000L
        var received: String? = null
        val server = AniListPhoneServer("https://anilist.co/api/v2/oauth/authorize?client_id=1234", { now }) { received = it;true }
        server.start(10000, true)
        try {
            val client = OkHttpClient()
            val origin = "http://127.0.0.1:${server.listeningPort}"
            fun post(capability: String = server.capability, source: String = origin) = client.newCall(Request.Builder().url("$origin/connect")
                .header("Origin", source).header("X-TikTakTV-Setup", capability)
                .post("{\"token\":\"private-token\"}".toRequestBody("application/json".toMediaType())).build()).execute()
            post("wrong").use { assertEquals(403, it.code) };assertNull(received)
            post(source = "https://attacker.invalid").use { assertEquals(403, it.code) };assertNull(received)
            post().use { assertEquals(200, it.code);assertFalse(it.body!!.string().contains("private-token")) }
            assertEquals("private-token", received)
            now = 1000000;post().use { assertEquals(403, it.code) }
        } finally { server.stop() }
    }
}
