package com.nuvio.tv.data.setup

import androidx.datastore.preferences.core.edit
import com.nuvio.tv.TestPreferencesStore
import com.nuvio.tv.core.auth.AuthManager
import com.nuvio.tv.core.profile.ProfileManager
import com.nuvio.tv.data.local.ProfileDataStoreFactory
import io.mockk.*
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class SharedSetupOutboxTest {
    @Test fun collectionDeletionQueuesAnExplicitEmptyListWithoutLosingOtherSelectedSetup() = runBlocking {
        val store=TestPreferencesStore()
        val auth=mockk<AuthManager>()
        every {auth.currentUserId} returns "linked-tv"
        coEvery {auth.getEffectiveUserId(fallbackToOwnIdOnFailure=false)} returns "owner"
        val profiles=mockk<ProfileManager>()
        every {profiles.activeProfileId} returns MutableStateFlow(1)
        val factory=mockk<ProfileDataStoreFactory>()
        every {factory.get(1,SharedSetupOutbox.FEATURE)} returns store
        store.edit {
            it[SharedSetupOutbox.OWNER]="owner"
            it[SharedSetupOutbox.PATCH]="""{"torbox":{"apiKey":"keep"}}"""
        }
        SharedSetupOutbox(auth,profiles,factory).queue(1,buildJsonObject {put("collections",JsonArray(emptyList()))})
        val saved=store.data.first()
        assertEquals("owner",saved[SharedSetupOutbox.OWNER])
        val patch=Json.parseToJsonElement(saved[SharedSetupOutbox.PATCH]!!).jsonObject
        assertEquals("keep",patch.getValue("torbox").jsonObject.getValue("apiKey").jsonPrimitive.content)
        assertEquals(JsonArray(emptyList()),patch["collections"])
    }
}
