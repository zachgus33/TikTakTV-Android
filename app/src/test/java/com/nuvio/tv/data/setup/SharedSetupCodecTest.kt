package com.nuvio.tv.data.setup

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class SharedSetupCodecTest {
    private val empty = Json.parseToJsonElement("""{"version":3,"features":{"player_settings":{"keep":true}}}""").jsonObject
    @Test fun webAndTvShareOneCompleteDocument() {
        val web = Json.parseToJsonElement("""{"addons":[{"url":"https://addon.test/config/manifest.json","manifest":{"name":"Full addon","id":"one"},"future":{"token":"complete"}}],"torbox":{"apiKey":"shared-key","preferences":{"quality":"4k"}}}""").jsonObject
        val (first, _) = SharedSetupCodec.patch(empty,"owner",web,"web")
        val tv = SharedSetupCodec.read(first,"owner")!!.getValue("setup").jsonObject
        assertEquals(web,tv)
        val live = Json.parseToJsonElement("""{"liveTv":{"channels":[],"xtream":{"password":"provider-key"},"programs":[["guide",[]]]}}""").jsonObject
        val (second, document) = SharedSetupCodec.patch(first,"owner",live,"tv")
        assertEquals(web["addons"],document.getValue("setup").jsonObject["addons"])
        assertFalse(document.getValue("setup").jsonObject.getValue("liveTv").jsonObject.containsKey("programs"))
        assertEquals(empty["features"]!!.jsonObject["player_settings"],second["features"]!!.jsonObject["player_settings"])
    }
    @Test fun friendCodePreservesSelectedFieldsAndUnicode() {
        val setup=Json.parseToJsonElement("""{"addons":[{"url":"https://addon.test/config/manifest.json","manifest":{"id":"one","name":"日本語"}}],"torbox":{"apiKey":"secret"}}""").jsonObject
        val code=SharedSetupCodec.encode(setup,setOf("addons"))
        val decoded=SharedSetupCodec.decode(code)
        assertEquals(setup["addons"],decoded["addons"])
        assertFalse(decoded.containsKey("torbox"))
    }
    @Test fun regularSettingsSaveKeepsFriendSetup() {
        val (remote,_)=SharedSetupCodec.patch(empty,"one",Json.parseToJsonElement("""{"torbox":{"apiKey":"keep"}}""").jsonObject,"r")
        val updated=SharedSetupCodec.preserveFeature(empty,remote)
        assertNotNull(SharedSetupCodec.read(updated,"one"))
        assertThrows(IllegalArgumentException::class.java) { SharedSetupCodec.read(updated,"other") }
    }
    @Test fun regularTvSettingsSaveKeepsWebTrackingAndFutureFeatures() {
        val remote = Json.parseToJsonElement("""{"version":3,"features":{"tiktaktv_tracking":{"connections":{"type":"string","value":"{\"trakt\":{\"access_token\":\"keep\"}}"}},"future_web_feature":{"value":"keep too"},"player_settings":{"keep":false}}}""").jsonObject
        val updated = SharedSetupCodec.preserveFeature(empty,remote).getValue("features").jsonObject
        assertEquals(remote.getValue("features").jsonObject["tiktaktv_tracking"],updated["tiktaktv_tracking"])
        assertEquals(remote.getValue("features").jsonObject["future_web_feature"],updated["future_web_feature"])
        assertEquals(empty.getValue("features").jsonObject["player_settings"],updated["player_settings"])
    }
    @Test fun providerDownloadsAreRebuiltWithoutSharingUnselectedServiceCredentials() {
        val setup=Json.parseToJsonElement("""{"liveTv":{"channels":[{"id":"one","url":"https://tv.test/one"}],"xtream":{"server":"https://tv.test","user":"user","password":"pass"},"nativeSettings":{"playlists":{"t":"str","v":"[]"},"vpn_profiles_v1":{"v":"vpn-key"},"usenet_sources_v1_p1":{"v":"usenet-key"}}}}""").jsonObject
        val result=SharedSetupCodec.portable(setup).getValue("liveTv").jsonObject
        assertEquals(JsonArray(emptyList()),result["channels"])
        assertEquals(setOf("playlists"),result.getValue("nativeSettings").jsonObject.keys)
        assertEquals("pass",result.getValue("xtream").jsonObject.getValue("password").jsonPrimitive.content)
    }

    @Test fun rejectsMalformedAndUnexpectedCodes() {
        listOf("broken","TTTV1.!!!!","TTTV1.e30").forEach { value -> assertThrows(Exception::class.java) { SharedSetupCodec.decode(value) } }
        assertThrows(IllegalArgumentException::class.java) { SharedSetupCodec.portable(Json.parseToJsonElement("""{"credentials":"no"}""").jsonObject) }
    }
}
