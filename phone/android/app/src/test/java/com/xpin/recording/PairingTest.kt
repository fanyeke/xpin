package com.xpin.recording

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class PairingCodeTest {
  @Test
  fun `six digits are a valid pairing code`() {
    assertEquals("123456", PairingCode.normalize(" 123456 "))
    assertEquals("000000", PairingCode.normalize("000000"))
  }

  @Test
  fun `short, long and non numeric codes are rejected before any request`() {
    assertNull(PairingCode.normalize("12345"))
    assertNull(PairingCode.normalize("1234567"))
    assertNull(PairingCode.normalize("12a456"))
    assertNull(PairingCode.normalize(""))
    assertNull(PairingCode.normalize("123 456"))
  }
}

class PairingClientTest {
  private lateinit var server: MockWebServer
  private var baseUrl = ""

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

  private fun client(url: String = baseUrl) = PairingClient({ url })

  @Test
  fun `a valid code comes back with the token and the computer version`() {
    server.enqueue(
      MockResponse()
        .setResponseCode(200)
        .setBody("""{"token":"{{SECRET_k8r2m9xq}}","serverVersion":"0.1.3"}"""),
    )

    val result = client().pair("123456")

    assertEquals(PairingResult.Paired("{{SECRET_k8r2m9xq}}", "0.1.3"), result)
    val request = server.takeRequest()
    assertEquals("POST", request.method)
    assertEquals("/v1/pair", request.path)
    assertTrue(request.body.readUtf8().contains("123456"))
  }

  @Test
  fun `a wrong or expired code is reported as invalid without a token`() {
    server.enqueue(MockResponse().setResponseCode(401))

    assertEquals(PairingResult.InvalidCode, client().pair("123456"))
    assertEquals(1, server.requestCount)
  }

  @Test
  fun `a server error is not mistaken for a pairing`() {
    server.enqueue(MockResponse().setResponseCode(500))

    assertEquals(PairingResult.ServerError, client().pair("123456"))
  }

  @Test
  fun `a 200 without a token is a server error not a pairing`() {
    server.enqueue(MockResponse().setResponseCode(200).setBody("{}"))

    assertEquals(PairingResult.ServerError, client().pair("123456"))
  }

  @Test
  fun `an unreachable computer is reported separately`() {
    val result = client("http://127.0.0.1:1").pair("123456")

    assertEquals(PairingResult.Unreachable, result)
  }

  @Test
  fun `no address configured fails fast without a request`() {
    assertEquals(PairingResult.NotConfigured, client("").pair("123456"))
    assertEquals(0, server.requestCount)
  }

  @Test
  fun `a local code check failure never reaches the network`() {
    assertEquals(PairingResult.InvalidCode, client().pair("12345"))
    assertEquals(0, server.requestCount)
  }
}
