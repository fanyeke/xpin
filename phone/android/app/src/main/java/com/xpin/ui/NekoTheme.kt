package com.xpin.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object NekoColors {
    val Page = Color(0xFFF7F6F0)
    val Paper = Color(0xFFFFFEFA)
    val Ink = Color(0xFF1C1C1A)
    val Muted = Color(0xFF67675F)
    val Line = Color(0xFFDEDDD5)
    val Quiet = Color(0xFFEAE9E2)
    val Record = Color(0xFFC43B32)
    val Accent = Color(0xFF9C342A)
}

val BrandSerif = FontFamily.Serif
val UiSans = FontFamily.SansSerif

val BrandTextStyle = TextStyle(
    fontFamily = BrandSerif,
    fontWeight = FontWeight.Bold,
    fontStyle = FontStyle.Italic,
    fontSize = 27.sp,
    lineHeight = 32.sp,
    letterSpacing = (-0.5).sp,
)

@Composable
fun NekoTheme(content: @Composable () -> Unit) {
    val colors = lightColorScheme(
        primary = NekoColors.Ink,
        onPrimary = NekoColors.Page,
        secondary = NekoColors.Muted,
        onSecondary = NekoColors.Page,
        background = NekoColors.Page,
        onBackground = NekoColors.Ink,
        surface = NekoColors.Paper,
        onSurface = NekoColors.Ink,
        surfaceVariant = NekoColors.Quiet,
        onSurfaceVariant = NekoColors.Muted,
        outline = NekoColors.Line,
        error = NekoColors.Record,
        onError = NekoColors.Paper,
    )
    val typography = Typography(
        bodyLarge = TextStyle(
            fontFamily = UiSans,
            fontSize = 15.sp,
            lineHeight = 23.sp,
            color = NekoColors.Ink,
        ),
        bodyMedium = TextStyle(
            fontFamily = UiSans,
            fontSize = 14.sp,
            lineHeight = 22.sp,
            color = NekoColors.Ink,
        ),
    )
    MaterialTheme(colorScheme = colors, typography = typography, content = content)
}
