package com.openfic.mobile.beta

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.Closeable
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** APK 内的有认证回环 MCP；只暴露 JS 给出的当前作品工具，不执行 shell。 */
internal class HarnessMcpServer(
  private val token: String,
  private val tools: JSONArray,
  private val onTool: (String, String, JSONObject) -> Unit,
) : Closeable {
  private val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
  private val closed = AtomicBoolean(false)
  private val sockets = ConcurrentHashMap.newKeySet<Socket>()
  private val pending = ConcurrentHashMap<String, CompletableFuture<JSONObject>>()
  private val workers = ThreadPoolExecutor(0, 4, 30, TimeUnit.SECONDS, SynchronousQueue<Runnable>())
  val url: String get() = "http://127.0.0.1:${server.localPort}/mcp"
  private val allowed = (0 until tools.length()).map { tools.getJSONObject(it).getString("name") }.toSet()

  fun start() {
    Thread({
      while (!closed.get()) {
        val socket = try { server.accept() } catch (_: Exception) { break }
        sockets.add(socket)
        try { workers.execute { handle(socket) } } catch (_: Exception) { sockets.remove(socket); socket.close() }
      }
    }, "OpenFicM-MCP-accept").apply { isDaemon = true; start() }
  }

  fun complete(callId: String, text: String, isError: Boolean) {
    val result = JSONObject().put("content", JSONArray().put(JSONObject().put("type", "text").put("text", text)))
      .put("isError", isError)
    pending.remove(callId)?.complete(result)
  }

  private fun handle(socket: Socket) {
    socket.use {
      var requestId: Any? = null
      try {
        socket.soTimeout = 10_000
        val input = BufferedInputStream(socket.getInputStream())
        var headerBytes = 0
        fun line(): String {
          val out = java.io.ByteArrayOutputStream()
          while (true) {
            val b = input.read()
            if (b < 0) throw IllegalArgumentException("Unexpected EOF")
            headerBytes++
            if (headerBytes > 16_384) throw IllegalArgumentException("Headers too large")
            if (b == 10) break
            if (b != 13) out.write(b)
          }
          return out.toString("US-ASCII")
        }
        val request = line().split(' ')
        val headers = mutableMapOf<String, String>()
        while (true) {
          val h = line(); if (h.isEmpty()) break
          val colon = h.indexOf(':'); if (colon <= 0) throw IllegalArgumentException("Bad header")
          val name = h.substring(0, colon).trim().lowercase()
          if (headers.containsKey(name)) throw IllegalArgumentException("Duplicate header")
          headers[name] = h.substring(colon + 1).trim()
        }
        val actual = (headers["authorization"] ?: "").toByteArray(StandardCharsets.UTF_8)
        val expected = "Bearer $token".toByteArray(StandardCharsets.UTF_8)
        if (!MessageDigest.isEqual(actual, expected)) { reply(socket, 401); return }
        val origin = headers["origin"]
        if (origin != null && !Regex("https?://(127\\.0\\.0\\.1|localhost)(:\\d+)?").matches(origin)) { reply(socket, 403); return }
        if (request.size != 3 || request[1] != "/mcp") { reply(socket, 404); return }
        if (request[0] != "POST") { reply(socket, 405); return }
        if (headers.containsKey("transfer-encoding")) { reply(socket, 400); return }
        val length = headers["content-length"]?.toIntOrNull() ?: 0
        if (length !in 1..1_048_576) { reply(socket, 413); return }
        val body = ByteArray(length)
        var position = 0
        while (position < length) { val n = input.read(body, position, length - position); if (n < 0) throw IllegalArgumentException("Truncated body"); position += n }
        val rpc = JSONObject(String(body, StandardCharsets.UTF_8))
        if (rpc.optString("jsonrpc") != "2.0") { reply(socket, 400); return }
        if (!rpc.has("id")) { reply(socket, 202); return }
        val id = rpc.get("id"); requestId = id
        val method = rpc.optString("method")
        val params = rpc.optJSONObject("params") ?: JSONObject()
        val result: JSONObject = when (method) {
          "initialize" -> JSONObject().put("protocolVersion", "2025-03-26")
            .put("capabilities", JSONObject().put("tools", JSONObject().put("listChanged", false)))
            .put("serverInfo", JSONObject().put("name", "openficm-book-tools").put("version", "1.0.0"))
            .put("instructions", "Tools are scoped to the current OpenFicM book. Use these tools for manuscript, characters and world information. Do not access the SQLite database directly. Writes require application permissions and confirmation.")
          "ping" -> JSONObject()
          "tools/list" -> JSONObject().put("tools", tools)
          "resources/list" -> JSONObject().put("resources", JSONArray())
          "prompts/list" -> JSONObject().put("prompts", JSONArray())
          "tools/call" -> {
            val name = params.optString("name")
            if (!allowed.contains(name)) throw IllegalArgumentException("Tool not allowed")
            val callId = java.util.UUID.randomUUID().toString()
            val future = CompletableFuture<JSONObject>()
            pending[callId] = future
            try {
              if (closed.get()) throw IllegalStateException("Closed")
              onTool(callId, name, params.optJSONObject("arguments") ?: JSONObject())
              future.get(300, TimeUnit.SECONDS)
            } finally { pending.remove(callId) }
          }
          else -> { reply(socket, 200, JSONObject().put("jsonrpc", "2.0").put("id", id).put("error", JSONObject().put("code", -32601).put("message", "Method not supported"))); return }
        }
        reply(socket, 200, JSONObject().put("jsonrpc", "2.0").put("id", id).put("result", result))
      } catch (_: Exception) {
        try {
          if (requestId == null) reply(socket, 400)
          else reply(socket, 200, JSONObject().put("jsonrpc", "2.0").put("id", requestId).put("error", JSONObject().put("code", -32602).put("message", "Invalid MCP request, unavailable tool, or expired call")))
        } catch (_: Exception) { /* closed/cancelled */ }
      } finally { sockets.remove(socket) }
    }
  }

  private fun reply(socket: Socket, status: Int, json: JSONObject? = null) {
    val bytes = (json?.toString() ?: "").toByteArray(StandardCharsets.UTF_8)
    val reason = when (status) { 200 -> "OK"; 202 -> "Accepted"; 401 -> "Unauthorized"; 403 -> "Forbidden"; 404 -> "Not Found"; 405 -> "Method Not Allowed"; 413 -> "Payload Too Large"; else -> "Bad Request" }
    val header = "HTTP/1.1 $status $reason\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n"
    socket.getOutputStream().apply { write(header.toByteArray(StandardCharsets.US_ASCII)); write(bytes); flush() }
  }

  override fun close() {
    if (!closed.compareAndSet(false, true)) return
    server.close()
    pending.values.forEach { it.completeExceptionally(IllegalStateException("Cancelled")) }
    pending.clear()
    sockets.forEach { try { it.close() } catch (_: Exception) {} }
    sockets.clear(); workers.shutdownNow()
  }
}
