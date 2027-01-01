package com.xpin.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xpin.R

private class BottomStripShape : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): androidx.compose.ui.graphics.Outline {
        val path = Path().apply {
            moveTo(0f, 0f)
            lineTo(0.12f * size.width, 0.40f * size.height)
            lineTo(0.48f * size.width, 0.61f * size.height)
            lineTo(0.92f * size.width, 0.43f * size.height)
            lineTo(size.width, 0f)
            lineTo(size.width, size.height)
            lineTo(0f, size.height)
            close()
        }
        return androidx.compose.ui.graphics.Outline.Generic(path)
    }
}

@Composable
fun LetterScreen(
    state: NekoUiState,
    audioPlaying: Boolean,
    audioRemaining: Int,
    onBack: () -> Unit,
    onToggleMarked: () -> Unit,
    onSpeak: () -> Unit,
    onAudioClick: () -> Unit,
    onQuote: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    val enter = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        enter.animateTo(1f, tween(650))
    }
    val e = enter.value
    Box(modifier = Modifier.fillMaxSize()) {
        Column(modifier = Modifier.fillMaxSize()) {
            PanelTopBar(
                onBack = onBack,
                title = "",
                trailing = {
                    IconAction(
                        icon = "save",
                        description = if (state.marked) "取消收藏" else "收藏",
                        onClick = onToggleMarked,
                        filled = state.marked,
                    )
                    IconAction(
                        icon = "sound",
                        description = "朗读",
                        onClick = onSpeak,
                    )
                },
                modifier = Modifier.padding(horizontal = 20.dp),
            )
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp)
                    .graphicsLayer {
                        alpha = 0.15f + 0.85f * e
                        translationY = (1f - e) * 160f
                        rotationZ = -3f * (1f - e)
                    }
                    .shadow(6.dp, RoundedCornerShape(1.dp), clip = false)
                    .background(palette.page)
                    .verticalScroll(rememberScrollState())
                    .padding(bottom = 55.dp),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .paperTexture(alpha = 0.38f),
                ) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Image(
                            painter = painterResource(R.drawable.neko_letter_post),
                            contentDescription = null,
                            contentScale = ContentScale.FillWidth,
                            modifier = Modifier.fillMaxWidth().aspectRatio(597f / 169f),
                        )
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 24.dp),
                        ) {
                            Text(
                                text = "散步的晚上",
                                fontFamily = FontFamily.Serif,
                                fontWeight = FontWeight.Bold,
                                fontSize = 30.sp,
                                lineHeight = 40.sp,
                                color = Color(0xFF362820),
                            )
                            Spacer(Modifier.height(18.dp))
                            Box(Modifier.width(46.dp).height(1.dp).background(Color(0xFFAB9375)))
                            NekoDemo.letterParagraphs.forEach { paragraph ->
                                Spacer(Modifier.height(19.dp))
                                Text(
                                    text = paragraph,
                                    fontFamily = FontFamily.Serif,
                                    fontSize = 19.sp,
                                    lineHeight = 34.sp,
                                    color = Color(0xFF362820),
                                )
                            }
                            Spacer(Modifier.height(14.dp))
                            MockAudioButton(
                                seconds = 12,
                                displaySeconds = if (audioPlaying) audioRemaining else 12,
                                playing = audioPlaying,
                                onClick = onAudioClick,
                            )
                            Spacer(Modifier.height(8.dp))
                            Text(
                                text = "周三　19:26",
                                fontSize = 13.sp,
                                color = Color(0xFF66503E),
                            )
                            Spacer(Modifier.height(20.dp))
                            SolidButton(
                                text = "继续聊聊　↗",
                                onClick = onQuote,
                                modifier = Modifier.fillMaxWidth(0.90f).align(Alignment.CenterHorizontally),
                            )
                            Spacer(Modifier.height(8.dp))
                            Text(
                                text = "模拟样例来信 · 静态演示，非真实录音或模型生成",
                                fontSize = 11.sp,
                                color = Color(0xFF66503E),
                            )
                        }
                    }
                }
            }
        }
        Image(
            painter = painterResource(R.drawable.neko_sheet_bottom),
            contentDescription = null,
            contentScale = ContentScale.FillBounds,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(58.dp)
                .clip(BottomStripShape()),
        )
    }
}
