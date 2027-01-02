package com.xpin.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xpin.R

@Composable
fun HubScreen(
    darkMode: Boolean,
    onToggleDark: () -> Unit,
    onOpenMemory: () -> Unit,
    onOpenHistory: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    var dialogTitle by rememberSaveable { mutableStateOf<String?>(null) }
    var showModelSettings by rememberSaveable { mutableStateOf(false) }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 22.dp)
            .padding(bottom = 62.dp),
    ) {
        ScreenTopBrand(
            onMoon = onToggleDark,
            trailing = { DemoMark(compact = true) },
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = "日常",
            fontFamily = FontFamily.Serif,
            fontWeight = FontWeight.Bold,
            fontSize = 38.sp,
            lineHeight = 48.sp,
            letterSpacing = 0.6.sp,
            color = palette.ink,
        )
        // Memory illustration: masked to show the right-hand drawing while DOM text stays crisp.
        Box(
            modifier = Modifier
                .padding(top = 21.dp, bottom = 10.dp)
                .fillMaxWidth()
                .aspectRatio(573f / 217f)
                .clip(RoundedCornerShape(17.dp))
                .background(Color(0xFFF6E3D2))
                .clickable(role = Role.Button, onClick = onOpenMemory),
        ) {
            Image(
                painter = painterResource(R.drawable.neko_memory),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                    .drawWithContent {
                        drawContent()
                        drawRect(
                            brush = Brush.horizontalGradient(
                                0f to Color.Transparent,
                                0.48f to Color.Transparent,
                                0.62f to Color.Black,
                                1f to Color.Black,
                            ),
                            blendMode = BlendMode.DstIn,
                        )
                    },
            )
            Column(
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .padding(horizontal = 21.dp),
            ) {
                Text(
                    text = "记忆",
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    fontSize = 28.sp,
                    lineHeight = 36.sp,
                    color = Color(0xFF392716),
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    text = "查看和整理　→",
                    fontSize = 15.sp,
                    color = Color(0xFF392716),
                    fontWeight = FontWeight.Medium,
                )
            }
        }
        NekoDemo.hubTools.forEachIndexed { index, (icon, label) ->
            val last = index == NekoDemo.hubTools.lastIndex
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 56.dp)
                    .clickable(role = Role.Button) {
                        when (icon) {
                            "history" -> onOpenHistory()
                            "layers" -> showModelSettings = true
                            else -> dialogTitle = label
                        }
                    }
                    .then(
                        if (last) Modifier else Modifier.drawBehind {
                            drawLine(
                                color = palette.border,
                                start = Offset(0f, size.height - 0.5f),
                                end = Offset(size.width, size.height - 0.5f),
                                strokeWidth = 0.8.dp.toPx(),
                            )
                        },
                    ),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                NekoIcon(icon, Modifier.size(23.dp), tint = palette.ink)
                Text(
                    text = label,
                    fontSize = 16.sp,
                    color = palette.ink,
                    modifier = Modifier.weight(1f),
                )
                if (icon == "clock") {
                    Text(text = "04:00", fontSize = 13.sp, color = palette.dim)
                }
                NekoIcon("right", Modifier.size(18.dp), tint = palette.ink)
            }
        }
        Spacer(Modifier.height(18.dp))
        Text(
            text = "交互样稿 · 模型设置仅保存本机且不调用模型；发送聊天会把内容发往所配置的服务；录音需手动开始。",
            fontSize = 11.sp,
            color = palette.dim,
        )
    }
    if (showModelSettings) {
        ModelSettingsDialog(onDismiss = { showModelSettings = false })
    }
    if (dialogTitle != null) {
        NekoDialog(title = dialogTitle.orEmpty(), onDismiss = { dialogTitle = null }) {
            Text(
                text = "该页面仍为交互样稿，未接入真实服务。",
                fontSize = 14.sp,
                lineHeight = 22.sp,
                color = palette.dim,
            )
            Spacer(Modifier.height(8.dp))
        }
    }
}
