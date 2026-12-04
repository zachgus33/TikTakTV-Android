package com.nuvio.tv.data.setup

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

/** One automatic owner for Live TV setup: a Friend Code account document takes
 * precedence over the upstream fork's independent cloud backup service. */
@Singleton
class SharedSetupAuthority @Inject constructor() {
    data class State(val sessionId: String? = null, val profileId: Int = 0,
        val checked: Boolean = false, val hasLiveTv: Boolean = false)
    private val mutableState = MutableStateFlow(State())
    val state = mutableState.asStateFlow()

    fun loading(sessionId: String, profileId: Int) { mutableState.value = State(sessionId, profileId) }
    fun signedOut() { mutableState.value = State() }
    fun matches(sessionId: String, profileId: Int): Boolean = state.value.let { it.sessionId == sessionId && it.profileId == profileId }
    fun checked(sessionId: String, profileId: Int, hasLiveTv: Boolean) {
        if (matches(sessionId, profileId)) mutableState.value = State(sessionId, profileId, true, hasLiveTv)
    }
    fun allowsLegacy(sessionId: String): Boolean = state.value.let { it.sessionId == sessionId && it.checked && !it.hasLiveTv }
}
