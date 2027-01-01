package com.xpin.ui

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import kotlin.math.min

private data class IconSpec(
    val path: String,
    val fill: Boolean = false,
    val strokeWidth: Float = 1.55f,
)

private val iconPaths = mapOf(
    "clip" to IconSpec("M19 11l-8 8a5 5 0 0 1-7-7l9-9a3.6 3.6 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8"),
    "moon" to IconSpec("M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11Z"),
    "history" to IconSpec("M3 5v5h5 M3 10a9 9 0 1 1 2 8M12 7v5l3 2"),
    "plus" to IconSpec("M12 4v16M4 12h16"),
    "send" to IconSpec("M12 20V4M5 11l7-7 7 7"),
    "right" to IconSpec("M5 12h14m-6-6 6 6-6 6"),
    "back" to IconSpec("M20 12H4m7-7-7 7 7 7"),
    "bell" to IconSpec("M5 10q0-7 7-7t7 7v4l2 3H3l2-3z M10 20q2 2 4 0"),
    "clock" to IconSpec("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M12 6v6l4 2"),
    "voice" to IconSpec("M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4"),
    "layers" to IconSpec("M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5"),
    "cloud" to IconSpec("M7 18H6a4 4 0 0 1-1-8 7 7 0 0 1 14-1 5 5 0 0 1-1 9h-1m-5 3V11m-3 3 3-3 3 3"),
    "book" to IconSpec("M12 6Q8 3 2 5v14q5-2 10 1 5-3 10-1V5q-6-2-10 1v14"),
    "shoe" to IconSpec("M3 14q6 1 11-9l2 3 4-1 2 10-13 3H3q-3-3 0-6ZM2 17l7 .3 12-3M9 11l2 2m1-5 2 2"),
    "ticket" to IconSpec("M3 8l16-5 1 4q-3 2 1 4l1 4-16 5-1-4q3-2-1-4ZM14 5l1 3m1 3 1 4"),
    "trees" to IconSpec("M7 21v-9m10 9v-6M7 3C1 8 0 16 7 16s6-8 0-13ZM17 7c-5 4-6 11 0 11s5-7 0-11Z"),
    "note" to IconSpec("M6 3h14l-3 18H3zM9 8h7m-8 4h7m-8 4h5"),
    "bowl" to IconSpec("M2 12h20q-1 8-10 8T2 12ZM7 9q-3-2 1-5m4 5q-2-3 1-6m4 6q-2-2 1-5"),
    "save" to IconSpec("M6 3h12v18l-6-4-6 4z"),
    "sound" to IconSpec("M3 9h4l6-5v16l-6-5H3zm13-1q4 4 0 8m3-11q6 7 0 14"),
    "down" to IconSpec("M5 9l7 7 7-7"),
    "play" to IconSpec("M7 4v16l13-8Z", fill = true),
    "pause" to IconSpec("M8 5v14M16 5v14", strokeWidth = 3f),
    "stop" to IconSpec("M6 6h12v12H6Z", fill = true),
    "settings" to IconSpec("M4 6h6m4 0h6M4 18h8m4 0h4M4 12h2m4 0h10M10 4h4v4h-4zM6 10h4v4H6zM12 16h4v4h-4z"),
)

@Composable
fun NekoIcon(
    name: String,
    modifier: Modifier = Modifier,
    tint: Color = Color(0xFF2B211B),
    filled: Boolean = false,
) {
    val spec = iconPaths[name] ?: iconPaths["note"]!!
    val path: Path = remember(name) {
        PathParser().parsePathString(spec.path).toPath()
    }
    Canvas(modifier = modifier) {
        val scale = min(size.width, size.height) / 24f
        val style = if (spec.fill || filled) {
            Fill
        } else {
            Stroke(width = spec.strokeWidth, cap = StrokeCap.Round, join = StrokeJoin.Round)
        }
        withTransform({
            scale(scale, scale, pivot = Offset.Zero)
        }) {
            drawPath(path = path, color = tint, style = style)
        }
    }
}
