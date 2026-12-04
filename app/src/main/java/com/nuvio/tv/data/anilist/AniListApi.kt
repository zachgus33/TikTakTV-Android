package com.nuvio.tv.data.anilist

import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import javax.inject.Inject
import javax.inject.Singleton

interface AniListApi {
    suspend fun query(token: String, query: String, variables: JsonObject = buildJsonObject {}): JsonObject
}
@Singleton
class OkHttpAniListApi @Inject constructor(client: OkHttpClient) : AniListApi {
    private val client = client.newBuilder().followRedirects(false).followSslRedirects(false)
        .callTimeout(20, java.util.concurrent.TimeUnit.SECONDS).build()
    override suspend fun query(token: String, query: String, variables: JsonObject): JsonObject = withContext(Dispatchers.IO) {
        val body = buildJsonObject { put("query", query);put("variables", variables) }.toString()
        val request = Request.Builder().url("https://graphql.anilist.co")
            .header("Authorization", "Bearer $token").header("Cache-Control", "no-store")
            .post(body.toRequestBody("application/json".toMediaType())).build()
        suspendCancellableCoroutine { continuation ->
            val call = client.newCall(request)
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (continuation.isActive) continuation.resumeWithException(IOException("AniList could not be reached."))
                }
                override fun onResponse(call: Call, response: Response) {
                    response.use {
                        try {
                            if (!response.isSuccessful) throw IOException("AniList request failed (HTTP ${response.code}).")
                            val source = response.body?.source() ?: throw IOException("AniList returned no data.")
                            val buffer = okio.Buffer()
                            while (true) {
                                val read = source.read(buffer, 8192)
                                if (read == -1L) break
                                if (buffer.size > 2 * 1024 * 1024) throw IOException("AniList response was too large.")
                            }
                            val result = Json.parseToJsonElement(buffer.readUtf8()).jsonObject
                            if (result["errors"]?.jsonArray?.isNotEmpty() == true) throw IOException("AniList could not complete this request.")
                            val data = result["data"]?.jsonObject ?: throw IOException("AniList returned no account data.")
                            if (continuation.isActive) continuation.resume(data)
                        } catch (_: Exception) {
                            if (continuation.isActive) continuation.resumeWithException(IOException("AniList could not complete this request (HTTP ${response.code})."))
                        }
                    }
                }
            })
        }
    }
}
