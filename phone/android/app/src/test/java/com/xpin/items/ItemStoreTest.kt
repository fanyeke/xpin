package com.xpin.items

import com.xpin.recording.Clock
import com.xpin.recording.JdbcSqlDatabase
import com.xpin.recording.SqlDatabase
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ItemStoreTest {
  @get:Rule
  val temp = TemporaryFolder()

  private val openDbs = mutableListOf<JdbcSqlDatabase>()

  @After
  fun tearDown() {
    openDbs.forEach { runCatching { it.close() } }
    openDbs.clear()
  }

  private fun open(file: File = File(temp.root, "items.db")): JdbcSqlDatabase =
    JdbcSqlDatabase.open(file).also { openDbs += it }

  private fun close(db: JdbcSqlDatabase) {
    openDbs.remove(db)
    db.close()
  }

  private class MutableClock(var now: Long) : Clock {
    override fun nowMs(): Long = now
  }

  private fun create(
    operationId: String,
    title: String = "交资料",
    dueAtMs: Long? = null,
    dueZoneId: String? = null,
    source: ItemRequestSource = ItemRequestSource.MANUAL,
    sourceEventId: String? = null,
  ) = CreateItemCommand(
    operationId = operationId,
    title = title,
    dueAtMs = dueAtMs,
    dueZoneId = dueZoneId,
    source = source,
    sourceEventId = sourceEventId,
  )

  private fun complete(
    operationId: String,
    itemId: String,
    expectedRevision: Int,
    source: ItemRequestSource = ItemRequestSource.MANUAL,
    sourceEventId: String? = null,
  ) = CompleteItemCommand(
    operationId = operationId,
    candidateItemIds = listOf(itemId),
    expectedRevision = expectedRevision,
    source = source,
    sourceEventId = sourceEventId,
  )

  private fun cancel(
    operationId: String,
    itemId: String,
    expectedRevision: Int,
    source: ItemRequestSource = ItemRequestSource.MANUAL,
    sourceEventId: String? = null,
  ) = CancelItemCommand(
    operationId = operationId,
    candidateItemIds = listOf(itemId),
    expectedRevision = expectedRevision,
    source = source,
    sourceEventId = sourceEventId,
  )

  private fun applied(result: ItemCommandResult): ItemCommandResult.Applied =
    result as? ItemCommandResult.Applied ?: error("expected applied, got $result")

  private fun rejected(result: ItemCommandResult): ItemCommandResult.Rejected =
    result as? ItemCommandResult.Rejected ?: error("expected rejected, got $result")

  private fun operationCount(db: SqlDatabase): Int =
    (db.query("SELECT COUNT(*) FROM item_operations").single()[0] as Number).toInt()

  @Test
  fun `create read and reopen keep the item and replay the stored result`() {
    val file = File(temp.root, "items.db")
    val db = open(file)
    val clock = MutableClock(1_000L)
    val store = ItemStore(db, clock)
    val dueAtMs = 1_800_000_000_000L
    val command = create(
      operationId = "op-create-1",
      title = "交资料",
      dueAtMs = dueAtMs,
      dueZoneId = "Asia/Shanghai",
      sourceEventId = "msg-1",
    )

    val first = applied(store.execute(command))
    assertEquals("交资料", first.item.title)
    assertEquals(dueAtMs, first.item.dueAtMs)
    assertEquals("Asia/Shanghai", first.item.dueZoneId)
    assertEquals(480, first.item.dueOffsetMinutes)
    assertEquals(ItemStatus.ACTIVE, first.item.status)
    assertEquals(1, first.item.revision)
    assertEquals(1_000L, first.item.createdAtMs)
    assertEquals(1_000L, first.item.updatedAtMs)
    assertEquals("msg-1", first.item.sourceEventId)
    assertFalse(first.replayed)
    assertEquals(first.item, store.get(first.item.itemId))
    assertEquals(listOf(first.item), store.items())
    assertEquals(listOf(first.item), store.items(ItemStatus.ACTIVE))

    close(db)
    val reopenedDb = open(file)
    clock.now = 9_999L
    val reopened = ItemStore(reopenedDb, clock)

    assertEquals(first.item, reopened.get(first.item.itemId))
    assertEquals(listOf(first.item), reopened.items())
    val replay = applied(reopened.execute(command))
    assertTrue(replay.replayed)
    assertEquals(first.item, replay.item)
    assertEquals(1, reopened.items().size)
    assertEquals(1, operationCount(reopenedDb))
  }

  @Test
  fun `complete and cancel advance revision and old revisions cannot overwrite final state`() {
    val db = open()
    val clock = MutableClock(1_000L)
    val store = ItemStore(db, clock)
    val first = applied(store.execute(create("op-create-a", title = "交资料"))).item
    val second = applied(store.execute(create("op-create-b", title = "还书"))).item

    clock.now = 2_000L
    val completed = applied(store.execute(complete("op-complete-a", first.itemId, 1)))
    assertEquals(first.itemId, completed.item.itemId)
    assertEquals(ItemStatus.COMPLETED, completed.item.status)
    assertEquals(2, completed.item.revision)
    assertEquals(2_000L, completed.item.updatedAtMs)
    assertFalse(completed.replayed)

    val cancelled = applied(store.execute(cancel("op-cancel-b", second.itemId, 1)))
    assertEquals(ItemStatus.CANCELLED, cancelled.item.status)
    assertEquals(2, cancelled.item.revision)

    // Retrying the same operation returns the stored result without touching the item again.
    clock.now = 3_000L
    val retry = applied(store.execute(complete("op-complete-a", first.itemId, 1)))
    assertTrue(retry.replayed)
    assertEquals(completed.item, retry.item)
    assertEquals(2, store.get(first.itemId)!!.revision)

    // Replaying the original create still returns the original snapshot, not the current state.
    val createReplay = applied(store.execute(create("op-create-a", title = "交资料")))
    assertTrue(createReplay.replayed)
    assertEquals(ItemStatus.ACTIVE, createReplay.item.status)
    assertEquals(1, createReplay.item.revision)

    // Stale revisions return the current state and never restore an older status.
    val staleComplete = rejected(store.execute(complete("op-complete-stale", first.itemId, 1)))
    assertEquals(ItemRejection.STALE_REVISION, staleComplete.reason)
    assertEquals(ItemStatus.COMPLETED, staleComplete.current!!.status)
    assertEquals(2, staleComplete.current.revision)
    val staleCancel = rejected(store.execute(cancel("op-cancel-stale", first.itemId, 1)))
    assertEquals(ItemRejection.STALE_REVISION, staleCancel.reason)
    assertEquals(ItemStatus.COMPLETED, store.get(first.itemId)!!.status)

    // Matching revision on a final item still refuses a second transition.
    val alreadyDone = rejected(store.execute(complete("op-complete-again", first.itemId, 2)))
    assertEquals(ItemRejection.ALREADY_FINAL, alreadyDone.reason)
    assertEquals(ItemStatus.COMPLETED, alreadyDone.current!!.status)
    val cancelDone = rejected(store.execute(cancel("op-cancel-done", first.itemId, 2)))
    assertEquals(ItemRejection.ALREADY_FINAL, cancelDone.reason)
    assertEquals(2, store.get(first.itemId)!!.revision)

    assertEquals(listOf(completed.item), store.items(ItemStatus.COMPLETED))
    assertEquals(listOf(cancelled.item), store.items(ItemStatus.CANCELLED))
    assertTrue(store.items(ItemStatus.ACTIVE).isEmpty())
  }

  @Test
  fun `reused operation id with different input is rejected without mutation`() {
    val db = open()
    val store = ItemStore(db, MutableClock(1_000L))
    val original = applied(
      store.execute(
        create(
          "op-create-1",
          title = "交资料",
          dueAtMs = 1_800_000_000_000L,
          dueZoneId = "Asia/Shanghai",
        ),
      ),
    ).item

    val changedCreate = rejected(
      store.execute(
        create(
          "op-create-1",
          title = "改了标题",
          dueAtMs = 1_800_000_000_000L,
          dueZoneId = "Asia/Shanghai",
        ),
      ),
    )
    assertEquals(ItemRejection.OPERATION_ID_REUSED, changedCreate.reason)
    assertEquals(listOf(original), store.items())

    val done = applied(store.execute(complete("op-complete-1", original.itemId, 1))).item
    val reusedComplete = rejected(
      store.execute(complete("op-complete-1", original.itemId, 2)),
    )
    assertEquals(ItemRejection.OPERATION_ID_REUSED, reusedComplete.reason)
    assertEquals(done, store.get(original.itemId))
  }

  @Test
  fun `untrusted ambiguous and invalid requests never mutate items`() {
    val db = open()
    val store = ItemStore(db, MutableClock(1_000L))

    val untrusted = rejected(
      store.execute(create("op-untrusted", source = ItemRequestSource.UNTRUSTED)),
    )
    assertEquals(ItemRejection.UNTRUSTED_SOURCE, untrusted.reason)
    val untrustedReplay = rejected(
      store.execute(create("op-untrusted", source = ItemRequestSource.UNTRUSTED)),
    )
    assertTrue(untrustedReplay.replayed)
    assertEquals(ItemRejection.UNTRUSTED_SOURCE, untrustedReplay.reason)

    val ambiguousSource = rejected(
      store.execute(create("op-ambiguous-source", source = ItemRequestSource.AMBIGUOUS)),
    )
    assertEquals(ItemRejection.NEEDS_CONFIRMATION, ambiguousSource.reason)

    val blankTitle = rejected(store.execute(create("op-blank-title", title = "   ")))
    assertEquals(ItemRejection.INVALID_REQUEST, blankTitle.reason)
    val missingZone = rejected(
      store.execute(create("op-missing-zone", dueAtMs = 1_800_000_000_000L)),
    )
    assertEquals(ItemRejection.INVALID_REQUEST, missingZone.reason)
    val zoneWithoutDue = rejected(
      store.execute(create("op-zone-only", dueZoneId = "Asia/Shanghai")),
    )
    assertEquals(ItemRejection.INVALID_REQUEST, zoneWithoutDue.reason)
    val unknownZone = rejected(
      store.execute(
        create(
          "op-unknown-zone",
          dueAtMs = 1_800_000_000_000L,
          dueZoneId = "Mars/Phobos",
        ),
      ),
    )
    assertEquals(ItemRejection.INVALID_REQUEST, unknownZone.reason)
    assertTrue(store.items().isEmpty())

    val first = applied(store.execute(create("op-create-1", title = "交资料"))).item
    val second = applied(store.execute(create("op-create-2", title = "交资料"))).item
    val ambiguousTarget = rejected(
      store.execute(
        CompleteItemCommand(
          operationId = "op-ambiguous-target",
          candidateItemIds = listOf(first.itemId, second.itemId),
          expectedRevision = 1,
          source = ItemRequestSource.MANUAL,
        ),
      ),
    )
    assertEquals(ItemRejection.NEEDS_CONFIRMATION, ambiguousTarget.reason)
    assertEquals(ItemStatus.ACTIVE, store.get(first.itemId)!!.status)
    assertEquals(ItemStatus.ACTIVE, store.get(second.itemId)!!.status)
    assertEquals(1, store.get(first.itemId)!!.revision)
    assertEquals(1, store.get(second.itemId)!!.revision)

    val emptyTarget = rejected(
      store.execute(
        CompleteItemCommand(
          operationId = "op-empty-target",
          candidateItemIds = emptyList(),
          expectedRevision = 1,
          source = ItemRequestSource.MANUAL,
        ),
      ),
    )
    assertEquals(ItemRejection.NOT_FOUND, emptyTarget.reason)
    val missingTarget = rejected(store.execute(complete("op-missing-target", "missing", 1)))
    assertEquals(ItemRejection.NOT_FOUND, missingTarget.reason)
    val badRevision = rejected(store.execute(complete("op-bad-revision", first.itemId, 0)))
    assertEquals(ItemRejection.INVALID_REQUEST, badRevision.reason)
  }

  @Test
  fun `confirmed tool instruction creates and completes an item`() {
    val db = open()
    val store = ItemStore(db, MutableClock(1_000L))
    val created = applied(
      store.execute(
        create(
          operationId = "op-tool-create",
          title = "明早八点交资料",
          dueAtMs = 1_800_000_000_000L,
          dueZoneId = "Asia/Shanghai",
          source = ItemRequestSource.CONFIRMED_TOOL,
          sourceEventId = "msg-9",
        ),
      ),
    ).item
    assertEquals(ItemStatus.ACTIVE, created.status)
    assertEquals(480, created.dueOffsetMinutes)

    val completed = applied(
      store.execute(
        complete(
          operationId = "op-tool-complete",
          itemId = created.itemId,
          expectedRevision = 1,
          source = ItemRequestSource.CONFIRMED_TOOL,
          sourceEventId = "msg-10",
        ),
      ),
    )
    assertEquals(ItemStatus.COMPLETED, completed.item.status)
    assertEquals(2, completed.item.revision)
  }

  @Test
  fun `a failed operation write rolls back create and transition atomically`() {
    val db = open()
    val clock = MutableClock(1_000L)
    val failing = FailOnOperationInsert(db, failuresRemaining = 1)
    val store = ItemStore(failing, clock)

    assertThrows(Exception::class.java) {
      store.execute(create("op-rollback-create", title = "交资料"))
    }
    val reader = ItemStore(db, clock)
    assertTrue(reader.items().isEmpty())
    assertEquals(0, operationCount(db))

    val created = applied(store.execute(create("op-rollback-create", title = "交资料"))).item
    assertEquals(1, created.revision)

    failing.failuresRemaining = 1
    assertThrows(Exception::class.java) {
      store.execute(complete("op-rollback-complete", created.itemId, 1))
    }
    val afterRollback = store.get(created.itemId)!!
    assertEquals(ItemStatus.ACTIVE, afterRollback.status)
    assertEquals(1, afterRollback.revision)
    assertEquals(0, db.query(
      "SELECT COUNT(*) FROM item_operations WHERE operation_id = ?",
      listOf("op-rollback-complete"),
    ).single()[0].let { (it as Number).toInt() })

    val completed = applied(store.execute(complete("op-rollback-complete", created.itemId, 1)))
    assertEquals(ItemStatus.COMPLETED, completed.item.status)
    assertEquals(2, completed.item.revision)
  }

  @Test
  fun `duplicate concurrent writes for one operation create one item and share the result`() {
    val file = File(temp.root, "items.db")
    val dbA = open(file)
    val dbB = open(file)
    val storeA = ItemStore(dbA, MutableClock(1_000L))
    val storeB = ItemStore(dbB, MutableClock(1_000L))
    val command = create(
      operationId = "op-concurrent",
      title = "并发写入",
      dueAtMs = 1_800_000_000_000L,
      dueZoneId = "Asia/Shanghai",
    )
    val threads = 8
    val ready = CountDownLatch(threads)
    val start = CountDownLatch(1)
    val pool = Executors.newFixedThreadPool(threads)
    try {
      val futures = (0 until threads).map { index ->
        pool.submit<ItemCommandResult> {
          ready.countDown()
          start.await(5, TimeUnit.SECONDS)
          (if (index % 2 == 0) storeA else storeB).execute(command)
        }
      }
      assertTrue(ready.await(5, TimeUnit.SECONDS))
      start.countDown()
      val results = futures.map { applied(it.get(10, TimeUnit.SECONDS)) }

      assertEquals(1, results.map { it.item.itemId }.distinct().size)
      assertEquals(1, results.map { it.item.revision }.distinct().single())
      assertEquals(1, results.count { !it.replayed })
      assertEquals(threads - 1, results.count { it.replayed })
      assertTrue(results.all { it.item.title == "并发写入" })
      assertEquals(1, storeA.items().size)
      assertEquals(1, operationCount(dbA))
    } finally {
      pool.shutdownNow()
    }
  }

  @Test
  fun `source event dedup reuses the original result and rejects changed input`() {
    val db = open()
    val store = ItemStore(db, MutableClock(1_000L))
    val original = applied(
      store.execute(
        create(
          operationId = "op-source-a",
          title = "交资料",
          sourceEventId = "turn-1",
        ),
      ),
    ).item

    val duplicate = applied(
      store.execute(
        create(
          operationId = "op-source-b",
          title = "交资料",
          sourceEventId = "turn-1",
        ),
      ),
    )
    assertTrue(duplicate.replayed)
    assertEquals(original, duplicate.item)
    assertEquals(1, store.items().size)

    val conflict = rejected(
      store.execute(
        create(
          operationId = "op-source-c",
          title = "还书",
          sourceEventId = "turn-1",
        ),
      ),
    )
    assertEquals(ItemRejection.SOURCE_EVENT_CONFLICT, conflict.reason)
    assertEquals(1, store.items().size)

    // The alias operation id is still reserved: reusing it for another request is refused.
    val reusedAlias = rejected(
      store.execute(create(operationId = "op-source-b", title = "还书")),
    )
    assertEquals(ItemRejection.OPERATION_ID_REUSED, reusedAlias.reason)
  }

  @Test
  fun `distinct operation ids for separate intents create separate items`() {
    val db = open()
    val store = ItemStore(db, MutableClock(1_000L))
    val dueAtMs = 1_800_000_000_000L

    val first = applied(
      store.execute(
        create("op-intent-1", title = "交资料", dueAtMs = dueAtMs, dueZoneId = "Asia/Shanghai"),
      ),
    ).item
    val second = applied(
      store.execute(
        create("op-intent-2", title = "交资料", dueAtMs = dueAtMs, dueZoneId = "Asia/Shanghai"),
      ),
    ).item

    assertNotEquals(first.itemId, second.itemId)
    assertEquals(1, first.revision)
    assertEquals(1, second.revision)
    assertEquals(2, store.items().size)
    assertNull(store.get("missing"))
    assertNotNull(store.get(first.itemId))
  }

  private class FailOnOperationInsert(
    private val delegate: SqlDatabase,
    var failuresRemaining: Int,
  ) : SqlDatabase {
    override fun exec(sql: String) = delegate.exec(sql)

    override fun update(sql: String, args: List<Any?>): Int {
      if (failuresRemaining > 0 && sql.contains("INSERT INTO item_operations")) {
        failuresRemaining -= 1
        throw IllegalStateException("injected operation write failure")
      }
      return delegate.update(sql, args)
    }

    override fun query(sql: String, args: List<Any?>): List<Array<Any?>> =
      delegate.query(sql, args)

    override fun transaction(block: () -> Unit) = delegate.transaction(block)

    override fun close() = delegate.close()
  }
}
