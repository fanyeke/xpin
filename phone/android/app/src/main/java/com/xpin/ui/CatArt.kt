package com.xpin.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.PI

private val outerShape = listOf(
    floatArrayOf(-281f, -128f),
    floatArrayOf(-267f, -219f, -250f, -298f, -202f, -300f),
    floatArrayOf(-172f, -301f, -133f, -266f, -89f, -224f),
    floatArrayOf(-31f, -233f, 28f, -234f, 86f, -225f),
    floatArrayOf(125f, -265f, 163f, -300f, 194f, -300f),
    floatArrayOf(247f, -299f, 261f, -222f, 277f, -126f),
    floatArrayOf(342f, -4f, 348f, 133f, 292f, 229f),
    floatArrayOf(229f, 321f, 96f, 303f, 0f, 303f),
    floatArrayOf(-46f, 303f, -87f, 304f, -125f, 300f),
    floatArrayOf(-242f, 295f, -335f, 210f, -332f, 60f),
    floatArrayOf(-331f, -16f, -312f, -75f, -281f, -128f),
)

private val innerShape = listOf(
    floatArrayOf(-109f, 124f),
    floatArrayOf(-96f, 76f, -82f, 10f, -51f, 11f),
    floatArrayOf(-31f, 10f, -2f, 37f, 24f, 63f),
    floatArrayOf(67f, 55f, 106f, 54f, 146f, 62f),
    floatArrayOf(169f, 36f, 197f, 0f, 221f, 0f),
    floatArrayOf(260f, 0f, 275f, 78f, 281f, 114f),
    floatArrayOf(298f, 167f, 302f, 205f, 292f, 229f),
    floatArrayOf(279f, 299f, 202f, 354f, 91f, 355f),
    floatArrayOf(16f, 356f, -87f, 344f, -125f, 300f),
    floatArrayOf(-145f, 272f, -153f, 222f, -144f, 198f),
    floatArrayOf(-139f, 171f, -128f, 149f, -109f, 124f),
)

private fun mix(a: Float, b: Float, p: Float): Float = a + (b - a) * p

private fun ramp(t: Float, a: Float, b: Float): Float {
    val p = ((t - a) / (b - a)).coerceIn(0f, 1f)
    return p * p * (3f - 2f * p)
}

private fun pulse(t: Float, start: Float, peak: Float, end: Float): Float =
    ramp(t, start, peak) - ramp(t, peak, end)

private fun blink(t: Float, at: Float): Float =
    ramp(t, at - 0.092f, at - 0.012f) - ramp(t, at + 0.04f, at + 0.156f)

private fun catBodyPath(
    small: Boolean,
    tilt: Float,
    glance: Float,
    gaze: Float,
    shut: Float,
    left: Float,
    right: Float,
    listen: Float,
    side: Float,
): Pair<Path, List<Path>> {
    val shape = if (small) innerShape else outerShape
    val body = Path()
    body.moveTo(shape[0][0], shape[0][1])
    for (i in 1 until shape.size) {
        val p = shape[i]
        if (i > 5 || i == 3) {
            body.cubicTo(p[0], p[1], p[2], p[3], p[4], p[5])
            continue
        }
        val sign = if (i < 3) -1f else 1f
        val flick = if (i < 3) left else right
        val reach = if (side == sign) listen else 0f
        if (i == 1 || i == 4) {
            body.cubicTo(
                p[0] + 4f * sign * reach,
                p[1] - 6f * reach,
                p[2] + sign * (10f * flick + 20f * reach),
                p[3] + 20f * flick - 27f * reach,
                p[4] + sign * (14f * flick + 23f * reach),
                p[5] + 23f * flick - 29f * reach,
            )
        } else {
            body.cubicTo(
                p[0] + sign * (10f * flick + 26f * reach),
                p[1] + 23f * flick - 31f * reach,
                p[2] + sign * 9f * reach,
                p[3] + 10f * flick - 7f * reach,
                p[4],
                p[5],
            )
        }
    }
    body.close()
    val radius = if (small) 25.8f else 28f
    val h = mix(radius, 4f, shut)
    val k = shut * 6f
    val a = radius * (1f - 0.06f * shut)
    val d = 0.552f * h
    val eyes = listOf(-1f, 1f).map { dir ->
        val cx = (if (small) 75.5f else -53f) + dir * (if (small) 75.7f else 84.9f) + glance
        val cy = (if (small) 175f else -56f) + gaze
        Path().apply {
            moveTo(cx - a, cy)
            cubicTo(cx - a, cy - d - k, cx - a * 0.552f, cy - h - k, cx, cy - h - k)
            cubicTo(cx + a * 0.552f, cy - h - k, cx + a, cy - d - k, cx + a, cy)
            cubicTo(cx + a, cy + d, cx + a * 0.552f, cy + h - k, cx, cy + h - k)
            cubicTo(cx - a * 0.552f, cy + h - k, cx - a, cy + d, cx - a, cy)
            close()
        }
    }
    return body to eyes
}

private fun DrawScope.drawCat(
    small: Boolean,
    x: Float,
    y: Float,
    tilt: Float,
    glance: Float,
    gaze: Float,
    shut: Float,
    left: Float,
    right: Float,
    listen: Float,
    side: Float,
    ink: Color,
    paper: Color,
) {
    val px = if (small) 74f else 0f
    val py = if (small) 175f else 0f
    val (body, eyes) = catBodyPath(small, tilt, glance, gaze, shut, left, right, listen, side)
    withTransform({
        translate(px + x, py + y)
        rotate(tilt * 180f / PI.toFloat(), pivot = Offset.Zero)
        translate(-px, -py)
    }) {
        drawPath(body, color = if (small) paper else ink)
        val eyeColor = if (small) ink else paper
        eyes.forEach { drawPath(it, color = eyeColor) }
    }
}

/** Canvas port of the approved design's paired cat mark: exact paths, blink and breath motion. */
@Composable
fun DualCatCanvas(
    modifier: Modifier = Modifier,
) {
    val palette = LocalNekoPalette.current
    var frameSeconds by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(Unit) {
        val start = withFrameNanos { it }
        while (true) {
            withFrameNanos { now ->
                frameSeconds = (now - start) / 1_000_000_000f
            }
        }
    }
    val breath = if (frameSeconds <= 0f) 0f else {
        val phase = (frameSeconds % 4.5f) / 4.5f
        -(4.dp.value) * ((1f - cos(2f * PI.toFloat() * phase)) / 2f)
    }
    Canvas(
        modifier = modifier.graphicsLayer {
            translationY = breath
        },
    ) {
        val scale = min(size.width, size.height) / 504f
        val offX = (size.width - 504f * scale) / 2f
        val offY = (size.height - 504f * scale) / 2f
        val t = frameSeconds % 6.4f
        val half = 3.2f
        val u = t % half
        val side = if (t >= half) -1f else 1f
        val q = u - (if (side < 0f) 0.31f else 0f)
        val ear = ramp(q, 0.32f, 0.48f) - ramp(q, 0.61f, 0.99f) - 0.16f * pulse(q, 0.98f, 1.076f, 1.23f)
        val attend = ramp(q, 0.417f, 0.731f) - ramp(q, 0.852f, 1.303f)
        val glance = pulse(u, 0.25f, 0.68f, 1.33f)
        val peep = pulse(u, 0.47f, 0.88f, 1.41f)
        val look = ramp(u, 1.255f, 1.73f)
        val shift = ramp(u, 1.65f, 2.57f)
        val r = side * (1f - 2f * shift)
        val bob = pulse(u, 1.35f, 1.96f, 2.55f)
        val up = pulse(u, 1.6f, 2.32f, 2.92f)
        val land = pulse(u, 2.48f, 2.7f, 3.07f)
        val ink = if (palette.dark) Color(0xFF120E0C) else Color(0xFF211D19)
        val paper = Color(0xFFFFFAF4)

        withTransform({
            translate(offX, offY)
            scale(scale, scale, pivot = Offset.Zero)
            translate(252f, 252f)
            scale(0.6f, 0.6f, pivot = Offset.Zero)
        }) {
            drawCat(
                small = false,
                x = 0f,
                y = 3f * glance + 29f * bob - 8f * land - 9f * attend,
                tilt = side * (0.015f * glance - 0.031f * bob + 0.01f * land + 0.046f * attend),
                glance = 53f * (1f - r) + side * (glance * 30f + 19f * look * (1f - shift) - 13f * up + 10f * attend),
                gaze = 4f * glance + 6f * bob - 9f * up - 8f * attend,
                shut = blink(u, 0.54f) + blink(u, 1.97f),
                left = pulse(u, 0.13f, 0.26f, 0.41f),
                right = 0.8f * pulse(u, 2.37f, 2.5f, 2.71f),
                listen = ear,
                side = side,
                ink = ink,
                paper = paper,
            )
            drawCat(
                small = true,
                x = 74f * (r - 1f) - 12f * side * peep,
                y = -10f * peep + 87f * bob - 18f * up + 7f * land,
                tilt = side * (-0.07f * peep + 0.04f * bob - 0.06f * up + 0.022f * land),
                glance = -21f * side * peep - 24f * side * pulse(u, 1.33f, 1.69f, 2.55f),
                gaze = -6f * peep - 14f * bob,
                shut = blink(u, 1.075f) + blink(u, 1.665f),
                left = 0.57f * pulse(u, 2.29f, 2.4f, 2.63f),
                right = pulse(u, 0.81f, 0.92f, 1.14f),
                listen = 0f,
                side = 1f,
                ink = ink,
                paper = paper,
            )
        }
    }
}

private const val WHITE_AVATAR_PATH =
    "M-109 124C-96 76 -82 10 -51 11C-31 10 -2 37 24 63C67 55 106 54 146 62C169 36 197 0 221 0C260 0 275 78 281 114C298 167 302 205 292 229C279 299 202 354 91 355C16 356 -87 344 -125 300C-145 272 -153 222 -144 198C-139 171 -128 149 -109 124Z M-32 175a32 32 0 1 0 64 0a32 32 0 1 0-64 0M119 175a32 32 0 1 0 64 0a32 32 0 1 0-64 0"

private const val BLACK_AVATAR_PATH =
    "M-281 -128C-267 -219 -250 -298 -202 -300C-172 -301 -133 -266 -89 -224C-31 -233 28 -234 86 -225C125 -265 163 -300 194 -300C247 -299 261 -222 277 -126C342 -4 348 133 292 229C229 321 96 303 0 303C-46 303 -87 304 -125 300C-242 295 -335 210 -332 60C-331 -16 -312 -75 -281 -128Z M-157 -32a44 44 0 1 0 88 0a44 44 0 1 0-88 0M43 -32a44 44 0 1 0 88 0a44 44 0 1 0-88 0"

private val whiteAvatarPath: Path by lazy {
    PathParser().parsePathString(WHITE_AVATAR_PATH).toPath().apply { fillType = PathFillType.EvenOdd }
}

private val blackAvatarPath: Path by lazy {
    PathParser().parsePathString(BLACK_AVATAR_PATH).toPath().apply { fillType = PathFillType.EvenOdd }
}

private fun DrawScope.drawSingleCat(role: CatPersona, palette: NekoPalette) {
    val glyphFactor = if (role == CatPersona.WHITE) 0.70f else 0.87f
    val availableWidth = size.width * glyphFactor
    val availableHeight = size.height * glyphFactor
    if (role == CatPersona.WHITE) {
        val vx = -155f
        val vy = -30f
        val vw = 460f
        val vh = 426f
        val scale = min(availableWidth / vw, availableHeight / vh)
        val tx = (size.width - vw * scale) / 2f - vx * scale
        val ty = (size.height - vh * scale) / 2f - vy * scale
        withTransform({
            translate(tx, ty)
            scale(scale, scale, pivot = Offset.Zero)
        }) {
            drawPath(whiteAvatarPath, color = Color(0xFFFFFCF6))
            drawPath(
                whiteAvatarPath,
                color = Color(0xFF513B2A),
                style = Stroke(width = 13f, cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
            drawCircle(Color(0xFF513B2A), radius = 25f, center = Offset(0f, 175f))
            drawCircle(Color(0xFF513B2A), radius = 25f, center = Offset(151f, 175f))
        }
    } else {
        val vx = -352f
        val vy = -330f
        val vw = 704f
        val vh = 666f
        val scale = min(availableWidth / vw, availableHeight / vh)
        val tx = (size.width - vw * scale) / 2f - vx * scale
        val ty = (size.height - vh * scale) / 2f - vy * scale
        withTransform({
            translate(tx, ty)
            scale(scale, scale, pivot = Offset.Zero)
        }) {
            drawPath(blackAvatarPath, color = Color(0xFF251F1A))
            val eye = if (palette.dark) Color(0xFFFFF2DD) else Color(0xFFFFFAF4)
            drawCircle(eye, radius = 35f, center = Offset(-113f, -32f))
            drawCircle(eye, radius = 35f, center = Offset(87f, -32f))
        }
    }
}

@Composable
fun PressureRing(
    pressure: Int,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNekoPalette.current
    val rotation = if (pressure == 2) {
        val transition = rememberInfiniteTransition(label = "pressure-ring")
        val angle by transition.animateFloat(
            initialValue = 0f,
            targetValue = 240f,
            animationSpec = infiniteRepeatable(tween(1700, easing = LinearEasing)),
            label = "pressure-ring-angle",
        )
        angle
    } else {
        0f
    }
    Canvas(modifier) {
        val stroke = 1.9.dp.toPx()
        val radius = size.minDimension * (21.5f / 48f)
        val center = Offset(size.width / 2f, size.height / 2f)
        val start = -120f + rotation
        val sweep = when (pressure) {
            0 -> 15f / (15f + 120f) * 360f
            1 -> 34f / (34f + 33.55f) * 360f
            else -> 35f / (35f + 10.03f) * 360f
        }
        drawArc(
            color = palette.arc,
            startAngle = start,
            sweepAngle = sweep,
            useCenter = false,
            topLeft = Offset(center.x - radius, center.y - radius),
            size = Size(radius * 2f, radius * 2f),
            style = Stroke(width = stroke, cap = StrokeCap.Round),
        )
    }
}

@Composable
fun SingleCatGlyph(
    role: CatPersona,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNekoPalette.current
    Canvas(modifier = modifier) {
        drawSingleCat(role, palette)
    }
}

@Composable
fun CatAvatar(
    role: CatPersona,
    modifier: Modifier = Modifier,
    big: Boolean = false,
    pressure: Int? = null,
    breathing: Boolean = false,
) {
    val palette = LocalNekoPalette.current
    val breath = if (breathing) {
        val transition = rememberInfiniteTransition(label = "avatar-breath")
        val y by transition.animateFloat(
            initialValue = 0f,
            targetValue = -3f,
            animationSpec = infiniteRepeatable(tween(800), repeatMode = androidx.compose.animation.core.RepeatMode.Reverse),
            label = "avatar-breath-y",
        )
        y.dp
    } else {
        0.dp
    }
    val outer = if (big) 48.dp else 32.dp
    val inner = if (big) 38.dp else 32.dp
    Box(
        modifier = modifier.size(outer),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(
            modifier = Modifier
                .size(inner)
                .graphicsLayer {
                    translationY = breath.toPx()
                },
        ) {
            drawSingleCat(role, palette)
        }
        if (pressure != null) {
            PressureRing(pressure, Modifier.fillMaxSize())
        }
    }
}
