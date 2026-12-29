package com.xpin.recording

/**
 * Encrypts the pairing token before it touches disk. Returning null means "could not encrypt";
 * the caller keeps the value out of storage rather than writing it in the clear.
 */
interface SecretCipher {
  fun encrypt(plain: String): String?

  /** Returns null when the payload cannot be read back, which callers treat as "not paired". */
  fun decrypt(payload: String): String?
}

/**
 * AES/GCM with a key that never leaves the Android Keystore. The stored payload is
 * base64(iv ‖ ciphertext). A key invalidated by a backup restore or a factory reset makes
 * [decrypt] return null, so the app asks for a new pairing instead of sending a broken token.
 */
class KeystoreCipher(private val alias: String = DEFAULT_ALIAS) : SecretCipher {
  override fun encrypt(plain: String): String? = try {
    val cipher = javax.crypto.Cipher.getInstance(TRANSFORMATION)
    cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, secretKey())
    val body = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
    android.util.Base64.encodeToString(cipher.iv + body, android.util.Base64.NO_WRAP)
  } catch (e: Exception) {
    null
  }

  override fun decrypt(payload: String): String? = try {
    val bytes = android.util.Base64.decode(payload, android.util.Base64.NO_WRAP)
    if (bytes.size <= IV_BYTES) {
      null
    } else {
      val cipher = javax.crypto.Cipher.getInstance(TRANSFORMATION)
      val iv = bytes.copyOfRange(0, IV_BYTES)
      cipher.init(
        javax.crypto.Cipher.DECRYPT_MODE,
        secretKey(),
        javax.crypto.spec.GCMParameterSpec(TAG_BITS, iv),
      )
      String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8)
    }
  } catch (e: Exception) {
    null
  }

  private fun secretKey(): javax.crypto.SecretKey {
    val keyStore = java.security.KeyStore.getInstance(KEYSTORE).apply { load(null) }
    (keyStore.getEntry(alias, null) as? java.security.KeyStore.SecretKeyEntry)?.let {
      return it.secretKey
    }
    val generator = javax.crypto.KeyGenerator.getInstance(
      android.security.keystore.KeyProperties.KEY_ALGORITHM_AES,
      KEYSTORE,
    )
    generator.init(
      android.security.keystore.KeyGenParameterSpec.Builder(
        alias,
        android.security.keystore.KeyProperties.PURPOSE_ENCRYPT or
          android.security.keystore.KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }

  private companion object {
    const val DEFAULT_ALIAS = "xpin_token_key"
    const val KEYSTORE = "AndroidKeyStore"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val IV_BYTES = 12
    const val TAG_BITS = 128
  }
}
