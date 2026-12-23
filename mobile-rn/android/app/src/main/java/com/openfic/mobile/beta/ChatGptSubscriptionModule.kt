package com.openfic.mobile.beta

import android.content.Intent
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import okhttp3.Call
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.math.BigInteger
import java.net.InetAddress
import java.net.ServerSocket
import java.security.KeyFactory
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.RSAPublicKeySpec
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

class ChatGptSubscriptionModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "OpenFicMChatGptSubscription"

  private val issuer = "https://auth.openai.com"
  private val resource = "https://api.openai.com/v1"
  private val worker = Executors.newCachedThreadPool()
  private val lock = Any()
  private var listener: ServerSocket? = null
  private val calls = mutableMapOf<String, Pair<String, Call>>()
  private val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
    .retryOnConnectionFailure(false).readTimeout(120, TimeUnit.SECONDS).build()
  private val authHttp = http.newBuilder().callTimeout(15, TimeUnit.SECONDS).build()

  private class Failure(message: String) : Exception(message)

  private fun run(promise: Promise, block: () -> Any?) {
    worker.execute {
      try { promise.resolve(block()) }
      catch (error: Failure) { promise.reject("CHATGPT_SUBSCRIPTION", error.message) }
      catch (_: Exception) { promise.reject("CHATGPT_SUBSCRIPTION", "ChatGPT 操作失败或已取消，请重试。") }
    }
  }

  private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
  private fun decode(text: String) = Base64.decode(text, Base64.URL_SAFE or Base64.NO_WRAP)
  private fun random() = encode(ByteArray(32).also(SecureRandom()::nextBytes))
  private fun credentialFile(ref: String): AtomicFile {
    require(UUID.fromString(ref).toString() == ref)
    return AtomicFile(File(context.noBackupFilesDir, "chatgpt-$ref"))
  }

  private fun key(): java.security.Key {
    val alias = "openficm.chatgpt.subscription"
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    return store.getKey(alias, null) ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
      generateKey()
    }
  }

  private fun load(ref: String): JSONObject? {
    val data = try { credentialFile(ref).readFully() } catch (_: java.io.FileNotFoundException) { return null }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, 12)))
    cipher.updateAAD(ref.toByteArray())
    return JSONObject(cipher.doFinal(data.copyOfRange(12, data.size)).toString(Charsets.UTF_8))
  }

  private fun save(ref: String, record: JSONObject) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    cipher.updateAAD(ref.toByteArray())
    val data = cipher.iv + cipher.doFinal(record.toString().toByteArray())
    val file = credentialFile(ref)
    val output = file.startWrite()
    try { output.write(data); file.finishWrite(output) }
    catch (error: Exception) { file.failWrite(output); throw error }
  }

  private fun hostId(): String {
    val file = AtomicFile(File(context.noBackupFilesDir, "chatgpt-host"))
    try { return file.readFully().toString(Charsets.UTF_8) } catch (_: java.io.FileNotFoundException) {}
    val value = "urn:uuid:${UUID.randomUUID()}"
    val output = file.startWrite()
    try { output.write(value.toByteArray()); file.finishWrite(output) }
    catch (error: Exception) { file.failWrite(output); throw error }
    return value
  }

  private fun post(url: String, fields: Map<String, String>): Request {
    val form = FormBody.Builder()
    fields.forEach { (name, value) -> form.add(name, value) }
    return Request.Builder().url(url).post(form.build()).build()
  }

  private fun json(request: Request): JSONObject = authHttp.newCall(request).execute().use { response ->
    if (!response.isSuccessful) throw httpFailure(response.code)
    JSONObject(requireNotNull(response.body).string())
  }

  private fun httpFailure(code: Int) = Failure(when (code) {
    401, 403 -> "ChatGPT 授权无效或没有套餐权限，请重新授权并检查工作区权限。"
    429 -> "ChatGPT 套餐额度或请求频率受限，请稍后重试。"
    else -> "OpenAI 请求失败（HTTP $code）。"
  })

  private fun grant(fields: Map<String, String>): JSONObject = json(
    post("$issuer/api/accounts/oauth/token", fields + ("resource" to resource))
  )

  private fun mergeTokens(record: JSONObject, tokens: JSONObject) {
    val scope = tokens.optString("scope", record.optString("scope"))
    require(scope.split(Regex("\\s+")).containsAll(listOf("resource.invoke", "chatgpt.tokens.use.direct"))) {
      "Missing plan permission"
    }
    val expiresIn = tokens.getLong("expires_in")
    val access = tokens.getString("access_token")
    val refresh = tokens.optString("refresh_token", record.optString("refresh_token"))
    require(expiresIn > 0 && access.isNotBlank() && refresh.isNotBlank())
    require(tokens.getString("token_type").equals("Bearer", ignoreCase = true))
    record.put("scope", scope).put("access_token", access).put("refresh_token", refresh)
      .put("expires_at", System.currentTimeMillis() + TimeUnit.SECONDS.toMillis(expiresIn))
  }

  private fun identity(token: String, client: String, nonce: String): JSONObject {
    val parts = token.split('.')
    require(parts.size == 3)
    val header = JSONObject(decode(parts[0]).toString(Charsets.UTF_8))
    require(header.getString("alg") == "RS256")
    val keys = json(Request.Builder().url("$issuer/.well-known/jwks.json").build()).getJSONArray("keys")
    val matching = (0 until keys.length()).map(keys::getJSONObject).filter { it.optString("kid") == header.getString("kid") }
    val jwk = matching.single()
    require(jwk.getString("kty") == "RSA" && jwk.optString("use", "sig") == "sig" && jwk.optString("alg", "RS256") == "RS256")
    val modulus = BigInteger(1, decode(jwk.getString("n")))
    require(modulus.bitLength() >= 2048)
    val publicKey = KeyFactory.getInstance("RSA").generatePublic(RSAPublicKeySpec(modulus, BigInteger(1, decode(jwk.getString("e")))))
    val signature = Signature.getInstance("SHA256withRSA")
    signature.initVerify(publicKey)
    signature.update("${parts[0]}.${parts[1]}".toByteArray())
    require(signature.verify(decode(parts[2])))
    val claims = JSONObject(decode(parts[1]).toString(Charsets.UTF_8))
    val aud = claims.get("aud")
    require(aud == client || (aud is JSONArray && (0 until aud.length()).any { aud.getString(it) == client }
      && (aud.length() == 1 || claims.optString("azp") == client)))
    require(claims.optString("azp", client) == client && claims.getString("iss") == issuer &&
      claims.getLong("exp") > System.currentTimeMillis() / 1000 &&
      claims.getString("nonce") == nonce && claims.getString("sub").isNotBlank())
    return claims
  }

  private fun callback(server: ServerSocket, state: String): Uri {
    val deadline = android.os.SystemClock.elapsedRealtime() + 180_000
    while (true) {
      val remaining = deadline - android.os.SystemClock.elapsedRealtime()
      if (remaining <= 0) throw Failure("ChatGPT 授权已超时。")
      server.soTimeout = remaining.toInt()
      server.accept().use { socket ->
        socket.soTimeout = 2000
        val line = try {
          val input = socket.getInputStream()
          val buffer = java.io.ByteArrayOutputStream()
          while (buffer.size() < 16384) {
            val byte = input.read()
            if (byte < 0 || byte == 10) break
            buffer.write(byte)
          }
          buffer.toString("UTF-8").trimEnd('\r')
        } catch (_: java.io.IOException) { "" }
        val parts = line.split(' ')
        val uri = if (parts.size == 3 && parts[0] == "GET" && parts[1].startsWith("/auth/callback?"))
          Uri.parse("http://127.0.0.1:${server.localPort}${parts[1]}") else null
        val valid = uri != null && uri.getQueryParameters("state") == listOf(state) && uri.fragment == null
        val status = if (valid) "200 OK" else "400 Bad Request"
        val body = if (valid) "Return to OpenFicM to view the sign-in result." else "Invalid callback."
        try {
          socket.getOutputStream().write("HTTP/1.1 $status\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n$body".toByteArray())
        } catch (_: java.io.IOException) {}
        if (valid) return requireNotNull(uri)
      }
    }
  }

  @ReactMethod fun signIn(existingRef: String?, promise: Promise) = run(promise) {
    val server = synchronized(lock) {
      if (listener != null) throw Failure("ChatGPT 授权正在进行。")
      ServerSocket(0, 4, InetAddress.getByName("127.0.0.1")).also { listener = it }
    }
    try {
      val ref = existingRef ?: UUID.randomUUID().toString()
      val previous = synchronized(lock) { load(ref) }
      val client = previous?.getString("client_id")
      val state = random()
      val nonce = random()
      val verifier = random()
      val redirect = "http://127.0.0.1:${server.localPort}/auth/callback"
      val auth = Uri.parse("$issuer/api/accounts/authorize").buildUpon()
      val parameters = mapOf(
        "client_id" to (client ?: "dynamic_agent_client"), "ext_agent_host_id" to synchronized(lock) { hostId() },
        "response_type" to "code", "redirect_uri" to redirect, "resource" to resource,
        "scope" to "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        "state" to state, "nonce" to nonce, "code_challenge_method" to "S256",
        "code_challenge" to encode(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
      )
      parameters.forEach { (name, value) -> auth.appendQueryParameter(name, value) }
      if (client == null) auth.appendQueryParameter("agent_name_hint", "OpenFicM")
      else previous?.optString("email")?.takeIf { it.isNotBlank() }?.let { auth.appendQueryParameter("login_hint", it) }
      context.startActivity(Intent(Intent.ACTION_VIEW, auth.build()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      val result = callback(server, state)
      if (result.getQueryParameter("error") != null) throw Failure("ChatGPT 授权未完成。")
      val returnedClient = result.getQueryParameters("client_id").let { require(it.size <= 1); it.firstOrNull() }
      val issuedClient = client ?: requireNotNull(returnedClient)
      require(issuedClient.startsWith("oaiapp_") && (returnedClient == null || issuedClient == returnedClient))
      val tokens = grant(mapOf("grant_type" to "authorization_code", "client_id" to issuedClient,
        "redirect_uri" to redirect, "code" to result.getQueryParameters("code").single(), "code_verifier" to verifier))
      val idToken = tokens.getString("id_token")
      val claims = identity(idToken, issuedClient, nonce)
      val subject = claims.getString("sub")
      require(previous == null || previous.getString("subject") == subject)
      val record = JSONObject().put("client_id", issuedClient).put("subject", subject)
        .put("email", claims.optString("email")).put("id_token", idToken)
      mergeTokens(record, tokens)
      synchronized(lock) {
        require(!server.isClosed)
        calls.values.filter { it.first == ref }.forEach { it.second.cancel() }
        save(ref, record)
      }
      JSONObject().put("ref", ref).put("email", record.getString("email")).toString()
    } finally {
      server.close()
      synchronized(lock) { if (listener == server) listener = null }
    }
  }

  @ReactMethod fun cancelSignIn() {
    synchronized(lock) { listener?.close() }
  }

  @ReactMethod fun isSignedIn(ref: String, promise: Promise) = run(promise) {
    synchronized(lock) { load(ref)?.has("refresh_token") == true }
  }

  @ReactMethod fun signOut(ref: String, promise: Promise) = run(promise) {
    val record = synchronized(lock) {
      listener?.close()
      calls.values.filter { it.first == ref }.forEach { it.second.cancel() }
      val saved = load(ref)
      if (saved != null) {
        val registration = JSONObject().put("client_id", saved.getString("client_id"))
          .put("subject", saved.getString("subject")).put("email", saved.optString("email"))
        save(ref, registration)
      }
      saved
    }
    val refresh = record?.optString("refresh_token").orEmpty()
    if (refresh.isEmpty()) true else try {
      val discovery = json(Request.Builder().url("$issuer/.well-known/openid-configuration").build())
      val endpoint = discovery.getString("revocation_endpoint")
      require(endpoint.startsWith("$issuer/"))
      authHttp.newCall(post(endpoint, mapOf("token" to refresh, "token_type_hint" to "refresh_token",
        "client_id" to requireNotNull(record).getString("client_id")))).execute().use { it.code == 200 }
    } catch (_: Exception) { false }
  }

  private fun accessToken(ref: String): String {
    val record = load(ref)
    if (record == null || !record.has("refresh_token")) throw Failure("请先在模型供应商设置中登录 ChatGPT。")
    if (record.getLong("expires_at") - System.currentTimeMillis() <= 60_000) {
      mergeTokens(record, grant(mapOf("grant_type" to "refresh_token", "client_id" to record.getString("client_id"),
        "refresh_token" to record.getString("refresh_token"))))
      save(ref, record)
    }
    return record.getString("access_token")
  }

  @ReactMethod fun models(ref: String, promise: Promise) = run(promise) {
    val request = synchronized(lock) {
      Request.Builder().url("$resource/models").header("Authorization", "Bearer ${accessToken(ref)}").build()
    }
    val models = json(request).getJSONArray("models")
    val result = JSONArray()
    for (i in 0 until models.length()) {
      val model = models.getJSONObject(i)
      if (model.optString("visibility") == "list") {
        result.put(JSONObject().put("id", model.getString("slug")).put("name", model.getString("display_name")))
      }
    }
    result.toString()
  }

  @ReactMethod fun respond(ref: String, id: String, body: String, promise: Promise) {
    // Register before dispatch so cancellation can also stop a request waiting for refresh.
    synchronized(pending) { pending.add(id) }
    run(promise) {
      try {
        val payload = JSONObject(body)
        require(payload.keys().asSequence().all { it in setOf("model", "input", "instructions", "include") })
        require(payload.getString("model").isNotBlank())
        payload.getJSONArray("input")
        payload.put("store", false).put("stream", true)
        val call = synchronized(lock) {
          val request = Request.Builder().url("$resource/responses")
            .header("Authorization", "Bearer ${accessToken(ref)}").header("Accept", "text/event-stream")
            .post(payload.toString().toRequestBody("application/json".toMediaType())).build()
          synchronized(pending) {
            if (id !in pending) throw Failure("已取消")
            http.newCall(request).also { calls[id] = ref to it }
          }
        }
        call.execute().use { response ->
          if (!response.isSuccessful) throw httpFailure(response.code)
          readStream(id, requireNotNull(response.body).charStream().buffered())
        }
      } finally {
        synchronized(lock) { calls.remove(id) }
        synchronized(pending) { pending.remove(id) }
      }
    }
  }

  private val pending = mutableSetOf<String>()

  @ReactMethod fun cancel(id: String) {
    synchronized(pending) { pending.remove(id) }
    worker.execute { synchronized(lock) { calls[id]?.second?.cancel() } }
  }

  @ReactMethod fun addListener(event: String) {}
  @ReactMethod fun removeListeners(count: Int) {}

  override fun invalidate() {
    authHttp.dispatcher.cancelAll()
    synchronized(pending) { pending.clear() }
    synchronized(lock) {
      listener?.close()
      calls.values.forEach { it.second.cancel() }
    }
    worker.shutdownNow()
    super.invalidate()
  }

  private fun readStream(id: String, reader: java.io.BufferedReader): String {
    val data = mutableListOf<String>()
    while (true) {
      val line = reader.readLine() ?: throw Failure("ChatGPT 流式响应在完成前中断。")
      if (line.startsWith("data:")) data.add(line.substring(5).removePrefix(" "))
      if (line.isNotEmpty() || data.isEmpty()) continue
      val event = JSONObject(data.joinToString("\n"))
      data.clear()
      when (event.optString("type")) {
        "response.completed" -> return event.getJSONObject("response").toString()
        "response.output_text.delta" -> context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("OpenFicMChatGptDelta", Arguments.createMap().apply {
            putString("id", id)
            putString("delta", event.getString("delta"))
          })
        "response.failed", "response.incomplete", "error" -> {
          val code = event.optJSONObject("response")?.optJSONObject("error")?.optString("code") ?: event.optString("code")
          if (code == "subscription_sharing_usage_limit_exceeded" || code == "subscription_sharing_usage_unavailable")
            throw Failure("ChatGPT 套餐额度已用尽或暂不可用。")
          throw Failure("ChatGPT 未能完成生成。")
        }
      }
    }
  }
}
