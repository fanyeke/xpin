package com.xpin.items

/** Lifecycle of an app-internal item. Completed and cancelled items are final. */
enum class ItemStatus(val wire: String) {
  ACTIVE("active"),
  COMPLETED("completed"),
  CANCELLED("cancelled");

  companion object {
    fun fromWire(value: String): ItemStatus? = entries.firstOrNull { it.wire == value }
  }
}

/**
 * Trust boundary of an item command. Only manual actions and tool calls already confirmed as the
 * owner's explicit instruction may mutate items.
 */
enum class ItemRequestSource(val wire: String) {
  /** Direct user action in the app (second screen). */
  MANUAL("manual"),

  /** Tool call attributed to an explicit instruction from the phone owner. */
  CONFIRMED_TOOL("confirmed_tool"),

  /** Imported text, third-party speech or a model guess: never executes. */
  UNTRUSTED("untrusted"),

  /** Ownership is unresolved and must be clarified with the user first. */
  AMBIGUOUS("ambiguous");

  companion object {
    fun fromWire(value: String): ItemRequestSource? = entries.firstOrNull { it.wire == value }
  }
}

/** Deterministic refusal codes. Rejections never mutate an item. */
enum class ItemRejection(val wire: String) {
  INVALID_REQUEST("invalid_request"),
  UNTRUSTED_SOURCE("untrusted_source"),
  NEEDS_CONFIRMATION("needs_confirmation"),
  NOT_FOUND("not_found"),
  STALE_REVISION("stale_revision"),
  ALREADY_FINAL("already_final"),
  OPERATION_ID_REUSED("operation_id_reused"),
  SOURCE_EVENT_CONFLICT("source_event_conflict");

  companion object {
    fun fromWire(value: String): ItemRejection? = entries.firstOrNull { it.wire == value }
  }
}

/**
 * One app-internal item. [dueAtMs] is an explicit local appointment stored as a UTC instant with
 * the time zone and offset captured when it was saved; undated items leave all due fields null.
 */
data class Item(
  val itemId: String,
  val title: String,
  val dueAtMs: Long?,
  val dueZoneId: String?,
  val dueOffsetMinutes: Int?,
  val status: ItemStatus,
  val revision: Int,
  val createdAtMs: Long,
  val updatedAtMs: Long,
  val sourceEventId: String?,
)

/** Mutating commands are keyed by a stable operation ID and carry an ownership trust boundary. */
sealed interface ItemCommand {
  val operationId: String
  val source: ItemRequestSource
  val sourceEventId: String?
}

/** Creates an active item. A timed item requires a valid IANA time zone. */
data class CreateItemCommand(
  override val operationId: String,
  val title: String,
  val dueAtMs: Long? = null,
  val dueZoneId: String? = null,
  override val source: ItemRequestSource = ItemRequestSource.MANUAL,
  override val sourceEventId: String? = null,
) : ItemCommand

/** Completes the single candidate item only when it is still at [expectedRevision]. */
data class CompleteItemCommand(
  override val operationId: String,
  val candidateItemIds: List<String>,
  val expectedRevision: Int,
  override val source: ItemRequestSource = ItemRequestSource.MANUAL,
  override val sourceEventId: String? = null,
) : ItemCommand

/** Cancels the single candidate item only when it is still at [expectedRevision]. */
data class CancelItemCommand(
  override val operationId: String,
  val candidateItemIds: List<String>,
  val expectedRevision: Int,
  override val source: ItemRequestSource = ItemRequestSource.MANUAL,
  override val sourceEventId: String? = null,
) : ItemCommand

/**
 * Result of a command. Replays return the originally stored result with [replayed] set; rejections
 * expose the current item when the refusal was a revision or final-state conflict.
 */
sealed interface ItemCommandResult {
  val operationId: String
  val replayed: Boolean

  data class Applied(
    override val operationId: String,
    val item: Item,
    override val replayed: Boolean = false,
  ) : ItemCommandResult

  data class Rejected(
    override val operationId: String,
    val reason: ItemRejection,
    val current: Item? = null,
    override val replayed: Boolean = false,
  ) : ItemCommandResult
}
