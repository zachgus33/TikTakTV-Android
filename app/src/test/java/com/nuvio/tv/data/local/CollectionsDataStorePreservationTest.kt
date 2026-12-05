package com.nuvio.tv.data.local

import android.content.Context
import com.google.gson.JsonParser
import com.nuvio.tv.TestPreferencesStore
import com.nuvio.tv.core.profile.ProfileManager
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class CollectionsDataStorePreservationTest {
    private fun harness(): CollectionsDataStore {
        val store=TestPreferencesStore()
        val factory=mockk<ProfileDataStoreFactory>()
        every {factory.get(1,"collections")} returns store
        val profiles=mockk<ProfileManager>()
        every {profiles.activeProfileId} returns MutableStateFlow(1)
        return CollectionsDataStore(mockk<Context>(relaxed=true),factory,profiles)
    }
    private val records="""[{"id":"original","title":"Discover","viewMode":"FOLLOW_LAYOUT","pinToTop":true,"futureStyle":true,"folders":[{"id":"movies","title":"Movies","sources":[{"provider":"addon","addonId":"a","catalogId":"movies","type":"movie","name":"Full source name","kaptainRowId":"keep","id":"foreign-id"}],"catalogSources":[]}]},{"id":"test","title":"Temporary","folders":[]}]"""
    @Test fun accountImportThenDeletingAnotherCollectionPreservesCompleteOriginalData() = runBlocking {
        val data=harness()
        data.setCollections(data.importFromJson(records),rawJson=records)
        data.removeCollection("test")
        val expected=JsonParser.parseString(records).asJsonArray.apply {remove(1)}
        assertEquals(expected,JsonParser.parseString(data.exportCurrentProfileJson()!!))
    }
    @Test fun fileImportMergeAndNativeRenamePreserveSourceMetadata() = runBlocking {
        val data=harness()
        data.mergeImportedJson(records)
        val first=data.getCurrentCollections().first()
        data.updateCollection(first.copy(title="Renamed"))
        val expected=JsonParser.parseString(records).asJsonArray
        expected[0].asJsonObject.addProperty("title","Renamed")
        assertEquals(expected,JsonParser.parseString(data.exportCurrentProfileJson()!!))
    }
}
