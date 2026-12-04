package com.nuvio.tv.data.anilist

import android.content.Context
import com.nuvio.tv.core.profile.ProtectedProfilePreferences
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AndroidAniListAuthPersistence @Inject constructor(@ApplicationContext context: Context) : AniListAuthPersistence {
    private val preferences = ProtectedProfilePreferences(context, "anilist_auth", "me.tiktaktv.anilist.credentials.v1")
    override fun read(profileId: Int) = preferences.read(profileId)
    override fun write(profileId: Int, value: String?) = preferences.write(profileId, value)
    override fun clear() = preferences.clear()
}
