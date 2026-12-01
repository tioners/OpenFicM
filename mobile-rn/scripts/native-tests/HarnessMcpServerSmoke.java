package com.openfic.mobile.beta;

import java.net.URI;
import java.net.Socket;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import kotlin.Unit;

/** Runs the actual compiled Kotlin MCP class on the JVM, not a JS mock. */
public final class HarnessMcpServerSmoke {
  private static final String TOKEN = "LOCAL_TEST_TOKEN_NOT_A_CREDENTIAL";
  private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
  private static int passed;
  private static void check(boolean value, String name) {
    if (!value) throw new AssertionError(name);
    passed++; System.out.println("PASS " + name);
  }
  private static HttpResponse<String> request(String url, String method, String body, String token, String origin) throws Exception {
    HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(4))
      .header("Authorization", "Bearer " + token).header("Content-Type", "application/json");
    if (origin != null) builder.header("Origin", origin);
    builder.method(method, HttpRequest.BodyPublishers.ofString(body));
    return HTTP.send(builder.build(), HttpResponse.BodyHandlers.ofString());
  }
  private static String rpc(String method, JSONObject params) {
    return new JSONObject().put("jsonrpc", "2.0").put("id", 1).put("method", method).put("params", params).toString();
  }
  public static void main(String[] args) throws Exception {
    AtomicReference<HarnessMcpServer> ref = new AtomicReference<>();
    AtomicInteger calls = new AtomicInteger();
    JSONArray tools = new JSONArray().put(new JSONObject().put("name", "read_chapter").put("description", "read current book").put("inputSchema", new JSONObject().put("type", "object")));
    HarnessMcpServer server = new HarnessMcpServer(TOKEN, tools, (id, name, arguments) -> {
      calls.incrementAndGet();
      if (!arguments.optBoolean("hold")) ref.get().complete(id, "小说正文", false);
      return Unit.INSTANCE;
    });
    ref.set(server); server.start();
    try {
      check(server.getUrl().startsWith("http://127.0.0.1:"), "loopback only");
      HttpResponse<String> initialized = request(server.getUrl(), "POST", rpc("initialize", new JSONObject().put("protocolVersion", "2025-03-26")), TOKEN, null);
      check(initialized.statusCode() == 200 && new JSONObject(initialized.body()).getJSONObject("result").getString("protocolVersion").equals("2025-03-26"), "initialize protocol");
      check(request(server.getUrl(), "POST", rpc("tools/list", new JSONObject()), "WRONG", null).statusCode() == 401, "reject wrong bearer");
      check(request(server.getUrl(), "POST", rpc("tools/list", new JSONObject()), TOKEN, "https://evil.example").statusCode() == 403, "reject foreign Origin");
      check(request(server.getUrl(), "GET", "", TOKEN, null).statusCode() == 405, "reject GET transport");
      JSONObject listing = new JSONObject(request(server.getUrl(), "POST", rpc("tools/list", new JSONObject()), TOKEN, null).body()).getJSONObject("result");
      check(listing.getJSONArray("tools").length() == 1, "list only whitelisted tools");
      JSONObject result = new JSONObject(request(server.getUrl(), "POST", rpc("tools/call", new JSONObject().put("name", "read_chapter").put("arguments", new JSONObject())), TOKEN, null).body()).getJSONObject("result");
      check(!result.getBoolean("isError") && result.getJSONArray("content").getJSONObject(0).getString("text").equals("小说正文"), "tool callback and UTF-8 response");
      JSONObject denied = new JSONObject(request(server.getUrl(), "POST", rpc("tools/call", new JSONObject().put("name", "shell")), TOKEN, null).body());
      check(denied.has("error") && calls.get() == 1, "unknown tool is never executed");
      check(request(server.getUrl(), "POST", "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}", TOKEN, null).statusCode() == 202, "notifications accepted without body");
      JSONObject unsupported = new JSONObject(request(server.getUrl(), "POST", rpc("unrecognized", new JSONObject()), TOKEN, null).body());
      check(unsupported.getJSONObject("error").getInt("code") == -32601, "unsupported method gets JSON-RPC error");
      URI uri = URI.create(server.getUrl());
      try (Socket socket = new Socket(uri.getHost(), uri.getPort())) {
        socket.setSoTimeout(2000);
        String headers = "POST /mcp HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer " + TOKEN + "\r\nContent-Length: 1048577\r\n\r\n";
        socket.getOutputStream().write(headers.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        String line = new java.io.BufferedReader(new java.io.InputStreamReader(socket.getInputStream())).readLine();
        check(line.contains("413"), "reject oversized body before reading it");
      }
      CompletableFuture<HttpResponse<String>> waiting = CompletableFuture.supplyAsync(() -> {
        try { return request(server.getUrl(), "POST", rpc("tools/call", new JSONObject().put("name", "read_chapter").put("arguments", new JSONObject().put("hold", true))), TOKEN, null); }
        catch (Exception error) { return null; }
      });
      long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
      while (calls.get() < 2 && System.nanoTime() < deadline) Thread.sleep(10);
      server.close(); waiting.get(2, TimeUnit.SECONDS);
      check(calls.get() == 2, "close releases waiting calls and sockets");
    } finally { server.close(); }
    System.out.println("Native MCP smoke tests: " + passed + " passed");
  }
}
