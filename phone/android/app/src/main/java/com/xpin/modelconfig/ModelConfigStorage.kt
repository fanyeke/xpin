package com.xpin.modelconfig

import android.content.Context
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

sealed interface StoredRecord {
  data object Absent : StoredRecord

  data class Present(val payload: String) : StoredRecord

  data object Unreadable : StoredRecord
}

/** Single-record persistence seam. A failed write must leave the previous record intact. */
interface ModelConfigStorage {
  fun read(): StoredRecord

  fun write(payload: String): Boolean

  fun remove(): Boolean
}

/** Encrypts the complete configuration record before it reaches storage. */
interface ModelSecretCipher {
  fun encrypt(plain: String): String?

  fun decrypt(payload: String): String?
}

/**
 * AES/GCM wrapped by a key that remains in Android Keystore. A key invalidated by a restored
 * backup or device reset makes decrypt fail, and callers then require a fresh configuration.
 */
class KeystoreModelSecretCipher(private val alias: String = DEFAULT_ALIAS) : ModelSecretCipher {
  override fun encrypt(plain: String): String? = try {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, keyForEncrypt())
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
      val key = keyForDecrypt() ?: return null
      val cipher = Cipher.getInstance(TRANSFORMATION)
      val iv = bytes.copyOfRange(0, IV_BYTES)
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
      String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8)
    }
  } catch (e: Exception) {
    null
  }

  private fun keyForDecrypt(): SecretKey? {
    val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    val entry = try {
      keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry
    } catch (e: Exception) {
      null
    } ?: return null
    return try {
      entry.secretKey
    } catch (e: Exception) {
      null
    }
  }

  private fun keyForEncrypt(): SecretKey {
    val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    val entry = try {
      keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry
    } catch (e: Exception) {
      null
    }
    if (entry != null) {
      try {
        return entry.secretKey
      } catch (e: Exception) {
        // An unrecoverable key from a restored backup cannot encrypt; replace it for the new record.
      }
    }
    if (try { keyStore.containsAlias(alias) } catch (e: Exception) { false }) {
      keyStore.deleteEntry(alias)
    }
    val generator = KeyGenerator.getInstance(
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
    const val DEFAULT_ALIAS = "xpin_model_config_key"
    const val KEYSTORE = "AndroidKeyStore"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val IV_BYTES = 12
    const val TAG_BITS = 128
  }
}

/** Private SharedPreferences adapter; only the encrypted record is stored under one key. */
class SharedPreferencesModelConfigStorage(
  context: Context,
  prefsName: String = DEFAULT_PREFS_NAME,
) : ModelConfigStorage {
  private val prefs = context.applicationContext.getSharedPreferences(prefsName, Context.MODE_PRIVATE)

  override fun read(): StoredRecord = try {
    val value = prefs.getString(KEY_RECORD, null)
    if (value == null) StoredRecord.Absent else StoredRecord.Present(value)
  } catch (e: Exception) {
    StoredRecord.Unreadable
  }

  override fun write(payload: String): Boolean = try {
    val previous = runCatching { prefs.getString(KEY_RECORD, null) }.getOrNull()
    val saved = prefs.edit().putString(KEY_RECORD, payload).commit()
    if (!saved) {
      val restore = prefs.edit()
      if (previous == null) restore.remove(KEY_RECORD) else restore.putString(KEY_RECORD, previous)
      restore.commit()
    }
    saved
  } catch (e: Exception) {
    false
  }

  override fun remove(): Boolean = try {
    prefs.edit().remove(KEY_RECORD).commit()
  } catch (e: Exception) {
    false
  }

  private companion object {
    const val DEFAULT_PREFS_NAME = "xpin_model_config"
    const val KEY_RECORD = "config_v1"
  }
}

/** Android entry point wiring Keystore encryption and private preferences. */
object AndroidModelConfig {
  fun open(context: Context): ModelConfigRepository =
    ModelConfigRepository(
      storage = SharedPreferencesModelConfigStorage(context),
      cipher = KeystoreModelSecretCipher(),
    )
}
