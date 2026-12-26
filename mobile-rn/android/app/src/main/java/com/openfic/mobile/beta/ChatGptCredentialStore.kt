package com.openfic.mobile.beta

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.math.BigInteger
import java.net.InetAddress
import java.net.ServerSocket
import java.security.Key
import java.security.KeyFactory
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.RSAPublicKeySpec
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

internal class ChatGptSubscriptionException(
  val code: String,
  override val message: String,
) : Exception(message)

internal data class ChatGptAccessTokenLease(
  val ref: String,
  val accessToken: String,
  val generation: Long,
)

/**
 * 原生层共享的 ChatGPT 订阅凭据存储与 OAuth/令牌刷新组件。
 *
 * 供 ChatGptSubscriptionModule（Native 内核直连）与 HarnessModule（Codex app-server 子进程注入）共用：
 * - access_token / refresh_token 仅以 Android Keystore AES-GCM 加密保存在 noBackupFilesDir；
 * - 按账号 ref 独立串行化刷新请求，同一账号并发刷新合并为单次网络调用，跨账号互不阻塞；
 * - 退出登录时递增该 ref 的代数（generation）并广播通知，立即终止关联的在途请求与 CLI 子进程。
 */
class ChatGptCredentialStore(context: Context) {
  private val appContext: Context = context.applicationContext ?: context
  internal val issuer = "https://auth.openai.com"
  internal val resource = "https://api.openai.com/v1"

  private val keystoreLock = Any()
  private val signInLock = Any()
  private val refLocks = ConcurrentHashMap<String, Any>()
  private val generations = ConcurrentHashMap<String, AtomicLong>()
  private val signOutListeners = CopyOnWriteArrayList<(String) -> Unit>()
  private var listener: ServerSocket? = null

  private val baseHttp = OkHttpClient.Builder()
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .readTimeout(120, TimeUnit.SECONDS)
    .build()
  private val baseAuthHttp = baseHttp.newBuilder().callTimeout(15, TimeUnit.SECONDS).build()

  internal fun streamHttpClient(): OkHttpClient =
    ProxyClientFactory.proxy?.let { baseHttp.newBuilder().proxy(it).build() } ?: baseHttp

  private fun authHttpClient(): OkHttpClient =
    ProxyClientFactory.proxy?.let { baseAuthHttp.newBuilder().proxy(it).build() } ?: baseAuthHttp

  internal fun validateRef(ref: String): String {
    val trimmed = ref.trim()
    val parsed = try { UUID.fromString(trimmed) } catch (_: IllegalArgumentException) { null }
    if (parsed == null || parsed.toString() != trimmed) {
      throw ChatGptSubscriptionException("CHATGPT_SUBSCRIPTION", "ChatGPT 订阅账号标识无效。")
    }
    return trimmed
  }

  private fun lockFor(ref: String): Any = refLocks.computeIfAbsent(validateRef(ref)) { Any() }
  private fun generationFor(ref: String): AtomicLong = generations.computeIfAbsent(validateRef(ref)) { AtomicLong(0L) }

  internal fun addSignOutListener(handler: (String) -> Unit) {
    signOutListeners.add(handler)
  }

  internal fun removeSignOutListener(handler: (String) -> Unit) {
    signOutListeners.remove(handler)
  }

  private fun encode(bytes: ByteArray): String =
    Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

  private fun decode(text: String): ByteArray =
    Base64.decode(text, Base64.URL_SAFE or Base64.NO_WRAP)

  private fun random(): String = encode(ByteArray(32).also(SecureRandom()::nextBytes))

  private fun credentialFile(ref: String): AtomicFile =
    AtomicFile(File(appContext.noBackupFilesDir, "chatgpt-${validateRef(ref)}"))

  private fun keyLocked(): Key {
    val alias = "openficm.chatgpt.subscription"
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    return store.getKey(alias, null) ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
      init(
        KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .build(),
      )
      generateKey()
    }
  }

  private fun loadLocked(ref: String): JSONObject? {
    val normalized = validateRef(ref)
    val data = try { credentialFile(normalized).readFully() } catch (_: FileNotFoundException) { return null }
    if (data.size <= 12) return null
    val plain = synchronized(keystoreLock) {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, keyLocked(), GCMParameterSpec(128, data.copyOfRange(0, 12)))
      cipher.updateAAD(normalized.toByteArray(Charsets.UTF_8))
      cipher.doFinal(data.copyOfRange(12, data.size))
    }
    return JSONObject(plain.toString(Charsets.UTF_8))
  }

  private fun saveLocked(ref: String, record: JSONObject) {
    val normalized = validateRef(ref)
    val data = synchronized(keystoreLock) {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, keyLocked())
      cipher.updateAAD(normalized.toByteArray(Charsets.UTF_8))
      cipher.iv + cipher.doFinal(record.toString().toByteArray(Charsets.UTF_8))
    }
    val file = credentialFile(normalized)
    val output = file.startWrite()
    try {
      output.write(data)
      file.finishWrite(output)
    } catch (error: Exception) {
      file.failWrite(output)
      throw error
    }
  }

  private fun hostId(): String = synchronized(keystoreLock) {
    val file = AtomicFile(File(appContext.noBackupFilesDir, "chatgpt-host"))
    try {
      return@synchronized file.readFully().toString(Charsets.UTF_8)
    } catch (_: FileNotFoundException) {}
    val value = "urn:uuid:${UUID.randomUUID()}"
    val output = file.startWrite()
    try {
      output.write(value.toByteArray(Charsets.UTF_8))
      file.finishWrite(output)
    } catch (error: Exception) {
      file.failWrite(output)
      throw error
    }
    value
  }

  private fun post(url: String, fields: Map<String, String>): Request {
    val form = FormBody.Builder()
    fields.forEach { (name, value) -> form.add(name, value) }
    return Request.Builder().url(url).post(form.build()).build()
  }

  private fun json(request: Request): JSONObject = authHttpClient().newCall(request).execute().use { response ->
    if (!response.isSuccessful) throw httpFailure(response.code)
    JSONObject(requireNotNull(response.body).string())
  }

  internal fun httpFailure(code: Int): ChatGptSubscriptionException = when (code) {
    401, 403 -> ChatGptSubscriptionException(
      "CHATGPT_AUTH_EXPIRED",
      "ChatGPT 授权无效或没有套餐权限，请重新授权并检查工作区权限。",
    )
    429 -> ChatGptSubscriptionException(
      "CHATGPT_USAGE_LIMIT",
      "ChatGPT 套餐额度或请求频率受限，请稍后重试。",
    )
    else -> ChatGptSubscriptionException(
      "CHATGPT_SUBSCRIPTION",
      "OpenAI 请求失败（HTTP $code）。",
    )
  }

  private fun grant(fields: Map<String, String>): JSONObject = json(
    post("$issuer/api/accounts/oauth/token", fields + ("resource" to resource)),
  )

  private fun mergeTokens(record: JSONObject, tokens: JSONObject) {
    val scope = tokens.optString("scope", record.optString("scope"))
    if (!scope.split(Regex("\\s+")).containsAll(listOf("resource.invoke", "chatgpt.tokens.use.direct"))) {
      throw ChatGptSubscriptionException(
        "CHATGPT_AUTH_EXPIRED",
        "ChatGPT 授权缺少套餐调用权限，请重新授权并检查工作区权限。",
      )
    }
    val expiresIn = tokens.getLong("expires_in")
    val access = tokens.getString("access_token")
    val refresh = tokens.optString("refresh_token", record.optString("refresh_token"))
    require(expiresIn > 0 && access.isNotBlank() && refresh.isNotBlank())
    require(tokens.getString("token_type").equals("Bearer", ignoreCase = true))
    record.put("scope", scope)
      .put("access_token", access)
      .put("refresh_token", refresh)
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
    signature.update("${parts[0]}.${parts[1]}".toByteArray(Charsets.UTF_8))
    require(signature.verify(decode(parts[2])))
    val claims = JSONObject(decode(parts[1]).toString(Charsets.UTF_8))
    val aud = claims.get("aud")
    require(
      aud == client || (
        aud is JSONArray &&
          (0 until aud.length()).any { aud.getString(it) == client } &&
          (aud.length() == 1 || claims.optString("azp") == client)
        ),
    )
    require(
      claims.optString("azp", client) == client &&
        claims.getString("iss") == issuer &&
        claims.getLong("exp") > System.currentTimeMillis() / 1000 &&
        claims.getString("nonce") == nonce &&
        claims.getString("sub").isNotBlank(),
    )
    return claims
  }

  private fun callback(server: ServerSocket, state: String): Uri {
    val deadline = SystemClock.elapsedRealtime() + 180_000
    while (true) {
      val remaining = deadline - SystemClock.elapsedRealtime()
      if (remaining <= 0) throw ChatGptSubscriptionException("CHATGPT_SUBSCRIPTION", "ChatGPT 授权已超时。")
      server.soTimeout = remaining.toInt()
      server.accept().use { socket ->
        socket.soTimeout = 2000
        val line = try {
          val input = socket.getInputStream()
          val buffer = ByteArrayOutputStream()
          while (buffer.size() < 16384) {
            val byte = input.read()
            if (byte < 0 || byte == 10) break
            buffer.write(byte)
          }
          buffer.toString("UTF-8").trimEnd('\r')
        } catch (_: IOException) { "" }
        val parts = line.split(' ')
        val uri = if (parts.size == 3 && parts[0] == "GET" && parts[1].startsWith("/auth/callback?")) {
          Uri.parse("http://127.0.0.1:${server.localPort}${parts[1]}")
        } else {
          null
        }
        val valid = uri != null && uri.getQueryParameters("state") == listOf(state) && uri.fragment == null
        val status = if (valid) "200 OK" else "400 Bad Request"
        val body = if (valid) "Return to OpenFicM to view the sign-in result." else "Invalid callback."
        try {
          socket.getOutputStream().write(
            "HTTP/1.1 $status\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n$body"
              .toByteArray(Charsets.UTF_8),
          )
        } catch (_: IOException) {}
        if (valid) return requireNotNull(uri)
      }
    }
  }

  internal fun signIn(
    existingRef: String?,
    launchBrowser: (Intent) -> Unit,
  ): String {
    val server = synchronized(signInLock) {
      if (listener != null) throw ChatGptSubscriptionException("CHATGPT_SUBSCRIPTION", "ChatGPT 授权正在进行。")
      ServerSocket(0, 4, InetAddress.getByName("127.0.0.1")).also { listener = it }
    }
    try {
      val ref = existingRef?.let(::validateRef) ?: UUID.randomUUID().toString()
      val previous = synchronized(lockFor(ref)) { loadLocked(ref) }
      val client = previous?.getString("client_id")
      val state = random()
      val nonce = random()
      val verifier = random()
      val redirect = "http://127.0.0.1:${server.localPort}/auth/callback"
      val auth = Uri.parse("$issuer/api/accounts/authorize").buildUpon()
      val parameters = mapOf(
        "client_id" to (client ?: "dynamic_agent_client"),
        "ext_agent_host_id" to hostId(),
        "response_type" to "code",
        "redirect_uri" to redirect,
        "resource" to resource,
        "scope" to "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        "state" to state,
        "nonce" to nonce,
        "code_challenge_method" to "S256",
        "code_challenge" to encode(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.UTF_8))),
      )
      parameters.forEach { (name, value) -> auth.appendQueryParameter(name, value) }
      if (client == null) {
        auth.appendQueryParameter("agent_name_hint", "OpenFicM")
      } else {
        previous?.optString("email")?.takeIf { it.isNotBlank() }?.let { auth.appendQueryParameter("login_hint", it) }
      }
      launchBrowser(Intent(Intent.ACTION_VIEW, auth.build()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      val result = callback(server, state)
      if (result.getQueryParameter("error") != null) {
        throw ChatGptSubscriptionException("CHATGPT_SUBSCRIPTION", "ChatGPT 授权未完成。")
      }
      val returnedClient = result.getQueryParameters("client_id").let { require(it.size <= 1); it.firstOrNull() }
      val issuedClient = client ?: requireNotNull(returnedClient)
      require(issuedClient.startsWith("oaiapp_") && (returnedClient == null || issuedClient == returnedClient))
      val tokens = grant(
        mapOf(
          "grant_type" to "authorization_code",
          "client_id" to issuedClient,
          "redirect_uri" to redirect,
          "code" to result.getQueryParameters("code").single(),
          "code_verifier" to verifier,
        ),
      )
      val idToken = tokens.getString("id_token")
      val claims = identity(idToken, issuedClient, nonce)
      val subject = claims.getString("sub")
      require(previous == null || previous.getString("subject") == subject)
      val record = JSONObject()
        .put("client_id", issuedClient)
        .put("subject", subject)
        .put("email", claims.optString("email"))
        .put("id_token", idToken)
      mergeTokens(record, tokens)
      synchronized(lockFor(ref)) {
        require(!server.isClosed)
        saveLocked(ref, record)
      }
      return JSONObject().put("ref", ref).put("email", record.getString("email")).toString()
    } finally {
      server.close()
      synchronized(signInLock) { if (listener == server) listener = null }
    }
  }

  internal fun cancelSignIn() {
    synchronized(signInLock) { listener?.close() }
  }

  internal fun isSignedIn(ref: String): Boolean {
    val normalized = validateRef(ref)
    return synchronized(lockFor(normalized)) { loadLocked(normalized)?.has("refresh_token") == true }
  }

  internal fun acquireAccessToken(ref: String, forceRefresh: Boolean = false): ChatGptAccessTokenLease {
    val normalized = validateRef(ref)
    return synchronized(lockFor(normalized)) {
      val record = loadLocked(normalized)
      if (record == null || !record.has("refresh_token")) {
        throw ChatGptSubscriptionException("CHATGPT_AUTH_REQUIRED", "请先在模型供应商设置中登录 ChatGPT。")
      }
      if (forceRefresh || record.getLong("expires_at") - System.currentTimeMillis() <= 60_000L) {
        mergeTokens(
          record,
          grant(
            mapOf(
              "grant_type" to "refresh_token",
              "client_id" to record.getString("client_id"),
              "refresh_token" to record.getString("refresh_token"),
            ),
          ),
        )
        saveLocked(normalized, record)
      }
      val accessToken = record.getString("access_token")
      if (accessToken.isBlank() || accessToken != accessToken.trim() || accessToken.any { it.code < 32 || it.code == 127 }) {
        throw ChatGptSubscriptionException("CHATGPT_AUTH_EXPIRED", "ChatGPT 访问令牌无效，请重新授权。")
      }
      ChatGptAccessTokenLease(normalized, accessToken, generationFor(normalized).get())
    }
  }

  internal fun accessToken(ref: String): String = acquireAccessToken(ref).accessToken

  internal fun isLeaseValid(ref: String, generation: Long): Boolean {
    val normalized = validateRef(ref)
    return synchronized(lockFor(normalized)) {
      generationFor(normalized).get() == generation && loadLocked(normalized)?.has("refresh_token") == true
    }
  }

  internal fun signOut(ref: String): Boolean {
    val normalized = validateRef(ref)
    cancelSignIn()
    val record = synchronized(lockFor(normalized)) {
      generationFor(normalized).incrementAndGet()
      val saved = loadLocked(normalized)
      if (saved != null) {
        val registration = JSONObject()
          .put("client_id", saved.getString("client_id"))
          .put("subject", saved.getString("subject"))
          .put("email", saved.optString("email"))
        saveLocked(normalized, registration)
      }
      saved
    }
    signOutListeners.forEach { handler ->
      try { handler(normalized) } catch (_: Exception) {}
    }
    val refresh = record?.optString("refresh_token").orEmpty()
    return if (refresh.isEmpty()) {
      true
    } else {
      try {
        val discovery = json(Request.Builder().url("$issuer/.well-known/openid-configuration").build())
        val endpoint = discovery.getString("revocation_endpoint")
        require(endpoint.startsWith("$issuer/"))
        authHttpClient().newCall(
          post(
            endpoint,
            mapOf(
              "token" to refresh,
              "token_type_hint" to "refresh_token",
              "client_id" to requireNotNull(record).getString("client_id"),
            ),
          ),
        ).execute().use { it.code == 200 }
      } catch (_: Exception) {
        false
      }
    }
  }

  internal fun listModels(ref: String): String {
    val token = accessToken(ref)
    val request = Request.Builder()
      .url("$resource/models")
      .header("Authorization", "Bearer $token")
      .build()
    val models = json(request).getJSONArray("models")
    val result = JSONArray()
    for (i in 0 until models.length()) {
      val model = models.getJSONObject(i)
      if (model.optString("visibility") == "list") {
        result.put(JSONObject().put("id", model.getString("slug")).put("name", model.getString("display_name")))
      }
    }
    return result.toString()
  }
}
