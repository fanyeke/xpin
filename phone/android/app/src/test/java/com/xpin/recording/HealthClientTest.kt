package com.xpin.recording

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class HealthClientTest {
  private lateinit var server: MockWebServer
  private var baseUrl = ""
  private val token = "tok-health"

  @Before
  fun setUp() {
    server = MockWebServer()
    server.start()
    baseUrl = server.url("/").toString()
  }

  @After
  fun tearDown() {
    server.shutdown()
  }

  private fun client(url: String = baseUrl) =
    HealthClient({ url }, { token })

  private fun event(ts: Long = 42_000L) = HealthEvent(
    ts = ts,
    deviceId = "dev-1",
    type = HealthEventType.SELFCHECK,
    ok = true,
    checks = linkedMapOf("service" to true),
  )

  @Test
  fun `a health event is posted with the bearer token and the documented body`() {
    server.enqueue(MockResponse().setResponseCode(200).setBody("{\"ok\":true}"))

    val result = client().post(event())

    assertEquals(HealthPostResult.Delivered, result)
    val request = server.takeRequest()
    assertEquals("POST", request.method)
    assertEquals("/v1/health", request.path)
    assertEquals("Bearer $token", request.getHeader("Authorization"))
    assertTrue(request.getHeader("Content-Type")!!.startsWith("application/json"))
    val body = JSONObject(request.body.readUtf8())
    assertEquals(42_000L, body.getLong("ts"))
    assertEquals("dev-1", body.getString("deviceId"))
    assertEquals("selfcheck", body.getString("type"))
    assertTrue(body.getBoolean("ok"))
    assertTrue(body.getJSONObject("checks").getBoolean("service"))
  }

  @Test
  fun `an unauthorized token is reported as such instead of retried`() {
    server.enqueue(MockResponse().setResponseCode(401))

    assertEquals(HealthPostResult.Unauthorized, client().post(event()))
  }

  @Test
  fun `a server error and a missing address are failures, not deliveries`() {
    server.enqueue(MockResponse().setResponseCode(500))
    assertEquals(HealthPostResult.Failed, client().post(event()))

    val requestsAfterFailure = server.requestCount
    assertEquals(HealthPostResult.NotConfigured, client("").post(event()))
    assertEquals(requestsAfterFailure, server.requestCount)
  }
}

class HealthReporterTest {
  private val store = MapStore()
  private val queue = HealthQueue(store)

  private fun event(ts: Long) = HealthEvent(
    ts = ts,
    deviceId = "dev-1",
    type = HealthEventType.SELFCHECK,
    ok = true,
  )

  @Test
  fun `a flush delivers queued events oldest first and empties the queue`() {
    queue.enqueue(event(1_000L))
    queue.enqueue(event(2_000L))
    val seen = mutableListOf<Long>()
    val reporter = HealthReporter(queue) { seen += it.ts; HealthPostResult.Delivered }

    assertEquals(2, reporter.flush())
    assertEquals(listOf(1_000L, 2_000L), seen)
    assertEquals(0, queue.size())
  }

  @Test
  fun `a failed send keeps that event and everything after it for the next check`() {
    queue.enqueue(event(1_000L))
    queue.enqueue(event(2_000L))
    queue.enqueue(event(3_000L))
    val reporter = HealthReporter(queue) { event ->
      if (event.ts == 2_000L) HealthPostResult.Failed else HealthPostResult.Delivered
    }

    assertEquals(1, reporter.flush())
    assertEquals(listOf(2_000L, 3_000L), queue.pending().map { it.ts })
  }

  @Test
  fun `a rejected token stops the whole flush and keeps the rest`() {
    queue.enqueue(event(1_000L))
    queue.enqueue(event(2_000L))
    val reporter = HealthReporter(queue) { HealthPostResult.Unauthorized }

    assertEquals(0, reporter.flush())
    assertEquals(2, queue.size())
  }

  @Test
  fun `a missing address skips the flush without dropping events`() {
    queue.enqueue(event(1_000L))
    var calls = 0
    val reporter = HealthReporter(queue) { calls += 1; HealthPostResult.NotConfigured }

    assertEquals(0, reporter.flush())
    assertEquals(1, calls)
    assertEquals(1, queue.size())
  }
}
