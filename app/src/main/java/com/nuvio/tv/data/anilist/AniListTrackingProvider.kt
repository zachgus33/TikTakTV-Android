package com.nuvio.tv.data.anilist

import com.nuvio.tv.core.profile.ProfileManager
import com.nuvio.tv.core.tracking.*
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn

@Singleton
class AniListTrackingProvider @Inject constructor(
    store: AniListAuthStore, profiles: ProfileManager, override val scrobbler: AniListTrackingScrobbler
) : TrackingProvider {
    override val descriptor = TrackingProviderDescriptor(TrackingProviderId.ANILIST, "AniList",
        setOf(TrackingCapability.AUTHENTICATION, TrackingCapability.SCROBBLE, TrackingCapability.WATCHED_WRITE))
    override val isAuthenticated = combine(store.state, profiles.activeProfileId) { account, profile ->
        account.connected && account.profileId == profile
    }.stateIn(CoroutineScope(SupervisorJob() + Dispatchers.IO), SharingStarted.Eagerly, false)
}

@Singleton
class AniListTrackingScrobbler @Inject constructor(
    store: AniListAuthStore, api: AniListApi, resolver: AniListPlaybackResolver
) : TrackingScrobbler {
    override val providerId = TrackingProviderId.ANILIST
    // Resuming near the end still completes an episode. The monotonic list
    // update prevents the duplicate-history problem of sessionless scrobbles.
    override val acceptsSessionlessScrobbles = true
    private val reporter = AniListPlaybackReporter(store, api, resolver)
    override suspend fun scrobble(action: TrackingScrobbleAction, event: TrackingScrobbleEvent) = reporter.report(action, event)
}
