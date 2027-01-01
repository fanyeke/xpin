package com.xpin.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import kotlin.math.sin
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max

@Composable
fun DemoMark(modifier: Modifier = Modifier, compact: Boolean = false) {
    val palette = LocalNekoPalette.current
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(999.dp))
            .background(palette.light)
            .border(1.dp, palette.border, RoundedCornerShape(999.dp))
            .padding(horizontal = if (compact) 8.dp else 11.dp, vertical = 4.dp),
    ) {
        Text(
            text = if (compact) "模拟数据" else "模拟数据 · 仅演示",
            fontSize = if (compact) 10.sp else 11.sp,
            color = palette.dim,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
        )
    }
}

@Composable
fun IconAction(
    icon: String,
    description: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    badge: Boolean = false,
    enabled: Boolean = true,
    filled: Boolean = false,
) {
    val palette = LocalNekoPalette.current
    Box(
        modifier = modifier
            .heightIn(min = 44.dp)
            .widthIn(min = 40.dp)
            .clip(RoundedCornerShape(999.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        NekoIcon(icon, Modifier.size(22.dp), tint = if (enabled) palette.ink else palette.dim, filled = filled)
        if (badge) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(top = 6.dp, end = 5.dp)
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(Color(0xFFB9472B)),
            )
        }
    }
}

@Composable
fun SolidButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalNekoPalette.current
    val bg = if (enabled) palette.ink else palette.light
    val fg = if (enabled) palette.page else palette.dim
    Box(
        modifier = modifier
            .heightIn(min = 46.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 22.dp, vertical = 11.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = fg, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1)
    }
}

@Composable
fun TextAction(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    color: Color = LocalNekoPalette.current.dim,
    fontSize: Int = 13,
) {
    Box(
        modifier = modifier
            .heightIn(min = 40.dp)
            .clip(RoundedCornerShape(999.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = color, fontSize = fontSize.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun FilterChip(
    text: String,
    isSelected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNekoPalette.current
    Box(
        modifier = modifier
            .heightIn(min = 36.dp)
            .clip(RoundedCornerShape(28.dp))
            .background(if (isSelected) palette.ink else Color.Transparent)
            .border(1.dp, palette.dim.copy(alpha = 0.55f), RoundedCornerShape(28.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { selected = isSelected }
            .padding(horizontal = 13.dp, vertical = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            color = if (isSelected) palette.page else palette.ink,
            fontSize = 14.sp,
            maxLines = 1,
        )
    }
}

@Composable
fun PanelTopBar(
    onBack: (() -> Unit)? = null,
    title: String = "",
    onBackDescription: String = "返回",
    modifier: Modifier = Modifier,
    trailing: @Composable () -> Unit = {},
    center: @Composable () -> Unit = {},
) {
    val palette = LocalNekoPalette.current
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(72.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().height(72.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (onBack != null) {
                IconAction(
                    icon = "back",
                    description = onBackDescription,
                    onClick = onBack,
                    modifier = Modifier.padding(start = 0.dp),
                )
            } else {
                Spacer(Modifier.width(40.dp))
            }
            if (title.isNotEmpty()) {
                Text(
                    text = title,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    fontSize = 21.sp,
                    color = palette.ink,
                    modifier = Modifier.weight(1f),
                )
            } else {
                Spacer(Modifier.weight(1f))
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                trailing()
            }
        }
        Box(modifier = Modifier.align(Alignment.Center)) {
            center()
        }
    }
}

@Composable
fun NekoDialog(
    title: String,
    onDismiss: () -> Unit,
    content: @Composable () -> Unit,
) {
    val palette = LocalNekoPalette.current
    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth(0.9f)
                .widthIn(max = 360.dp)
                .clip(RoundedCornerShape(25.dp))
                .background(palette.page)
                .padding(26.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = title,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    fontSize = 21.sp,
                    color = palette.ink,
                    modifier = Modifier.weight(1f),
                )
                TextAction(
                    text = "关闭",
                    onClick = onDismiss,
                    color = palette.dim,
                    fontSize = 14,
                )
            }
            Spacer(Modifier.height(6.dp))
            content()
        }
    }
}

@Composable
fun NekoWaves(
    animated: Boolean,
    modifier: Modifier = Modifier,
    color: Color = LocalNekoPalette.current.ink,
    centerLine: Boolean = false,
) {
    val palette = LocalNekoPalette.current
    val phase = if (animated) {
        val transition = rememberInfiniteTransition(label = "waves")
        val value by transition.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(1040, easing = LinearEasing)),
            label = "waves-phase",
        )
        value
    } else {
        0f
    }
    Canvas(modifier = modifier) {
        val count = 57
        val step = size.width / count
        val barWidth = max(1.1.dp.toPx(), 1.5.dp.toPx().coerceAtMost(step * 0.7f))
        val centerY = size.height / 2f
        for (i in 0 until count) {
            val x = step * (i + 0.5f)
            val normalized = i / 56f
            val fraction = 6f + (sin(normalized * PI.toFloat()).let { it * it }) *
                (35f + 35f * cos(i * 0.48f) + 18f * (sin(i * 8f).let { it * it }))
            val baseHeight = size.height * (fraction / 100f).coerceAtMost(1f)
            val scale = if (animated) {
                val local = ((phase * 2f) + ((i % 9) * 0.137f / 0.52f)) % 2f
                val wave = if (local <= 1f) local else 2f - local
                0.29f + 0.86f * (wave * wave * (3f - 2f * wave))
            } else {
                1f
            }
            val h = baseHeight * scale
            drawRoundRect(
                color = color,
                topLeft = Offset(x - barWidth / 2f, centerY - h / 2f),
                size = Size(barWidth, h),
                cornerRadius = androidx.compose.ui.geometry.CornerRadius(barWidth / 2f),
            )
        }
        if (centerLine) {
            drawLine(
                color = palette.record,
                start = Offset(size.width / 2f, 0f),
                end = Offset(size.width / 2f, size.height),
                strokeWidth = 1.dp.toPx(),
            )
        }
    }
}

@Composable
fun MockAudioButton(
    seconds: Int,
    displaySeconds: Int,
    playing: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNekoPalette.current
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(17.dp))
            .background(palette.light)
            .border(1.dp, Color.White.copy(alpha = 0.6f), RoundedCornerShape(17.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = "模拟回听" }
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            modifier = Modifier
                .size(32.dp)
                .clip(CircleShape)
                .background(if (playing) palette.arc else palette.ink),
            contentAlignment = Alignment.Center,
        ) {
            NekoIcon(
                if (playing) "pause" else "play",
                modifier = Modifier.size(15.dp),
                tint = Color.White,
            )
        }
        NekoWaves(
            animated = playing,
            modifier = Modifier.weight(1f).height(36.dp),
            color = if (playing) palette.arc else palette.ink,
        )
        Text(
            text = "00:%02d".format(displaySeconds.coerceAtLeast(0)),
            fontFamily = FontFamily.Serif,
            fontSize = 12.sp,
            color = palette.ink,
        )
    }
}

@Composable
fun ToastBubble(text: String, modifier: Modifier = Modifier) {
    val palette = LocalNekoPalette.current
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(15.dp))
            .background(palette.ink)
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Text(
            text = text,
            color = palette.page,
            fontSize = 13.sp,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
fun NoticeBox(
    text: String,
    actionLabel: String,
    onAction: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNekoPalette.current
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(Color(0xFFF1B97A).copy(alpha = 0.15f))
            .border(1.dp, Color(0xFFB57B51).copy(alpha = 0.19f), RoundedCornerShape(14.dp))
            .padding(horizontal = 13.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(text, fontSize = 13.sp, color = palette.ink, modifier = Modifier.weight(1f))
        Box(
            modifier = Modifier
                .heightIn(min = 36.dp)
                .clickable(role = Role.Button, onClick = onAction)
                .padding(horizontal = 4.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = actionLabel,
                fontSize = 13.sp,
                color = palette.ink,
                fontWeight = FontWeight.Medium,
                textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline,
            )
        }
    }
}

@Composable
fun ScreenTopBrand(
    onMoon: () -> Unit,
    trailing: @Composable () -> Unit = {},
) {
    val palette = LocalNekoPalette.current
    Row(
        modifier = Modifier.fillMaxWidth().height(72.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "Neko Echo",
            fontFamily = FontFamily.Serif,
            fontWeight = FontWeight.Bold,
            fontStyle = androidx.compose.ui.text.font.FontStyle.Italic,
            fontSize = 27.sp,
            letterSpacing = (-1.4).sp,
            color = palette.ink,
        )
        Spacer(Modifier.weight(1f))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            trailing()
            IconAction("moon", "切换明暗", onMoon)
        }
    }
}
