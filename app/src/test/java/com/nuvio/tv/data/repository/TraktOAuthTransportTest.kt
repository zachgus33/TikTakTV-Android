package com.nuvio.tv.data.repository

import com.nuvio.tv.data.remote.api.TraktApi
import com.nuvio.tv.data.remote.dto.trakt.*
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test
import retrofit2.Retrofit
import retrofit2.converter.moshi.MoshiConverterFactory

class TraktOAuthTransportTest {
    @Test fun `device refresh and revoke requests use the auth host without requiring a client secret`() = runBlocking {
        val requests = mutableListOf<Pair<String, String>>()
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            val buffer = okio.Buffer();request.body?.writeTo(buffer)
            requests += request.url.toString() to buffer.readUtf8()
            val body = if (request.url.encodedPath == "/oauth/device/code") {
                """{"device_code":"device","user_code":"ABCD","verification_url":"https://auth.trakt.tv/activate","expires_in":600,"interval":5}"""
            } else if (request.url.encodedPath == "/users/settings") """{"user":{"username":"viewer"}}""" else """{"error":"authorization_pending"}"""
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(if (body.contains("authorization_pending")) 400 else 200)
                .message("Fixture").body(body.toResponseBody()).build()
        }.build()
        val api = Retrofit.Builder().baseUrl("https://api.trakt.tv/").client(client)
            .addConverterFactory(MoshiConverterFactory.create(Moshi.Builder().add(KotlinJsonAdapterFactory()).build())).build().create(TraktApi::class.java)
        api.requestDeviceCode(TraktDeviceCodeRequestDto("own-app"))
        api.requestDeviceToken(TraktDeviceTokenRequestDto("device", "own-app"))
        api.refreshToken(TraktRefreshTokenRequestDto("refresh", "own-app", redirectUri = "urn:ietf:wg:oauth:2.0:oob"))
        api.revokeToken(TraktRevokeRequestDto("access", "own-app"))
        api.getUserSettings("Bearer fixture")
        assertEquals(listOf("https://auth.trakt.tv/oauth/device/code", "https://auth.trakt.tv/oauth/device/token",
            "https://auth.trakt.tv/oauth/token", "https://auth.trakt.tv/oauth/revoke", "https://api.trakt.tv/users/settings"), requests.map { it.first })
        assertTrue(requests.take(4).none { it.second.contains("client_secret") })
    }
}
