package com.nuvio.tv.data.local

import com.google.gson.JsonParser
import org.junit.Assert.*
import org.junit.Test

class CollectionJsonPreserverTest {
    private fun json(value: String) = JsonParser.parseString(value)
    private val full = """[{"id":"one","title":"Discover","viewMode":"FOLLOW_LAYOUT","futureStyle":true,"folders":[{"id":"folder","title":"Movies","sources":[{"id":"foreign-row","provider":"addon","addonId":"a","catalogId":"movies","type":"movie","name":"Personal row","kaptainRowId":"keep","genre":"Drama"}]}]},{"id":"remove","title":"Test","folders":[]}]"""
    private val projected = """[{"id":"one","title":"Discover","viewMode":"TABBED_GRID","pinToTop":false,"folders":[{"id":"folder","title":"Movies","sources":[{"provider":"addon","addonId":"a","catalogId":"movies","type":"movie","genre":"Drama"}]}]},{"id":"remove","title":"Test","folders":[]}]"""

    @Test fun deletingAnotherCollectionKeepsCompleteUntouchedRecords() {
        val after=json(projected).asJsonArray.apply { remove(1) }
        val expected=json(full).asJsonArray.apply { remove(1) }
        assertEquals(expected,json(CollectionJsonPreserver.edit(full,projected,after.toString())))
    }
    @Test fun editingAFolderTitleKeepsForeignSourceIdsNamesAndUnrecognizedStyles() {
        val after=json(projected).asJsonArray
        after[0].asJsonObject["folders"].asJsonArray[0].asJsonObject.addProperty("title","Renamed")
        val expected=json(full).asJsonArray
        expected[0].asJsonObject["folders"].asJsonArray[0].asJsonObject.addProperty("title","Renamed")
        assertEquals(expected,json(CollectionJsonPreserver.edit(full,projected,after.toString())))
    }
    @Test fun editingASourceFilterKeepsItsFullImportedData() {
        val after=json(projected).asJsonArray
        after[0].asJsonObject["folders"].asJsonArray[0].asJsonObject["sources"].asJsonArray[0].asJsonObject.addProperty("genre","Comedy")
        val expected=json(full).asJsonArray
        expected[0].asJsonObject["folders"].asJsonArray[0].asJsonObject["sources"].asJsonArray[0].asJsonObject.addProperty("genre","Comedy")
        assertEquals(expected,json(CollectionJsonPreserver.edit(full,projected,after.toString())))
    }
    @Test fun clearingAKnownOptionalFieldDoesNotRestoreItsOldValue() {
        val raw="""[{"id":"one","title":"A","backdropImageUrl":"https://art.invalid/old","future":true,"folders":[]}]"""
        val before="""[{"id":"one","title":"A","backdropImageUrl":"https://art.invalid/old","folders":[]}]"""
        val after="""[{"id":"one","title":"A","folders":[]}]"""
        val saved=json(CollectionJsonPreserver.edit(raw,before,after)).asJsonArray[0].asJsonObject
        assertFalse(saved.has("backdropImageUrl"));assertTrue(saved["future"].asBoolean)
    }
    @Test fun reorderingAndDeletingSourcesDoesNotReassignForeignMetadata() {
        val raw="""[{"id":"one","title":"A","folders":[{"id":"f","title":"F","sources":[{"provider":"addon","addonId":"a","type":"movie","catalogId":"first","name":"First"},{"provider":"addon","addonId":"a","type":"movie","catalogId":"second","name":"Second"},{"provider":"future","opaque":true}]}]}]"""
        val before="""[{"id":"one","title":"A","folders":[{"id":"f","title":"F","sources":[{"provider":"addon","addonId":"a","type":"movie","catalogId":"first"},{"provider":"addon","addonId":"a","type":"movie","catalogId":"second"}]}]}]"""
        val after=json(before).asJsonArray
        after[0].asJsonObject["folders"].asJsonArray[0].asJsonObject["sources"].asJsonArray.remove(0)
        val sources=json(CollectionJsonPreserver.edit(raw,before,after.toString())).asJsonArray[0].asJsonObject["folders"].asJsonArray[0].asJsonObject["sources"].asJsonArray
        assertEquals(2,sources.size());assertEquals("Second",sources[0].asJsonObject["name"].asString);assertTrue(sources[1].asJsonObject["opaque"].asBoolean)
    }
    @Test fun importsReplaceOnlyMatchingIdsAndRetainFullIncomingRecords() {
        val incoming="""[{"id":"one","title":"Updated","folders":[],"future":[1,2]}]"""
        val expected=json(full).asJsonArray.apply { set(0,json(incoming).asJsonArray[0]) }
        assertEquals(expected,json(CollectionJsonPreserver.importRows(full,incoming)))
        assertEquals(json(incoming),json(CollectionJsonPreserver.importRows(null,incoming)))
    }
}
