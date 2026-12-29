package com.xpin.recording

import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * Real SQLite for JVM tests: opens a database file with sqlite-jdbc so the queue's SQL statements
 * are exercised by the same engine shape the phone uses, including persistence across reopen.
 */
internal class JdbcSqlDatabase private constructor(private val connection: Connection) : SqlDatabase {
  override fun exec(sql: String) {
    connection.createStatement().use { it.execute(sql) }
  }

  override fun update(sql: String, args: List<Any?>): Int {
    connection.prepareStatement(sql).use { statement ->
      args.forEachIndexed { index, arg -> statement.setObject(index + 1, arg) }
      return statement.executeUpdate()
    }
  }

  override fun query(sql: String, args: List<Any?>): List<Array<Any?>> {
    connection.prepareStatement(sql).use { statement ->
      args.forEachIndexed { index, arg -> statement.setObject(index + 1, arg) }
      statement.executeQuery().use { result ->
        val columnCount = result.metaData.columnCount
        val rows = mutableListOf<Array<Any?>>()
        while (result.next()) {
          val row = arrayOfNulls<Any?>(columnCount)
          for (i in 0 until columnCount) {
            row[i] = result.getObject(i + 1)
          }
          rows += row
        }
        return rows
      }
    }
  }

  override fun transaction(block: () -> Unit) {
    val previous = connection.autoCommit
    connection.autoCommit = false
    try {
      block()
      connection.commit()
    } catch (e: Exception) {
      connection.rollback()
      throw e
    } finally {
      connection.autoCommit = previous
    }
  }

  override fun close() {
    connection.close()
  }

  companion object {
    fun open(file: File): JdbcSqlDatabase {
      Class.forName("org.sqlite.JDBC")
      val connection = DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}")
      return JdbcSqlDatabase(connection)
    }
  }
}
