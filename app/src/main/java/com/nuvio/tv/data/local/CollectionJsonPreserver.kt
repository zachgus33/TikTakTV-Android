package com.nuvio.tv.data.local

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonParser

/** Apply native model edits to the full imported records. Unknown source
 * metadata and web-only styles survive edits to a different field or row. */
internal object CollectionJsonPreserver {
    fun edit(raw: String?, before: String, after: String): String =
        change(raw?.let(JsonParser::parseString), JsonParser.parseString(before),
            JsonParser.parseString(after), "collections")?.toString() ?: "[]"

    private fun change(raw: JsonElement?, before: JsonElement?, after: JsonElement?, field: String): JsonElement? {
        // An absent raw field may have a native default. Do not materialize that
        // default (or replace an unknown enum) when the user did not edit it.
        if (before == after) return raw?.deepCopy()
        if (after == null) return null
        if (before == null || raw == null) return after.deepCopy()
        if (before.isJsonObject && after.isJsonObject && raw.isJsonObject) {
            val result = raw.deepCopy().asJsonObject
            val old = before.asJsonObject
            val next = after.asJsonObject
            (old.keySet() + next.keySet()).forEach { key ->
                val original = raw.asJsonObject.get(key) ?: if (key == "sources") raw.asJsonObject.get("catalogSources") else null
                val value = change(original, old.get(key), next.get(key), key)
                if (value == null) result.remove(key) else result.add(key, value)
            }
            return result
        }
        if (before.isJsonArray && after.isJsonArray && raw.isJsonArray) {
            val old = before.asJsonArray.toList()
            val originals = raw.asJsonArray.toList()
            val next = after.asJsonArray.toList()
            val rawMatches = match(originals, old, field)
            val previousMatches = match(old, next, field)
            val result = JsonArray()
            next.forEachIndexed { index, value ->
                val oldIndex = previousMatches[index]
                val rawIndex = oldIndex?.let { rawMatches[it] }
                result.add(change(rawIndex?.let { originals[it] }, oldIndex?.let { old[it] }, value, field))
            }
            // A native editor cannot remove a source it cannot represent.
            if (field == "sources" || field == "catalogSources") {
                originals.forEachIndexed { index, value ->
                    if (index !in rawMatches.filterNotNull()) result.add(value.deepCopy())
                }
            }
            return result
        }
        return after.deepCopy()
    }

    private fun match(available: List<JsonElement>, wanted: List<JsonElement>, field: String): List<Int?> {
        val used = mutableSetOf<Int>()
        return wanted.map { value ->
            val key = identity(value, field)
            val candidates = available.indices.filter { it !in used }
            val index = candidates.firstOrNull { available[it] == value }
                ?: candidates.firstOrNull { key != null && identity(available[it], field) == key && agrees(available[it], value) }
                ?: candidates.firstOrNull { key != null && identity(available[it], field) == key }
            if (index != null) used.add(index)
            index
        }
    }

    private fun identity(value: JsonElement, field: String): String? {
        if (!value.isJsonObject) return null
        val row = value.asJsonObject
        fun text(key: String) = row.get(key)?.takeUnless { it.isJsonNull }?.asString.orEmpty()
        if (field != "sources" && field != "catalogSources") return text("id").takeIf(String::isNotBlank)?.let { "id:$it" }
        // Source records have foreign row IDs that are absent from native
        // models. Match their provider identity before considering row IDs.
        if (text("addonId").isNotBlank()) return listOf(text("provider").ifBlank { "addon" }, text("addonId"), text("type"), text("catalogId")).joinToString("\u0000")
        if (text("traktListId").isNotBlank()) return listOf("trakt", text("traktListId"), text("mediaType")).joinToString("\u0000")
        if (text("tmdbSourceType").isNotBlank()) return listOf("tmdb", text("tmdbSourceType"), text("tmdbId"), text("mediaType")).joinToString("\u0000")
        return text("id").takeIf(String::isNotBlank)?.let { "id:$it" }
    }

    private fun agrees(raw: JsonElement, projected: JsonElement): Boolean {
        if (!raw.isJsonObject || !projected.isJsonObject) return raw == projected
        return projected.asJsonObject.entrySet().all { (key, value) ->
            val original = raw.asJsonObject.get(key)
            original == null || agrees(original, value)
        }
    }

    fun importRows(current: String?, incoming: String): String {
        val rows = linkedMapOf<String, JsonElement>()
        fun add(json: String) {
            JsonParser.parseString(json).asJsonArray.forEach { value ->
                val row = value.asJsonObject
                val id = row.get("id")?.asString
                require(!id.isNullOrBlank() && row.get("title")?.isJsonPrimitive == true && row.get("folders")?.isJsonArray == true) { "Invalid collection record." }
                rows[id] = value
            }
        }
        current?.let(::add)
        add(incoming)
        return JsonArray().apply { rows.values.forEach { value -> this.add(value) } }.toString()
    }
}
