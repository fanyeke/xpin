package com.xpin.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xpin.R

private data class HubEntry(val title: String, val detail: String)

private val hubEntries = listOf(
    HubEntry("模型配置", "自备服务地址或邀请密钥（未配置）"),
    HubEntry("通知与提醒", "本地提醒与通知权限"),
    HubEntry("生活日", "默认 04:00 开始新的一天"),
    HubEntry("朗读", "双猫音色与自动朗读"),
    HubEntry("记忆", "查看依据与遗忘记录"),
    HubEntry("存储与备份", "导出、保留期与换机恢复"),
)

@Composable
fun HubScreen(
    state: NekoUiState,
    onOpenChat: () -> Unit,
) {
    var localNotice by rememberSaveable { mutableStateOf<String?>(null) }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp)
            .padding(top = 14.dp, bottom = 88.dp),
    ) {
        ScreenHeader(
            title = "功能台",
            subtitle = "负一屏 · 设置与入口预览",
            trailing = { DemoPill("演示原型") },
        )
        Spacer(Modifier.height(18.dp))
        DemoNoticeBanner("演示原型 · 全部为模拟数据，不录音、不联网、不调用模型。")
        Spacer(Modifier.height(18.dp))
        PaperCard(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(24.dp))
                .clickable(role = Role.Button, onClick = onOpenChat),
            contentPadding = 16.dp,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(
                    painter = painterResource(R.drawable.ic_neko_launcher_foreground),
                    contentDescription = null,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.size(76.dp),
                )
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "进入双猫对话",
                        fontFamily = BrandSerif,
                        fontWeight = FontWeight.Bold,
                        fontSize = 20.sp,
                        color = NekoColors.Ink,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "继续共享对话 · 当前回复：${state.selectedPersona.label} · ${state.selectedPersona.role}",
                        fontSize = 12.sp,
                        color = NekoColors.Muted,
                        lineHeight = 18.sp,
                    )
                }
                Text("→", fontSize = 18.sp, color = NekoColors.Muted)
            }
        }
        Spacer(Modifier.height(22.dp))
        Text(
            text = "入口占位",
            fontSize = 12.sp,
            color = NekoColors.Muted,
            fontWeight = FontWeight.Medium,
        )
        Spacer(Modifier.height(10.dp))
        hubEntries.chunked(2).forEach { rowEntries ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                rowEntries.forEach { entry ->
                    PaperCard(
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 112.dp)
                            .clip(RoundedCornerShape(24.dp))
                            .clickable(role = Role.Button) {
                                localNotice = "演示原型：这里是「${entry.title}」的入口占位，未接通设置、数据、模型或网络操作。"
                            },
                        contentPadding = 16.dp,
                    ) {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Text(
                                text = entry.title,
                                fontFamily = BrandSerif,
                                fontWeight = FontWeight.Bold,
                                fontSize = 17.sp,
                                color = NekoColors.Ink,
                            )
                            Spacer(Modifier.height(6.dp))
                            Text(
                                text = entry.detail,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                                color = NekoColors.Muted,
                            )
                        }
                    }
                }
                if (rowEntries.size == 1) {
                    Spacer(Modifier.weight(1f))
                }
            }
            Spacer(Modifier.height(12.dp))
        }
        if (localNotice != null) {
            Spacer(Modifier.height(6.dp))
            DemoNoticeBanner(localNotice.orEmpty())
            Spacer(Modifier.height(10.dp))
            Box(
                modifier = Modifier
                    .align(Alignment.End)
                    .clip(RoundedCornerShape(999.dp))
                    .clickable(role = Role.Button) { localNotice = null }
                    .padding(horizontal = 14.dp, vertical = 8.dp),
            ) {
                Text(
                    text = "收起提示",
                    fontSize = 12.sp,
                    color = NekoColors.Muted,
                    modifier = Modifier.alpha(0.9f),
                )
            }
        }
    }
}
