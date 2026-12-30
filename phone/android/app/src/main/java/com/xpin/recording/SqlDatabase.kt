package com.xpin.recording

import android.database.sqlite.SQLiteDatabase
import java.io.File

/**
 * Minimal SQL seam so the queue's SQL runs unchanged on Android's `SQLiteDatabase` and on a real
 * SQLite JDBC driver in JVM unit tests. Arguments are bound with `?`; results come back as rows of
 * `String`, `Long` or null.
 */
interface SqlDatabase {
  fun exec(sql: String)

  fun update(sql: String, args: List<Any?> = emptyList()): Int

  fun query(sql: String, args: List<Any?> = emptyList()): List<Array<Any?>>

  fun transaction(block: () -> Unit)

  fun close()
}

/** `android.database.sqlite` implementation used by the recorder service. */
class AndroidSqlDatabase(file: File) : SqlDatabase {
  private val db: SQLiteDatabase = SQLiteDatabase.openOrCreateDatabase(file, null)

  override fun exec(sql: String) {
    db.execSQL(sql)
  }

  override fun update(sql: String, args: List<Any?>): Int {
    val statement = db.compileStatement(sql)
    try {
      args.forEachIndexed { index, arg ->
        val position = index + 1
        when (arg) {
          null -> statement.bindNull(position)
          is Long -> statement.bindLong(position, arg)
          is Int -> statement.bindLong(position, arg.toLong())
          is Boolean -> statement.bindLong(position, if (arg) 1L else 0L)
          else -> statement.bindString(position, arg.toString())
        }
      }
      return statement.executeUpdateDelete()
    } finally {
      statement.close()
    }
  }

  override fun query(sql: String, args: List<Any?>): List<Array<Any?>> {
    val selectionArgs = args.map { it?.toString() }.toTypedArray()
    val rows = mutableListOf<Array<Any?>>()
    db.rawQuery(sql, selectionArgs).use { cursor ->
      val columnCount = cursor.columnCount
      while (cursor.moveToNext()) {
        val row = arrayOfNulls<Any?>(columnCount)
        for (i in 0 until columnCount) {
          row[i] = when (cursor.getType(i)) {
            android.database.Cursor.FIELD_TYPE_NULL -> null
            android.database.Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(i)
            android.database.Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(i).toLong()
            else -> cursor.getString(i)
          }
        }
        rows += row
      }
    }
    return rows
  }

  override fun transaction(block: () -> Unit) {
    db.beginTransaction()
    try {
      block()
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  override fun close() {
    db.close()
  }
}
