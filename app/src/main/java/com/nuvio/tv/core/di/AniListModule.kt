package com.nuvio.tv.core.di

import com.nuvio.tv.core.profile.ProfileScopedCredentialStore
import com.nuvio.tv.core.tracking.TrackingProvider
import com.nuvio.tv.data.anilist.*
import com.nuvio.tv.data.local.ProfileDataStore
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

@Module
@InstallIn(SingletonComponent::class)
object AniListModule {
    @Provides @Singleton
    fun authStore(persistence: AndroidAniListAuthPersistence, profiles: ProfileDataStore): AniListAuthStore =
        AniListAuthStore(persistence).also { store ->
            CoroutineScope(SupervisorJob() + Dispatchers.IO).launch { profiles.activeProfileId.collect { store.selectProfile(it) } }
        }
    @Provides @Singleton fun api(api: OkHttpAniListApi): AniListApi = api
    @Provides @Singleton fun resolver(resolver: MappedAniListPlaybackResolver): AniListPlaybackResolver = resolver
    @Provides @IntoSet fun provider(provider: AniListTrackingProvider): TrackingProvider = provider
    @Provides @IntoSet fun credentials(store: AniListAuthStore): ProfileScopedCredentialStore = store
}
