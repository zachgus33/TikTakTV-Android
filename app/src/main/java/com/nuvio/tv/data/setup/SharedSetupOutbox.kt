package com.nuvio.tv.data.setup

import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.nuvio.tv.core.auth.AuthManager
import com.nuvio.tv.core.profile.ProfileManager
import com.nuvio.tv.data.local.ProfileDataStoreFactory
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** Local edits enter the same durable outbox as a Friend Code import. The
 * setup service flushes it without introducing a dependency cycle in sync services. */
@Singleton
class SharedSetupOutbox @Inject constructor(
    private val auth: AuthManager,
    private val profiles: ProfileManager,
    private val factory: ProfileDataStoreFactory
) {
    companion object {
        const val FEATURE = "tiktaktv_setup_state"
        val PATCH = stringPreferencesKey("pending_patch")
        val OWNER = stringPreferencesKey("pending_owner")
    }
    suspend fun queue(profileId: Int, patch: JsonObject) {
        val session=auth.currentUserId ?: return
        val owner=auth.getEffectiveUserId(fallbackToOwnIdOnFailure=false) ?: error("Account sync owner is unavailable.")
        check(auth.currentUserId==session && profiles.activeProfileId.value==profileId) { "Account or profile changed." }
        val validated=SharedSetupCodec.portable(patch)
        factory.get(profileId,FEATURE).edit { prefs ->
            val prior=prefs[PATCH]?.takeIf { prefs[OWNER]==owner }?.let { Json.parseToJsonElement(it) as? JsonObject }
                ?: JsonObject(emptyMap())
            prefs[PATCH]=JsonObject(prior+validated).toString()
            prefs[OWNER]=owner
        }
    }
}
