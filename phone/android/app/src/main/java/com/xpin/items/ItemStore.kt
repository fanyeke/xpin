package com.xpin.items

import com.xpin.recording.AndroidSqlDatabase
import com.xpin.recording.Clock
import com.xpin.recording.SqlDatabase
import com.xpin.recording.SystemWallClock
import java.io.File
import java.util.TimeZone
import java.util.UUID

/**
 * SQLite-backed app-internal item store. Android uses [AndroidSqlDatabase]; JVM tests use the real
 * SQLite JDBC driver through the same [SqlDatabase] seam.
 *
 * Every command runs in one transaction that stores the item change and the operation result
 * together. The operation ID is the idempotency key, and the request fingerprint detects a reused
 * ID with different input. A non-null source event ID also deduplicates retries that produce a new
 * operation ID, while distinct intents get their own operation ID and item.
 */
class ItemStore(
  private val db: SqlDatabase,
  private val clock: Clock = SystemWallClock,
) {
  init {
    synchronized(LOCK) {
      db.exec(CREATE_ITEMS)
      db.exec(CREATE_OPERATIONS)
    }
  }

  fun get(itemId: String): Item? = synchronized(LOCK) {
    db.query("SELECT $ITEM_COLUMNS FROM items WHERE item_id = ?", listOf(itemId))
      .firstOrNull()
      ?.let { mapItem(it, 0) }
  }

  /** Lists items for the calendar screen. Pass a status to filter; ordering is stable. */
  fun items(status: ItemStatus? = null): List<Item> = synchronized(LOCK) {
    val where = if (status == null) "" else " WHERE status = ?"
    val args = if (status == null) emptyList() else listOf(status.wire)
    db.query(
      "SELECT $ITEM_COLUMNS FROM items$where " +
        "ORDER BY CASE WHEN due_at_ms IS NULL THEN 1 ELSE 0 END, due_at_ms, created_at_ms, item_id",
      args,
    ).map { mapItem(it, 0) }
  }

  /**
   * Executes [command] atomically. Validation and trust refusals are stored as operation results,
   * so retrying the same operation ID replays the same decision. Different input under the same
   * operation ID is rejected without overwriting the stored result or the item.
   */
  fun execute(command: ItemCommand): ItemCommandResult {
    if (command.operationId.isBlank()) {
      return ItemCommandResult.Rejected(command.operationId, ItemRejection.INVALID_REQUEST)
    }
    val fingerprint = fingerprint(command)
    return synchronized(LOCK) {
      var result: ItemCommandResult? = null
      db.transaction {
        val existing = findOperation(command.operationId)
        if (existing != null) {
          result = if (existing.fingerprint == fingerprint) {
            existing.outcome.toResult(command.operationId, replayed = true)
          } else {
            ItemCommandResult.Rejected(
              operationId = command.operationId,
              reason = ItemRejection.OPERATION_ID_REUSED,
              current = existing.outcome.item,
            )
          }
        } else {
          val validation = validate(command)
          if (validation != null) {
            val now = clock.nowMs()
            val outcome = StoredOutcome.rejected(validation)
            insertOperation(command.operationId, fingerprint, null, outcome, now)
            result = outcome.toResult(command.operationId, replayed = false)
          } else {
            val dedupKey = dedupKey(command)
            val bySource = dedupKey?.let { findOperationByDedupKey(it) }
            if (bySource != null) {
              val now = clock.nowMs()
              if (bySource.fingerprint == fingerprint) {
                // Keep the alias operation ID reserved so reusing it later is detected.
                insertOperation(command.operationId, fingerprint, null, bySource.outcome, now)
                result = bySource.outcome.toResult(command.operationId, replayed = true)
              } else {
                val outcome = StoredOutcome.rejected(ItemRejection.SOURCE_EVENT_CONFLICT)
                insertOperation(command.operationId, fingerprint, null, outcome, now)
                result = outcome.toResult(command.operationId, replayed = false)
              }
            } else {
              val now = clock.nowMs()
              val outcome = mutate(command, now)
              val storedDedupKey = if (outcome.kind == StoredKind.APPLIED) dedupKey else null
              insertOperation(command.operationId, fingerprint, storedDedupKey, outcome, now)
              result = outcome.toResult(command.operationId, replayed = false)
            }
          }
        }
      }
      result ?: error("item command produced no result")
    }
  }

  private fun validate(command: ItemCommand): ItemRejection? {
    when (command.source) {
      ItemRequestSource.UNTRUSTED -> return ItemRejection.UNTRUSTED_SOURCE
      ItemRequestSource.AMBIGUOUS -> return ItemRejection.NEEDS_CONFIRMATION
      ItemRequestSource.MANUAL, ItemRequestSource.CONFIRMED_TOOL -> Unit
    }
    val eventId = command.sourceEventId
    if (eventId != null && eventId.isBlank()) {
      return ItemRejection.INVALID_REQUEST
    }
    return when (command) {
      is CreateItemCommand -> validateCreate(command)
      is CompleteItemCommand -> validateTransition(command.candidateItemIds, command.expectedRevision)
      is CancelItemCommand -> validateTransition(command.candidateItemIds, command.expectedRevision)
    }
  }

  private fun validateCreate(command: CreateItemCommand): ItemRejection? {
    if (command.title.trim().isEmpty()) return ItemRejection.INVALID_REQUEST
    if (command.dueAtMs == null) {
      if (command.dueZoneId != null) return ItemRejection.INVALID_REQUEST
    } else {
      val zoneId = command.dueZoneId?.trim()
      if (zoneId.isNullOrEmpty() || !isValidZone(zoneId)) return ItemRejection.INVALID_REQUEST
    }
    return null
  }

  private fun validateTransition(candidateItemIds: List<String>, expectedRevision: Int): ItemRejection? {
    if (expectedRevision <= 0) return ItemRejection.INVALID_REQUEST
    if (candidateItemIds.any { it.isBlank() }) return ItemRejection.INVALID_REQUEST
    return null
  }

  private fun mutate(command: ItemCommand, now: Long): StoredOutcome = when (command) {
    is CreateItemCommand -> createItem(command, now)
    is CompleteItemCommand -> transition(
      command.candidateItemIds,
      command.expectedRevision,
      ItemStatus.COMPLETED,
      now,
    )
    is CancelItemCommand -> transition(
      command.candidateItemIds,
      command.expectedRevision,
      ItemStatus.CANCELLED,
      now,
    )
  }

  private fun createItem(command: CreateItemCommand, now: Long): StoredOutcome {
    val zoneId = command.dueZoneId?.trim()
    val offsetMinutes = if (command.dueAtMs != null) {
      TimeZone.getTimeZone(zoneId).getOffset(command.dueAtMs) / 60_000
    } else {
      null
    }
    val item = Item(
      itemId = "item-" + UUID.randomUUID(),
      title = command.title.trim(),
      dueAtMs = command.dueAtMs,
      dueZoneId = if (command.dueAtMs == null) null else zoneId,
      dueOffsetMinutes = offsetMinutes,
      status = ItemStatus.ACTIVE,
      revision = 1,
      createdAtMs = now,
      updatedAtMs = now,
      sourceEventId = command.sourceEventId,
    )
    db.update(
      "INSERT INTO items ($ITEM_COLUMNS) VALUES (?,?,?,?,?,?,?,?,?,?)",
      itemArgs(item),
    )
    return StoredOutcome.applied(item)
  }

  private fun transition(
    candidateItemIds: List<String>,
    expectedRevision: Int,
    targetStatus: ItemStatus,
    now: Long,
  ): StoredOutcome {
    val distinct = candidateItemIds.distinct()
    if (distinct.isEmpty()) return StoredOutcome.rejected(ItemRejection.NOT_FOUND)
    if (distinct.size > 1) return StoredOutcome.rejected(ItemRejection.NEEDS_CONFIRMATION)
    val itemId = distinct.single()
    val current = findItem(itemId) ?: return StoredOutcome.rejected(ItemRejection.NOT_FOUND)
    if (current.revision != expectedRevision) {
      return StoredOutcome.rejected(ItemRejection.STALE_REVISION, current)
    }
    if (current.status != ItemStatus.ACTIVE) {
      return StoredOutcome.rejected(ItemRejection.ALREADY_FINAL, current)
    }
    val updated = current.copy(
      status = targetStatus,
      revision = current.revision + 1,
      updatedAtMs = now,
    )
    val changed = db.update(
      "UPDATE items SET status = ?, revision = ?, updated_at_ms = ? " +
        "WHERE item_id = ? AND revision = ? AND status = ?",
      listOf(
        targetStatus.wire,
        updated.revision,
        now,
        itemId,
        expectedRevision,
        ItemStatus.ACTIVE.wire,
      ),
    )
    if (changed != 1) error("item transition did not update $itemId")
    return StoredOutcome.applied(updated)
  }

  private fun findItem(itemId: String): Item? =
    db.query("SELECT $ITEM_COLUMNS FROM items WHERE item_id = ?", listOf(itemId))
      .firstOrNull()
      ?.let { mapItem(it, 0) }

  private fun findOperation(operationId: String): StoredOperation? =
    db.query("$OPERATION_SELECT WHERE operation_id = ?", listOf(operationId))
      .firstOrNull()
      ?.let { mapOperation(it) }

  private fun findOperationByDedupKey(dedupKey: String): StoredOperation? =
    db.query("$OPERATION_SELECT WHERE source_dedup_key = ?", listOf(dedupKey))
      .firstOrNull()
      ?.let { mapOperation(it) }

  private fun insertOperation(
    operationId: String,
    fingerprint: String,
    dedupKey: String?,
    outcome: StoredOutcome,
    now: Long,
  ) {
    val item = outcome.item
    db.update(
      "INSERT INTO item_operations (operation_id, fingerprint, source_dedup_key, outcome, " +
        "error_code, $OPERATION_ITEM_COLUMNS, recorded_at_ms) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      listOf(
        operationId,
        fingerprint,
        dedupKey,
        outcome.kind.wire,
        outcome.reason?.wire,
        item?.itemId,
        item?.title,
        item?.dueAtMs,
        item?.dueZoneId,
        item?.dueOffsetMinutes,
        item?.status?.wire,
        item?.revision,
        item?.createdAtMs,
        item?.updatedAtMs,
        item?.sourceEventId,
        now,
      ),
    )
  }

  private fun itemArgs(item: Item): List<Any?> = listOf(
    item.itemId,
    item.title,
    item.dueAtMs,
    item.dueZoneId,
    item.dueOffsetMinutes,
    item.status.wire,
    item.revision,
    item.createdAtMs,
    item.updatedAtMs,
    item.sourceEventId,
  )

  private fun mapItem(row: Array<Any?>, offset: Int): Item = Item(
    itemId = row[offset] as String,
    title = row[offset + 1] as String,
    dueAtMs = (row[offset + 2] as? Number)?.toLong(),
    dueZoneId = row[offset + 3] as? String,
    dueOffsetMinutes = (row[offset + 4] as? Number)?.toInt(),
    status = ItemStatus.fromWire(row[offset + 5] as String)
      ?: error("unknown item status: ${row[offset + 5]}"),
    revision = (row[offset + 6] as Number).toInt(),
    createdAtMs = (row[offset + 7] as Number).toLong(),
    updatedAtMs = (row[offset + 8] as Number).toLong(),
    sourceEventId = row[offset + 9] as? String,
  )

  private fun mapOperation(row: Array<Any?>): StoredOperation = StoredOperation(
    operationId = row[0] as String,
    fingerprint = row[1] as String,
    outcome = StoredOutcome(
      kind = StoredKind.fromWire(row[2] as String)
        ?: error("unknown operation outcome: ${row[2]}"),
      reason = (row[3] as? String)?.let {
        ItemRejection.fromWire(it) ?: error("unknown rejection code: $it")
      },
      item = if (row[4] == null) null else mapItem(row, 4),
    ),
  )

  private fun fingerprint(command: ItemCommand): String = buildString {
    append(actionOf(command).wire).append(';')
    append(command.source.wire).append(';')
    append(encode(command.sourceEventId)).append(';')
    when (command) {
      is CreateItemCommand -> {
        append(encode(command.title)).append(';')
        append(command.dueAtMs?.toString() ?: "N").append(';')
        append(encode(command.dueZoneId))
      }
      is CompleteItemCommand -> {
        append(command.expectedRevision).append(';')
        append("L${command.candidateItemIds.size};")
        command.candidateItemIds.forEach { append(encode(it)) }
      }
      is CancelItemCommand -> {
        append(command.expectedRevision).append(';')
        append("L${command.candidateItemIds.size};")
        command.candidateItemIds.forEach { append(encode(it)) }
      }
    }
  }

  private fun dedupKey(command: ItemCommand): String? {
    val eventId = command.sourceEventId ?: return null
    val target = when (command) {
      is CreateItemCommand -> ""
      is CompleteItemCommand -> command.candidateItemIds.distinct().sorted().joinToString("\u0000")
      is CancelItemCommand -> command.candidateItemIds.distinct().sorted().joinToString("\u0000")
    }
    return encode(eventId) + encode(actionOf(command).wire) + encode(target)
  }

  private fun encode(value: String?): String =
    if (value == null) "N;" else "S${value.length}:$value;"

  private fun actionOf(command: ItemCommand): ActionKind = when (command) {
    is CreateItemCommand -> ActionKind.CREATE
    is CompleteItemCommand -> ActionKind.COMPLETE
    is CancelItemCommand -> ActionKind.CANCEL
  }

  private fun isValidZone(zoneId: String): Boolean {
    val zone = TimeZone.getTimeZone(zoneId)
    return zoneId in availableZoneIds || zone.id == zoneId
  }

  private enum class ActionKind(val wire: String) {
    CREATE("create"),
    COMPLETE("complete"),
    CANCEL("cancel"),
  }

  private enum class StoredKind(val wire: String) {
    APPLIED("applied"),
    REJECTED("rejected");

    companion object {
      fun fromWire(value: String): StoredKind? = entries.firstOrNull { it.wire == value }
    }
  }

  private data class StoredOutcome(
    val kind: StoredKind,
    val reason: ItemRejection?,
    val item: Item?,
  ) {
    fun toResult(operationId: String, replayed: Boolean): ItemCommandResult = when (kind) {
      StoredKind.APPLIED -> ItemCommandResult.Applied(
        operationId = operationId,
        item = item ?: error("applied operation has no item snapshot"),
        replayed = replayed,
      )
      StoredKind.REJECTED -> ItemCommandResult.Rejected(
        operationId = operationId,
        reason = reason ?: error("rejected operation has no reason"),
        current = item,
        replayed = replayed,
      )
    }

    companion object {
      fun applied(item: Item): StoredOutcome = StoredOutcome(StoredKind.APPLIED, null, item)

      fun rejected(reason: ItemRejection, current: Item? = null): StoredOutcome =
        StoredOutcome(StoredKind.REJECTED, reason, current)
    }
  }

  private data class StoredOperation(
    val operationId: String,
    val fingerprint: String,
    val outcome: StoredOutcome,
  )

  companion object {
    /** Serializes local writers, matching SQLite's single-writer model across store instances. */
    private val LOCK = Any()

    private val availableZoneIds: Set<String> by lazy { TimeZone.getAvailableIDs().toSet() }

    /** Production entry point backed by Android's SQLite implementation. */
    fun open(file: File, clock: Clock = SystemWallClock): ItemStore =
      ItemStore(AndroidSqlDatabase(file), clock)

    private const val ITEM_COLUMNS =
      "item_id, title, due_at_ms, due_zone_id, due_offset_minutes, status, revision, " +
        "created_at_ms, updated_at_ms, source_event_id"

    private const val OPERATION_ITEM_COLUMNS =
      "result_item_id, result_title, result_due_at_ms, result_due_zone_id, " +
        "result_due_offset_minutes, result_status, result_revision, result_created_at_ms, " +
        "result_updated_at_ms, result_source_event_id"

    private const val OPERATION_SELECT =
      "SELECT operation_id, fingerprint, outcome, error_code, $OPERATION_ITEM_COLUMNS " +
        "FROM item_operations"

    private const val CREATE_ITEMS = """
      CREATE TABLE IF NOT EXISTS items (
        item_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        due_at_ms INTEGER,
        due_zone_id TEXT,
        due_offset_minutes INTEGER,
        status TEXT NOT NULL,
        revision INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        source_event_id TEXT
      )
    """

    private const val CREATE_OPERATIONS = """
      CREATE TABLE IF NOT EXISTS item_operations (
        operation_id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        source_dedup_key TEXT UNIQUE,
        outcome TEXT NOT NULL,
        error_code TEXT,
        result_item_id TEXT,
        result_title TEXT,
        result_due_at_ms INTEGER,
        result_due_zone_id TEXT,
        result_due_offset_minutes INTEGER,
        result_status TEXT,
        result_revision INTEGER,
        result_created_at_ms INTEGER,
        result_updated_at_ms INTEGER,
        result_source_event_id TEXT,
        recorded_at_ms INTEGER NOT NULL
      )
    """
  }
}
