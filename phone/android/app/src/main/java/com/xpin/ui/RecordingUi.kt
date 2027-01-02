package com.xpin.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Real recorder status/notice card with optional truthful actions (no simulated warnings). */
@Composable
fun RecordingNoticeCard(
    text: String,
    modifier: Modifier = Modifier,
    primaryLabel: String? = null,
    onPrimary: (() -> Unit)? = null,
    secondaryLabel: String? = null,
    onSecondary: (() -> Unit)? = null,
) {
    val palette = LocalNekoPalette.current
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(Color(0xFFF1B97A).copy(alpha = 0.15f))
            .border(1.dp, Color(0xFFB57B51).copy(alpha = 0.19f), RoundedCornerShape(14.dp))
            .padding(horizontal = 13.dp, vertical = 9.dp),
    ) {
        Text(text, fontSize = 13.sp, lineHeight = 19.sp, color = palette.ink)
        if (primaryLabel != null && onPrimary != null || secondaryLabel != null && onSecondary != null) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (primaryLabel != null && onPrimary != null) {
                    NoticeAction(primaryLabel, onPrimary, fontWeight = FontWeight.Medium)
                }
                if (secondaryLabel != null && onSecondary != null) {
                    NoticeAction(secondaryLabel, onSecondary)
                }
            }
        }
    }
}

@Composable
private fun NoticeAction(
    label: String,
    onClick: () -> Unit,
    fontWeight: FontWeight? = null,
) {
    val palette = LocalNekoPalette.current
    Row(
        modifier = Modifier
            .heightIn(min = 36.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            fontSize = 13.sp,
            color = palette.ink,
            fontWeight = fontWeight,
            textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline,
        )
    }
}
