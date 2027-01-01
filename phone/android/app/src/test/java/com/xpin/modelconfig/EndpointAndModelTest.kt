package com.xpin.modelconfig

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HttpsEndpointTest {
  private fun valid(raw: String): HttpsEndpoint =
    when (val result = HttpsEndpoint.parse(raw)) {
      is EndpointResult.Valid -> result.endpoint
      is EndpointResult.Invalid -> throw AssertionError("expected valid endpoint, got ${result.error}")
    }

  private fun error(raw: String): ConfigError =
    when (val result = HttpsEndpoint.parse(raw)) {
      is EndpointResult.Invalid -> result.error
      is EndpointResult.Valid -> throw AssertionError("expected invalid endpoint, got ${result.endpoint}")
    }

  @Test
  fun `https endpoint keeps its path and normalizes trailing slash and default port`() {
    val endpoint = valid("  https://API.Example.com:443/v1/  ")

    assertEquals("https://api.example.com/v1", endpoint.url)
    assertEquals("https://api.example.com", endpoint.origin)
    assertEquals(endpoint, valid("https://api.example.com/v1"))
  }

  @Test
  fun `a non default port is part of the origin`() {
    assertEquals("https://api.example.com:8443", valid("https://api.example.com:8443/v1").origin)
    assertTrue(valid("https://api.example.com:8443/v1").origin != valid("https://api.example.com/v1").origin)
  }

  @Test
  fun `plain http and non https addresses are rejected`() {
    assertEquals(ConfigError.INSECURE_ENDPOINT, error("http://api.example.com/v1"))
    assertEquals(ConfigError.INVALID_ENDPOINT, error("ftp://api.example.com/v1"))
    assertEquals(ConfigError.INVALID_ENDPOINT, error("api.example.com/v1"))
    assertEquals(ConfigError.INVALID_ENDPOINT, error(""))
  }

  @Test
  fun `embedded accounts queries and fragments are rejected without echoing secrets`() {
    val urlSecret = "test-url-secret"
    val userInfo = "https://user:" + urlSecret + "@api.example.com/v1"
    assertEquals(ConfigError.ENDPOINT_HAS_USER_INFO, error(userInfo))
    assertEquals(ConfigError.ENDPOINT_HAS_USER_INFO, error("https://@api.example.com/v1"))
    assertEquals(ConfigError.ENDPOINT_HAS_QUERY, error("https://api.example.com/v1?key=secret"))
    assertEquals(ConfigError.ENDPOINT_HAS_FRAGMENT, error("https://api.example.com/v1#secret"))

    val rejected = HttpsEndpoint.parse(userInfo)
    assertFalse(rejected.toString().contains(urlSecret))
  }
}

class ModelSpecTest {
  @Test
  fun `model keeps whether tools are supported and trims input`() {
    assertEquals(ModelSpec("gpt-x", supportsTools = true), ModelSpec.parse(" gpt-x ", supportsTools = true))
    assertEquals(ModelSpec("text-only", supportsTools = false), ModelSpec.parse("text-only", supportsTools = false))
  }

  @Test
  fun `blank or control characters in a model id are rejected`() {
    assertEquals(null, ModelSpec.parse("", supportsTools = true))
    assertEquals(null, ModelSpec.parse("   ", supportsTools = false))
    assertEquals(null, ModelSpec.parse("gpt\nx", supportsTools = true))
  }
}

class CredentialInputTest {
  @Test
  fun `credential input never renders its secret`() {
    val secret = "test-credential-secret"
    val input = CredentialInput(CredentialKind.OWN, " $secret ")

    assertFalse(input.toString().contains(secret))
    assertTrue(input.toString().contains("redacted"))
    assertEquals(secret, input.valueForStorage())
  }
}
