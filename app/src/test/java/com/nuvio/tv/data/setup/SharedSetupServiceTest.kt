package com.nuvio.tv.data.setup

import android.content.Context
import com.nuvio.tv.TestPreferencesStore
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.*
import com.nuvio.tv.core.auth.AuthManager
import com.nuvio.tv.core.profile.ProfileManager
import com.nuvio.tv.core.sync.*
import com.nuvio.tv.data.local.*
import com.nuvio.tv.domain.model.AuthState
import com.nuvio.tv.domain.model.UserProfile
import com.nuvio.tv.livetv.data.LiveTvPreferences
import com.nuvio.tv.livetv.data.LiveTvRepository
import io.github.jan.supabase.postgrest.Postgrest
import io.github.jan.supabase.postgrest.result.PostgrestResult
import io.github.jan.supabase.serializer.KotlinXSerializer
import io.ktor.http.Headers
import io.mockk.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class SharedSetupServiceTest {
    private val torbox=Json.parseToJsonElement("""{"torbox":{"apiKey":"full-web-key","nativePreferences":{"stream_max_results":{"type":"int","value":12}}}}""").jsonObject

    @Test(timeout = 30_000) fun signInAutomaticallyLoadsWebSetupWithoutEnteringAnyCode() = runBlocking {
        val h=Harness()
        try {
            h.remote=SharedSetupCodec.patch(h.remote,"alice",torbox,"web").first
            h.account.value=AuthState.FullAccount("alice","alice@example.test")
            withTimeout(5_000) { h.service.status.first { it=="Friend Code setup is synced with your account." } }
            coVerify { h.debrid.setTorboxApiKey("full-web-key") }
            assertEquals(12,h.store(1,"debrid_settings").data.first()[intPreferencesKey("stream_max_results")])
            assertTrue(h.providerPush!!.jsonArray.any { it.jsonObject["provider"]?.jsonPrimitive?.content=="tracking:anilist" })
        } finally { h.service.close() }
    }

    @Test(timeout = 30_000) fun signInWaitsForTheSavedActiveProfileBeforeDownloadingSetup() = runBlocking {
        val h=Harness()
        try {
            h.ready.value=false
            h.remote=SharedSetupCodec.patch(h.remote,"alice",torbox,"web").first
            h.account.value=AuthState.FullAccount("alice","alice@example.test")
            delay(100)
            coVerify(exactly=0) { h.postgrest.rpc(any(),any<JsonObject>()) }
            h.ready.value=true
            withTimeout(5_000) { h.service.status.first { it=="Friend Code setup is synced with your account." } }
            coVerify { h.debrid.setTorboxApiKey("full-web-key") }
        } finally { h.service.close() }
    }

    @Test(timeout = 30_000) fun linkedTvSessionReadsTheAccountOwnersSetup() = runBlocking {
        val h=Harness()
        try {
            every {h.auth.currentUserId} returns "linked-tv-session"
            h.remote=SharedSetupCodec.patch(h.remote,"alice",torbox,"web").first
            h.account.value=AuthState.FullAccount("linked-tv-session","tv@example.test")
            withTimeout(5_000) { h.service.status.first { it=="Friend Code setup is synced with your account." } }
            coVerify { h.debrid.setTorboxApiKey("full-web-key") }
            assertEquals("alice",SharedSetupCodec.read(h.remote,"alice")!!["ownerId"]!!.jsonPrimitive.content)
        } finally { h.service.close() }
    }

    @Test(timeout = 30_000) fun tvImportWritesACompleteWebReadableSetupAndKeepsOtherSettings() = runBlocking {
        val h=Harness()
        try {
            h.service.importCode(SharedSetupCodec.encode(torbox,setOf("torbox")))
            val document=SharedSetupCodec.read(h.remote,"alice")!!
            assertEquals(torbox,document["setup"])
            assertEquals(true,h.remote["features"]!!.jsonObject["player_settings"]!!.jsonObject["keep"]!!.jsonPrimitive.boolean)
            assertEquals("full-web-key",h.providerPush!!.jsonArray.first { it.jsonObject["provider"]!!.jsonPrimitive.content=="debrid:torbox" }.jsonObject["credential_json"]!!.jsonObject["api_key"]!!.jsonPrimitive.content)
        } finally { h.service.close() }
    }

    @Test(timeout = 30_000) fun failedUploadSurvivesRestartAndRetriesWithoutCodeReentry() = runBlocking {
        val h=Harness()
        try {
            h.offline=true
            h.service.importCode(SharedSetupCodec.encode(torbox,setOf("torbox")))
            assertTrue(h.service.status.value.contains("pending"))
            h.service.close();h.offline=false;h.service=h.newService()
            h.service.syncNow()
            assertEquals(torbox,SharedSetupCodec.read(h.remote,"alice")!!["setup"])
        } finally { h.service.close() }
    }

    @Test(timeout = 30_000) fun editDuringUploadStaysQueuedAndNeverRestoresTheOlderSnapshot() = runBlocking {
        val h=Harness()
        try {
            val state=h.store(1,SharedSetupOutbox.FEATURE)
            state.edit { it[SharedSetupOutbox.PATCH]=torbox.toString();it[SharedSetupOutbox.OWNER]="alice" }
            h.holdPush=true
            val write=async { h.service.syncNow() }
            withTimeout(5_000) { h.pushStarted.await() }
            val newer=buildJsonObject { put("torbox",buildJsonObject { put("apiKey","newer-key") }) }
            state.edit { it[SharedSetupOutbox.PATCH]=newer.toString() }
            h.holdPush=false;h.allowPush.complete(Unit);write.await()
            assertEquals(newer.toString(),state.data.first()[SharedSetupOutbox.PATCH])
            coVerify(exactly=0) { h.debrid.setTorboxApiKey("full-web-key") }
            h.service.syncNow()
            assertNull(state.data.first()[SharedSetupOutbox.PATCH])
            assertEquals(newer,SharedSetupCodec.read(h.remote,"alice")!!["setup"])
            coVerify { h.debrid.setTorboxApiKey("newer-key") }
        } finally { h.service.close() }
    }

    @Test(timeout = 30_000) fun profileChangeDuringNetworkWaitDropsOldSetupBeforeApplyingIt() = runBlocking {
        val h=Harness()
        try {
            h.remote=SharedSetupCodec.patch(h.remote,"alice",torbox,"web").first
            h.holdPull=true
            val result=async { runCatching { h.service.syncNow() } }
            withTimeout(5_000) {
                while (!h.pullStarted.isCompleted) {
                    if (result.isCompleted) result.await().getOrThrow()
                    delay(10)
                }
            }
            h.active.value=2;h.allowPull.complete(Unit)
            assertTrue(result.await().isFailure)
            coVerify(exactly=0) { h.debrid.setTorboxApiKey(any()) }
        } finally { h.service.close() }
    }

    private class Harness {
        val account=MutableStateFlow<AuthState>(AuthState.SignedOut)
        val active=MutableStateFlow(1)
        val ready=MutableStateFlow(true)
        private val stores=mutableMapOf<Pair<Int,String>,TestPreferencesStore>()
        val factory=mockk<ProfileDataStoreFactory>()
        val auth=mockk<AuthManager>(relaxed=true)
        val profiles=mockk<ProfileManager>(relaxed=true)
        val identity=mockk<SyncClientIdentity>()
        val postgrest=mockk<Postgrest>()
        val debrid=mockk<DebridSettingsDataStore>(relaxed=true)
        val addonSync=mockk<AddonSyncService>()
        val collectionSync=mockk<CollectionSyncService>()
        var remote=Json.parseToJsonElement("""{"version":3,"features":{"player_settings":{"keep":true}}}""").jsonObject
        var providerPush:JsonElement?=null
        var offline=false
        var holdPull=false
        var holdPush=false
        val pushStarted=CompletableDeferred<Unit>()
        val allowPush=CompletableDeferred<Unit>()
        val pullStarted=CompletableDeferred<Unit>()
        val allowPull=CompletableDeferred<Unit>()
        var service:SharedSetupService
        fun store(profile:Int,feature:String):DataStore<Preferences> = synchronized(stores) { stores.getOrPut(profile to feature) {TestPreferencesStore()} }
        init {
            every {factory.get(any(),any())} answers {store(firstArg(),secondArg())}
            every {auth.authState} returns account
            every {auth.currentUserId} returns "alice"
            coEvery {auth.refreshSessionIfJwtExpired(any())} returns false
            coEvery {auth.getEffectiveUserId(fallbackToOwnIdOnFailure=false)} returns "alice"
            every {profiles.activeProfileId} returns active
            every {profiles.activeProfileReady} returns ready
            every {profiles.activeProfile} answers {UserProfile(active.value,"Main","#000000")}
            every {identity.currentClientId()} returns "tiktaktv-setup-test-client"
            every {postgrest.serializer} returns KotlinXSerializer()
            coEvery {addonSync.pushToRemote()} returns Result.success(Unit)
            coEvery {collectionSync.pushToRemote(any())} returns Result.success(Unit)
            coEvery {postgrest.rpc(any(),any<JsonObject>())} coAnswers {
                val params=secondArg<JsonObject>()
                val body=when(firstArg<String>()) {
                    "sync_pull_profile_settings_blob" -> {
                        if(holdPull){pullStarted.complete(Unit);allowPull.await()}
                        buildJsonArray {add(buildJsonObject {put("profile_id",params.getValue("p_profile_id"));put("settings_json",remote)})}.toString()
                    }
                    "sync_push_profile_settings_blob" -> {
                        if(holdPush){pushStarted.complete(Unit);allowPush.await()}
                        if(offline)error("offline");remote=params.getValue("p_settings_json").jsonObject;""
                    }
                    "sync_pull_provider_credentials" -> """[{"provider":"tracking:anilist","credential_json":{"access_token":"keep"}}]"""
                    "sync_push_provider_credentials" -> {providerPush=params.getValue("p_credentials");""}
                    else -> error("Unexpected RPC")
                }
                PostgrestResult(body,Headers.Empty,postgrest)
            }
            service=newService()
        }
        fun newService()=SharedSetupService(mockk<Context>(relaxed=true),auth,profiles,factory,postgrest,identity,
            mockk(relaxed=true),mockk(relaxed=true),debrid,mockk<LiveTvPreferences>(relaxed=true),addonSync,collectionSync,mockk<LiveTvRepository>(relaxed=true))
    }
}
