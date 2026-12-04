package com.nuvio.tv.ui.screens.settings

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.nuvio.tv.core.server.DeviceIpAddress
import com.nuvio.tv.data.anilist.AniListPhoneServer
import com.nuvio.tv.data.anilist.AniListRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@HiltViewModel
class AniListSettingsViewModel @Inject constructor(
    val repository: AniListRepository, @ApplicationContext private val context: Context
) : ViewModel() {
    val state = repository.state
    val busy = MutableStateFlow(false)
    val message = MutableStateFlow("")
    val phoneUrl = MutableStateFlow<String?>(null)
    private var phoneServer: AniListPhoneServer? = null
    private var phoneTimer: kotlinx.coroutines.Job? = null

    init {
        viewModelScope.launch {
            var profileId = state.value.profileId
            state.collect { account ->
                if (account.profileId != profileId) { stopPhone();message.value = "";busy.value = false }
                profileId = account.profileId
                if (account.connected && phoneServer != null) {
                    delay(1000);stopPhone()
                }
            }
        }
    }
    fun beginBrowser(): String? = try {
        stopPhone();repository.begin()
    } catch (_: Exception) { message.value = "AniList TV sign-in is not configured. Use an access token instead.";null }

    fun browserUnavailable() { repository.store.cancel();message.value = "No browser is available. Use Connect from phone or paste an access token." }

    fun connectToken(token: String) {
        stopPhone();repository.store.cancel()
        val expected = repository.store.scope()
        busy.value = true;message.value = "Verifying AniList account…"
        viewModelScope.launch {
            try {
                if (repository.connectToken(token, expected)) message.value = "AniList connected."
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { if (repository.store.isCurrent(expected)) message.value = "AniList could not verify this token. Paste the complete, unexpired token and try again." }
            finally { busy.value = false }
        }
    }
    fun startPhone() {
        stopPhone();repository.store.cancel()
        val pin = repository.pinUrl ?: run { message.value = "AniList PIN registration is not configured. Paste an access token instead.";return }
        val expected = repository.store.scope()
        viewModelScope.launch {
            val ip = withContext(Dispatchers.IO) { runCatching { DeviceIpAddress.get(context) }.getOrNull() }
            if (!repository.store.isCurrent(expected)) return@launch
            if (ip == null) { message.value = "Connect the TV and phone to the same network and try again.";return@launch }
            try {
                val server = AniListPhoneServer(pin) { token ->
                    val accepted = repository.connectToken(token, expected)
                    if (accepted) message.value = "AniList connected."
                    accepted
                }
                withContext(Dispatchers.IO) { server.start(10000, false) }
                if (!repository.store.isCurrent(expected)) { server.stop();return@launch }
                phoneServer = server
                phoneUrl.value = "http://$ip:${server.listeningPort}/#${server.capability}"
                phoneTimer = viewModelScope.launch { delay(15 * 60000L);stopPhone();message.value = "Phone setup expired. Start again for a new link." }
            } catch (_: Exception) { message.value = "Phone setup could not start. Check the network and try again." }
        }
    }
    fun stopPhone() {
        phoneTimer?.cancel();phoneTimer = null
        phoneServer?.stop();phoneServer = null;phoneUrl.value = null
    }
    fun disconnect() { stopPhone();repository.store.disconnect();message.value = "AniList disconnected from this profile." }
    fun setReporting(enabled: Boolean) { repository.store.setReporting(enabled) }
    fun leave() { stopPhone();repository.store.cancel() }
    override fun onCleared() { stopPhone();super.onCleared() }
}
