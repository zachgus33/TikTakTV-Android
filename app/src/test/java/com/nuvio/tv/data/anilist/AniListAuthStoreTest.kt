package com.nuvio.tv.data.anilist

import java.util.Base64
import org.junit.Assert.*
import org.junit.Test

internal class MemoryAniListPersistence : AniListAuthPersistence {
    val values = mutableMapOf<Int, String>()
    override fun read(profileId: Int) = values[profileId]
    override fun write(profileId: Int, value: String?) { if (value == null) values.remove(profileId) else values[profileId] = value }
    override fun clear() = values.clear()
}
internal fun testAniListToken(expires: Long = System.currentTimeMillis() + 3600000): String =
    "header." + Base64.getUrlEncoder().withoutPadding().encodeToString("{\"exp\":${expires / 1000}}".toByteArray()) + ".signature"

class AniListAuthStoreTest {
    private val nonce = "12345678-1234-1234-1234-123456789abc"
    private val redirect = "https://www.tiktaktv.me/anilist-tv-callback.html"
    private val token = testAniListToken(3600000)
    private fun url(state: String = nonce) = "tiktaktv://anilist/auth?state=$state&access_token=$token&token_type=Bearer"

    @Test fun `callback survives process recreation and can only be claimed once`() {
        val persistence = MemoryAniListPersistence()
        val first = AniListAuthStore(persistence) { 1000 }
        assertTrue(first.begin("1234", redirect, nonce).contains("anilist-tv-callback"))
        val restored = AniListAuthStore(persistence) { 2000 }
        val claimed = restored.callbackToken(url())!!
        assertEquals(token, claimed.second)
        assertNull(restored.callbackToken(url()))
        assertTrue(restored.connect(claimed.first, token, 42, "Viewer", 3600000))
        assertTrue(AniListAuthStore(persistence) { 3000 }.state.value.connected)
    }
    @Test fun `cancelled unknown expired and malformed callback cannot authorize`() {
        val store = AniListAuthStore(MemoryAniListPersistence()) { 1000 }
        store.begin("1234", redirect, nonce)
        assertNull(store.callbackToken(url("different-state")))
        assertNull(store.callbackToken(url() + "&state=$nonce"))
        assertNull(store.callbackToken(url().replace("tiktaktv://anilist/auth", "https://attacker.invalid/auth")))
        store.cancel();assertNull(store.callbackToken(url()))
        assertNull(parseAniListCallback(url(), nonce, 1000, 2000))
        assertNull(parseAniListCallback(url(), nonce, 4000000, 3700000))
    }
    @Test fun `profile switch invalidates verification and isolates credentials`() {
        val persistence = MemoryAniListPersistence()
        val store = AniListAuthStore(persistence) { 1000 }
        val scope = store.scope()
        store.selectProfile(2)
        val selectedScope = store.scope()
        store.cancel(scope)
        assertTrue(store.isCurrent(selectedScope))
        assertFalse(store.connect(scope, token, 42, "Wrong", 3600000))
        assertTrue(store.connect(store.scope(), token, 52, "Second", 3600000))
        store.selectProfile(1);assertNull(store.authorization())
        store.selectProfile(2);assertEquals(52, store.authorization()!!.userId)
        store.removeProfile(2);assertNull(store.authorization())
        assertFalse(persistence.values.containsKey(2))
    }
    @Test fun `disconnect and reporting changes invalidate late operations`() {
        val store = AniListAuthStore(MemoryAniListPersistence()) { 1000 }
        val old = store.scope();store.disconnect()
        assertFalse(store.connect(old, token, 42, "Late", 3600000))
        store.connect(store.scope(), token, 42, "Viewer", 3600000)
        val scope = store.authorization()!!.scope
        store.setReporting(false)
        assertFalse(store.isCurrent(scope));assertFalse(store.state.value.reportingEnabled)
        store.clearAllProfiles();assertFalse(store.state.value.connected)
    }
    @Test fun `token expiry is an authorization hint not a substitute for account verification`() {
        assertEquals(3600000L, aniListTokenExpiry(token))
        assertNull(aniListTokenExpiry("not-a-token"))
        var now = 1000L
        val store = AniListAuthStore(MemoryAniListPersistence()) { now }
        store.connect(store.scope(), token, 42, "Viewer", 3600000)
        now = 3700000;assertNull(store.authorization());assertFalse(store.state.value.connected)
    }
}
