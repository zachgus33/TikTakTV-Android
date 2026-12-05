package com.nuvio.tv.data.setup

import kotlinx.serialization.json.*
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.encodeUtf8

/** Wire format shared with the website, including unknown fields within a selected category. */
object SharedSetupCodec {
    const val FEATURE = "tiktaktv_shared_setup"
    const val KEY = "document"
    const val PLATFORM = "tv"
    private const val PREFIX = "TTTV1."
    private const val MAX_BYTES = 8 * 1024 * 1024
    val sections = setOf("addons", "collections", "torbox", "liveTv")

    fun portable(input: JsonObject): JsonObject {
        require(input.keys.all { it in sections }) { "Unknown setup category." }
        val live = input["liveTv"] as? JsonObject
        val result = if (live == null) input else {
            val fields = live.filterKeys { it !in setOf("programs", "guideUpdatedAt", "guideSchema") }.toMutableMap()
            if (live["xtream"] is JsonObject || (live["playlistUrl"] as? JsonPrimitive)?.contentOrNull?.isNotBlank() == true) {
                fields["channels"] = JsonArray(emptyList()); fields["hydrateFromSources"] = JsonPrimitive(true)
            }
            (live["nativeSettings"] as? JsonObject)?.let { settings ->
                fields["nativeSettings"] = JsonObject(settings.filterKeys { key ->
                    key !in setOf("vpn_profiles_v1","device_settings_v1") &&
                        (key.startsWith("tv_setting_v1_multiview_") || listOf("usenet_","tv_setting_v1_","mobile_setting_v1_","seek_thumbs_","subtitle_sync_").none { key.startsWith(it) })
                })
            }
            JsonObject(input + ("liveTv" to JsonObject(fields)))
        }
        require(result.toString().toByteArray(Charsets.UTF_8).size <= MAX_BYTES) { "Shared setup exceeds the size limit." }
        return result
    }

    fun decode(code: String): JsonObject {
        val trimmed = code.trim()
        require(trimmed.startsWith(PREFIX) && trimmed.length <= PREFIX.length + (MAX_BYTES * 4 + 2) / 3) { "Invalid Friend Code." }
        val raw = trimmed.removePrefix(PREFIX)
        require(raw.matches(Regex("[A-Za-z0-9_-]+"))) { "Invalid Friend Code." }
        val bytes = raw.decodeBase64() ?: error("Invalid Friend Code.")
        val text = Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes.toByteArray())).toString()
        val value = Json.parseToJsonElement(text).jsonObject
        require(value.isNotEmpty()) { "Empty Friend Code." }
        portable(value) // Validate the size and category list without discarding the original data.
        return value
    }

    fun encode(setup: JsonObject, selected: Set<String>): String {
        val data = portable(JsonObject(setup.filterKeys { it in selected && it in sections }))
        require(data.isNotEmpty()) { "Choose a category with setup data." }
        return PREFIX + data.toString().encodeUtf8().base64Url().trimEnd('=')
    }

    fun read(blob: JsonObject, owner: String): JsonObject? {
        val features = blob["features"] as? JsonObject ?: return null
        val feature = features[FEATURE] as? JsonObject ?: return null
        val entry = feature[KEY] as? JsonObject ?: return null
        if (entry["type"]?.jsonPrimitive?.content != "string") return null
        val raw = entry["value"]?.jsonPrimitive?.content ?: return null
        val document = Json.parseToJsonElement(raw).jsonObject
        require(document["version"]?.jsonPrimitive?.intOrNull == 1 &&
            document["ownerId"]?.jsonPrimitive?.content == owner &&
            document["revision"]?.jsonPrimitive?.contentOrNull != null) { "Saved setup belongs to a different account or version." }
        portable(document.getValue("setup").jsonObject)
        return document
    }

    fun patch(blob: JsonObject, owner: String, patch: JsonObject, revision: String): Pair<JsonObject, JsonObject> {
        val current = read(blob, owner)?.get("setup") as? JsonObject ?: JsonObject(emptyMap())
        val document = buildJsonObject {
            put("version", 1); put("ownerId", owner); put("revision", revision)
            put("setup", JsonObject(current + portable(patch)))
        }
        val features = blob["features"] as? JsonObject ?: JsonObject(emptyMap())
        val feature = features[FEATURE] as? JsonObject ?: JsonObject(emptyMap())
        val entry = buildJsonObject { put("type", "string"); put("value", document.toString()) }
        val next = JsonObject(blob + ("features" to JsonObject(features + (FEATURE to JsonObject(feature + (KEY to entry))))))
        return next to document
    }

    /** Native exports only know their own stores. Retain features owned by web
     * clients (including tracking accounts), and the shared setup authority. */
    fun preserveFeature(local: JsonObject, remote: JsonObject?): JsonObject {
        val remoteFeatures = remote?.get("features") as? JsonObject ?: return local
        val features = local["features"] as? JsonObject ?: JsonObject(emptyMap())
        val merged = remoteFeatures + features
        val preserved = remoteFeatures[FEATURE]?.let { merged + (FEATURE to it) } ?: merged
        return JsonObject(local + ("features" to JsonObject(preserved)))
    }
}
