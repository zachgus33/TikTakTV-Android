package com.nuvio.tv.data.anilist

import fi.iki.elonen.NanoHTTPD
import java.security.MessageDigest
import java.security.SecureRandom
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Only runs while the TV shows its QR. The capability never carries an AniList token. */
class AniListPhoneServer(private val pinUrl: String, private val now: () -> Long = System::currentTimeMillis,
    private val onToken: suspend (String) -> Boolean) : NanoHTTPD(0) {
    val capability = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
    private val expiresAt = now() + 15 * 60000

    override fun serve(session: IHTTPSession): Response {
        if (now() >= expiresAt) return reply(Response.Status.FORBIDDEN, "This setup link expired. Start again on the TV.")
        if (session.method == Method.GET && session.uri == "/") return newFixedLengthResponse(Response.Status.OK, "text/html; charset=utf-8", page())
            .apply { addHeader("Cache-Control", "no-store");addHeader("Referrer-Policy", "no-referrer");addHeader("X-Frame-Options", "DENY") }
        if (session.method != Method.POST || session.uri != "/connect") return reply(Response.Status.NOT_FOUND, "Not found")
        val given = session.headers["x-tiktaktv-setup"].orEmpty()
        val origin = session.headers["origin"]
        if (!MessageDigest.isEqual(given.toByteArray(), capability.toByteArray()) ||
            origin != "http://${session.headers["host"]}" || !session.headers["content-type"].orEmpty().startsWith("application/json")) {
            return reply(Response.Status.FORBIDDEN, "This setup link is invalid.")
        }
        val length = session.headers["content-length"]?.toLongOrNull()
        if (length == null || length !in 1..32768) return reply(Response.Status.BAD_REQUEST, "Invalid request size.")
        return try {
            val files = mutableMapOf<String, String>();session.parseBody(files)
            val value = Json.parseToJsonElement(files["postData"].orEmpty()).jsonObject["token"]?.jsonPrimitive?.content.orEmpty()
            if (value.length > 16384 || value.isBlank()) return reply(Response.Status.BAD_REQUEST, "Paste the complete AniList token.")
            if (runBlocking { onToken(value) }) reply(Response.Status.OK, "Connected. You can return to your TV.")
            else reply(Response.Status.FORBIDDEN, "Setup was cancelled or the TV profile changed. Start again on the TV.")
        } catch (_: Exception) { reply(Response.Status.BAD_REQUEST, "AniList could not verify this token. Copy the complete token and try again.") }
    }
    private fun reply(status: Response.Status, message: String) = newFixedLengthResponse(status, MIME_PLAINTEXT, message)
        .apply { addHeader("Cache-Control", "no-store");closeConnection(true) }

    private fun page(): String {
        val link = pinUrl.replace("&", "&amp;").replace("\"", "&quot;")
        return """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>TikTakTV · AniList</title>
<style>body{font:16px system-ui;background:#101216;color:#eef2f8;margin:24px auto;padding:20px;max-width:480px}p{line-height:1.6}input,button,a{font:inherit;background:#222a36;color:inherit;border:1px solid #536277;border-radius:9px;padding:12px;box-sizing:border-box}input,button{width:100%;margin-top:12px}a{display:inline-block}</style>
<h1>Connect AniList to your TV</h1><p>Keep this tab open. Approve TikTakTV on AniList, copy the access token shown there, then return here and paste it.</p>
<a href="$link" target="_blank" rel="noreferrer">Open AniList</a>
<form><input id="token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="AniList access token" aria-label="AniList access token" required><button>Connect to TV</button></form><p id="status" role="status"></p>
<script>
const capability=location.hash.slice(1);const status=document.getElementById('status');
document.querySelector('form').onsubmit=async event=>{event.preventDefault();const button=document.querySelector('button');button.disabled=true;status.textContent='Verifying with AniList…';
try{const response=await fetch('/connect',{method:'POST',headers:{'Content-Type':'application/json','X-TikTakTV-Setup':capability},body:JSON.stringify({token:document.getElementById('token').value.trim()})});status.textContent=await response.text();if(response.ok){document.getElementById('token').value='';document.querySelector('form').hidden=true;history.replaceState(null,'','/');}}
catch{status.textContent='The TV could not be reached. Keep its AniList setup screen open and try again.';}finally{button.disabled=false;}};
</script></html>"""
    }
}
