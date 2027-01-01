package com.xpin.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xpin.R

private const val DEMO_LETTER_TITLE = "昨日来信"
private const val DEMO_LETTER_QUOTE = "周一要交的资料还差一张表。"
private const val DEMO_LETTER_BODY =
    "昨晚两点，你说周一要交的资料还差一张表。早上你又提到，表格已经发给小陈了。我没找到他确认收件的消息。"

private fun formatSeconds(seconds: Float): String {
    val total = seconds.toInt().coerceAtLeast(0)
    val minutes = total / 60
    val secs = total % 60
    return "%02d:%02d".format(minutes, secs)
}

@Composable
fun RecorderScreen(
    state: NekoUiState,
    onRecorderState: (DemoRecorderState) -> Unit,
    onLettersView: (LettersDemoState) -> Unit,
    onTogglePlayback: () -> Unit,
    onSeek: (Float) -> Unit,
    onQuoteLetter: (LetterQuote) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp)
            .padding(top = 14.dp, bottom = 88.dp),
    ) {
        ScreenHeader(
            title = "录音与信箱",
            subtitle = "第三屏 · 只切换演示状态，不采集音频",
        )
        Spacer(Modifier.height(18.dp))
        DemoNoticeBanner(DEMO_RECORDING_NOTICE, accent = true)
        Spacer(Modifier.height(18.dp))
        PaperCard(modifier = Modifier.fillMaxWidth(), contentPadding = 20.dp) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(9.dp)
                            .clip(CircleShape)
                            .background(
                                if (state.recorderState == DemoRecorderState.RECORDING) {
                                    NekoColors.Record
                                } else {
                                    NekoColors.Muted
                                },
                            ),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = state.recorderState.label,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = NekoColors.Ink,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = "未请求权限 · 未启动服务",
                        fontSize = 11.sp,
                        color = NekoColors.Muted,
                    )
                }
                Spacer(Modifier.height(16.dp))
                Text(
                    text = "00:00:00",
                    fontFamily = FontFamily.SansSerif,
                    fontWeight = FontWeight.Light,
                    fontSize = 44.sp,
                    letterSpacing = (-1).sp,
                    color = NekoColors.Ink,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    text = "演示静态显示 · 不计时、不写文件、不联网",
                    fontSize = 12.sp,
                    color = NekoColors.Muted,
                )
                Spacer(Modifier.height(16.dp))
                when (state.recorderState) {
                    DemoRecorderState.IDLE -> {
                        PillButton(
                            text = "开始模拟录音",
                            onClick = { onRecorderState(DemoRecorderState.RECORDING) },
                            modifier = Modifier.fillMaxWidth(),
                            primary = true,
                        )
                    }
                    DemoRecorderState.RECORDING -> {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            PillButton(
                                text = "模拟暂停",
                                onClick = { onRecorderState(DemoRecorderState.PAUSED) },
                                modifier = Modifier.weight(1.5f),
                                primary = true,
                            )
                            PillButton(
                                text = "模拟停止",
                                onClick = { onRecorderState(DemoRecorderState.IDLE) },
                                modifier = Modifier.weight(1f),
                                primary = false,
                            )
                        }
                    }
                    DemoRecorderState.PAUSED -> {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            PillButton(
                                text = "模拟继续",
                                onClick = { onRecorderState(DemoRecorderState.RECORDING) },
                                modifier = Modifier.weight(1.5f),
                                primary = true,
                            )
                            PillButton(
                                text = "模拟停止",
                                onClick = { onRecorderState(DemoRecorderState.IDLE) },
                                modifier = Modifier.weight(1f),
                                primary = false,
                            )
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(26.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SectionTitle("信箱", modifier = Modifier.weight(1f))
            Text("演示场景", fontSize = 11.sp, color = NekoColors.Muted)
        }
        Spacer(Modifier.height(10.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            LettersDemoState.entries.forEach { view ->
                SelectChip(
                    text = view.label,
                    selected = state.lettersView == view,
                    onClick = { onLettersView(view) },
                    modifier = Modifier.weight(1f),
                )
            }
        }
        Spacer(Modifier.height(14.dp))
        when (state.lettersView) {
            LettersDemoState.LETTER -> {
                PaperCard(modifier = Modifier.fillMaxWidth(), contentPadding = 20.dp) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Row(verticalAlignment = Alignment.Top) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = DEMO_LETTER_TITLE,
                                    fontFamily = BrandSerif,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 23.sp,
                                    letterSpacing = 0.5.sp,
                                    color = NekoColors.Ink,
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = "演示样例 · 12 月 30 日 · 模拟来信",
                                    fontSize = 12.sp,
                                    color = NekoColors.Muted,
                                )
                            }
                            Image(
                                painter = painterResource(R.drawable.ic_neko_launcher_foreground),
                                contentDescription = null,
                                contentScale = ContentScale.Fit,
                                modifier = Modifier
                                    .size(46.dp)
                                    .graphicsLayer(rotationZ = -6f),
                            )
                        }
                        Spacer(Modifier.height(16.dp))
                        Text(
                            text = DEMO_LETTER_BODY,
                            fontFamily = BrandSerif,
                            fontSize = 16.sp,
                            lineHeight = 29.sp,
                            color = NekoColors.Ink,
                        )
                        Spacer(Modifier.height(18.dp))
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(1.dp)
                                .background(NekoColors.Line),
                        )
                        Spacer(Modifier.height(16.dp))
                        Text(
                            text = "原话 · 演示回听（无真实音频）",
                            fontSize = 12.sp,
                            color = NekoColors.Muted,
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = "“$DEMO_LETTER_QUOTE”",
                            fontFamily = BrandSerif,
                            fontSize = 16.sp,
                            lineHeight = 25.sp,
                            color = NekoColors.Ink,
                        )
                        Spacer(Modifier.height(12.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(44.dp)
                                    .clip(CircleShape)
                                    .background(NekoColors.Ink)
                                    .clickable(role = Role.Button, onClick = onTogglePlayback)
                                    .semantics {
                                        contentDescription = if (state.letterPlaying) {
                                            "暂停演示回听"
                                        } else {
                                            "播放演示回听"
                                        }
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    text = if (state.letterPlaying) "⏸" else "▶",
                                    color = NekoColors.Page,
                                    fontSize = 15.sp,
                                )
                            }
                            Spacer(Modifier.width(10.dp))
                            Text(
                                text = formatSeconds(state.letterPositionSec),
                                fontSize = 12.sp,
                                color = NekoColors.Muted,
                            )
                            Slider(
                                value = state.letterPositionSec,
                                onValueChange = onSeek,
                                valueRange = 0f..state.letterDurationSec,
                                modifier = Modifier
                                    .weight(1f)
                                    .padding(horizontal = 6.dp)
                                    .semantics { contentDescription = "演示回听进度，拖动不会切换主屏" },
                                colors = SliderDefaults.colors(
                                    thumbColor = NekoColors.Ink,
                                    activeTrackColor = NekoColors.Ink,
                                    inactiveTrackColor = NekoColors.Line,
                                ),
                            )
                            Text(
                                text = formatSeconds(state.letterDurationSec),
                                fontSize = 12.sp,
                                color = NekoColors.Muted,
                            )
                        }
                        Spacer(Modifier.height(14.dp))
                        PillButton(
                            text = "引用这封来信到对话",
                            onClick = {
                                onQuoteLetter(LetterQuote(DEMO_LETTER_TITLE, DEMO_LETTER_QUOTE))
                            },
                            modifier = Modifier.fillMaxWidth(),
                            primary = false,
                        )
                    }
                }
            }
            LettersDemoState.EMPTY -> {
                PaperCard(modifier = Modifier.fillMaxWidth(), contentPadding = 26.dp) {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            text = "还没有来信",
                            fontFamily = BrandSerif,
                            fontWeight = FontWeight.Bold,
                            fontSize = 21.sp,
                            color = NekoColors.Ink,
                        )
                        Spacer(Modifier.height(10.dp))
                        Text(
                            text = "演示空状态：只有记录积累素材后，生活日才会形成来信。原型不会录音或生成信件。",
                            fontSize = 13.sp,
                            lineHeight = 21.sp,
                            color = NekoColors.Muted,
                        )
                        Spacer(Modifier.height(18.dp))
                        PillButton(
                            text = "切回演示来信",
                            onClick = { onLettersView(LettersDemoState.LETTER) },
                        )
                    }
                }
            }
            LettersDemoState.ERROR -> {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(24.dp))
                        .background(NekoColors.Record.copy(alpha = 0.06f))
                        .border(
                            BorderStroke(1.dp, NekoColors.Record.copy(alpha = 0.4f)),
                            RoundedCornerShape(24.dp),
                        )
                        .padding(26.dp),
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            text = "演示错误状态",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = NekoColors.Record,
                        )
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = "这封信暂时打不开",
                            fontFamily = BrandSerif,
                            fontWeight = FontWeight.Bold,
                            fontSize = 21.sp,
                            color = NekoColors.Ink,
                        )
                        Spacer(Modifier.height(10.dp))
                        Text(
                            text = "模拟转写结果不可用，请稍后重试。原音没有被上传，也没有自动改用其他服务或模型。",
                            fontSize = 13.sp,
                            lineHeight = 21.sp,
                            color = NekoColors.Muted,
                        )
                        Spacer(Modifier.height(18.dp))
                        PillButton(
                            text = "重试（切回演示来信）",
                            onClick = { onLettersView(LettersDemoState.LETTER) },
                        )
                    }
                }
            }
        }
    }
}
