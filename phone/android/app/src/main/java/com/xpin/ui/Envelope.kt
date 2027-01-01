package com.xpin.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.xpin.R
import kotlinx.coroutines.launch
import kotlin.math.min

private class FractionPolygonShape(private val points: List<Offset>) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): androidx.compose.ui.graphics.Outline {
        val path = Path()
        points.forEachIndexed { index, point ->
            val x = point.x * size.width
            val y = point.y * size.height
            if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        path.close()
        return androidx.compose.ui.graphics.Outline.Generic(path)
    }
}

private val linerShape = FractionPolygonShape(listOf(Offset(0f, 0.04f), Offset(0.97f, 0f), Offset(1f, 1f), Offset(0f, 1f)))
private val flapShape = FractionPolygonShape(listOf(Offset(0.03f, 0.07f), Offset(0.97f, 0.02f), Offset(0.98f, 0.42f), Offset(0.5f, 0.71f), Offset(0.02f, 0.42f)))
private val pocketShape = FractionPolygonShape(listOf(Offset(0f, 0.38f), Offset(0.5f, 0.69f), Offset(1f, 0.38f), Offset(1f, 1f), Offset(0f, 1f)))

private fun smooth(t: Float): Float = t.coerceIn(0f, 1f).let { it * it * (3f - 2f * it) }
private fun easeOutCubic(t: Float): Float = 1f - (1f - t.coerceIn(0f, 1f)).let { it * it * it }

/**
 * Approved v3 envelope: closed printed cover, then liner -> leaf -> pocket -> flipping lid -> peel
 * seal. The stage uses the real layered WebP assets and the same timing as the HTML source.
 */
@Composable
fun NekoEnvelope(
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    rotationZ: Float = -3f,
    onOpeningChange: (Boolean) -> Unit = {},
) {
    val palette = LocalNekoPalette.current
    val scope = rememberCoroutineScope()
    val progress = remember { Animatable(0f) }
    var opening by remember { mutableStateOf(false) }
    var stage by remember { mutableStateOf(false) }

    val totalMs = 1060f
    val ms = progress.value * totalMs
    val lidT = ((ms - 180f) / 490f).coerceIn(0f, 1f)
    val lidDeg = 172f * smooth(lidT)
    val leafT = ((ms - 520f) / 540f).coerceIn(0f, 1f)
    val leafP = easeOutCubic(leafT)
    val sealT = (ms / 300f).coerceIn(0f, 1f)
    val sealP = smooth(sealT)
    val lidFlipped = lidDeg >= 86f

    BoxWithConstraints(
        modifier = modifier
            .aspectRatio(546f / 294f)
            .graphicsLayer {
                this.rotationZ = if (opening) 0f else rotationZ
                translationY = if (opening) 7.dp.toPx() else 0f
            }
            .shadow(9.dp, RoundedCornerShape(4.dp), clip = false)
            .clickable(
                enabled = !opening,
                role = Role.Button,
                onClickLabel = "拆开昨天的信",
                onClick = {
                    if (opening) return@clickable
                    opening = true
                    stage = true
                    onOpeningChange(true)
                    scope.launch {
                        progress.snapTo(0f)
                        progress.animateTo(1f, tween(durationMillis = totalMs.toInt(), easing = LinearEasing))
                        opening = false
                        stage = false
                        progress.snapTo(0f)
                        onOpeningChange(false)
                        onOpen()
                    }
                },
            )
            .semantics { contentDescription = "拆开昨天的信：散步的晚上" },
    ) {
        val w = maxWidth
        val h = maxHeight
        if (!stage) {
            Image(
                painter = painterResource(R.drawable.neko_envelope_closed),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            // Liner sits under everything.
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .fillMaxWidth(0.92f)
                    .fillMaxHeight(0.84f)
                    .clip(linerShape)
                    .background(palette.page)
                    .background(
                        Brush.verticalGradient(
                            listOf(Color(0x668E5E38), Color(0x80EDBA81)),
                        ),
                    ),
            )

            val drawFlapAbove = !lidFlipped
            if (!drawFlapAbove) {
                FlapBack(palette, Modifier.fillMaxSize())
            }

            // Leaf emerges above the pocket.
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .fillMaxWidth(0.84f)
                    .fillMaxHeight(0.82f)
                    .graphicsLayer {
                        translationY = -(h * 0.85f * leafP).toPx()
                        this.rotationZ = 1f * leafP
                    }
                    .shadow(6.dp, RoundedCornerShape(4.dp))
                    .clip(RoundedCornerShape(4.dp))
                    .background(palette.page)
                    .padding(horizontal = w * 0.055f, vertical = h * 0.07f),
                contentAlignment = Alignment.TopStart,
            ) {
                Box(modifier = Modifier.fillMaxSize().paperTexture(alpha = 0.38f))
                androidx.compose.foundation.layout.Column {
                    Text(
                        text = "散步的晚上",
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 20.sp,
                        color = Color(0xFF412F20),
                    )
                    androidx.compose.foundation.layout.Spacer(Modifier.height(h * 0.07f))
                    Text(
                        text = "上周有四个晚上，你吃完饭都出去了。",
                        fontSize = 13.sp,
                        color = Color(0xFF412F20),
                    )
                }
            }

            // Pocket is the front of the open envelope.
            Image(
                painter = painterResource(R.drawable.neko_envelope_open),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = Modifier
                    .fillMaxSize()
                    .clip(pocketShape)
                    .zIndex(2f),
            )

            if (drawFlapAbove) {
                FlapFront(
                    lidDeg = lidDeg,
                    modifier = Modifier
                        .fillMaxSize()
                        .zIndex(3f),
                )
            }

            // Wax seal peels away last from the top layer.
            Image(
                painter = painterResource(R.drawable.neko_seal),
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .offset(x = w * 0.419f, y = h * 0.52f)
                    .width(w * 0.162f)
                    .graphicsLayer {
                        val sealWidth = (w * 0.162f).toPx()
                        val sealHeight = sealWidth * 86f / 88f
                        alpha = 1f - sealP
                        translationX = 0.25f * sealWidth * sealP
                        translationY = -1.0f * sealHeight * sealP
                        this.rotationZ = 28f * sealP
                    }
                    .zIndex(4f),
            )
        }
    }
}

@Composable
private fun FlapFront(lidDeg: Float, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier.graphicsLayer {
            rotationX = lidDeg
            transformOrigin = TransformOrigin(0.5f, 0.06f)
            cameraDistance = 12f * density
        },
    ) {
        Image(
            painter = painterResource(R.drawable.neko_envelope_open),
            contentDescription = null,
            contentScale = ContentScale.FillBounds,
            modifier = Modifier
                .fillMaxSize()
                .clip(flapShape),
        )
    }
}

@Composable
private fun FlapBack(palette: NekoPalette, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .clip(flapShape)
            .background(palette.page)
            .background(
                Brush.verticalGradient(
                    listOf(Color(0x99C79367), Color(0x55FCE7CB)),
                ),
            ),
    )
}
