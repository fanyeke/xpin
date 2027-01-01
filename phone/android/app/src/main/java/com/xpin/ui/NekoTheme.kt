package com.xpin.ui

import androidx.compose.foundation.background
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.res.imageResource
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.xpin.R

@Immutable
data class NekoPalette(
    val page: Color,
    val ink: Color,
    val dim: Color,
    val light: Color,
    val border: Color,
    val record: Color = Color(0xFFB83B2D),
    val arc: Color = Color(0xFFAC693B),
    val warm: Color = Color(0xFFF6E3D2),
    val mine: Color = Color(0xFFF3D9C4),
    val mineInk: Color = Color(0xFF35251E),
    val sheetInk: Color = Color(0xFF362820),
    val sheetMuted: Color = Color(0xFF66503E),
    val dark: Boolean = false,
)

val LightNekoPalette = NekoPalette(
    page = Color(0xFFFCF6EF),
    ink = Color(0xFF2B211B),
    dim = Color(0xFF736458),
    light = Color(0x66FFFFFF),
    border = Color(0xFF86643C).copy(alpha = 0x2B / 255f),
)

val DarkNekoPalette = NekoPalette(
    page = Color(0xFF29231F),
    ink = Color(0xFFFFF2DD),
    dim = Color(0xFFD8BC9F),
    light = Color(0xFFFFF1D4).copy(alpha = 0x14 / 255f),
    border = Color(0xFFFBD8AA).copy(alpha = 0x32 / 255f),
    dark = true,
)

val LocalNekoPalette = staticCompositionLocalOf { LightNekoPalette }

@Composable
fun Modifier.paperTexture(
    alpha: Float = 0.38f,
    tileWidthDp: Int = 305,
): Modifier {
    val image: ImageBitmap = ImageBitmap.imageResource(R.drawable.neko_paper)
    return drawBehind {
        val tileWidth = tileWidthDp.dp.toPx()
        val tileHeight = tileWidth * image.height / image.width
        var y = 0f
        while (y < size.height) {
            var x = 0f
            while (x < size.width) {
                drawImage(
                    image = image,
                    dstOffset = IntOffset(x.toInt(), y.toInt()),
                    dstSize = IntSize(tileWidth.toInt(), tileHeight.toInt()),
                    alpha = alpha,
                    blendMode = BlendMode.Multiply,
                )
                x += tileWidth
            }
            y += tileHeight
        }
    }
}

@Composable
fun Modifier.nekoPageBackground(
    palette: NekoPalette = LocalNekoPalette.current,
    includeTexture: Boolean = true,
): Modifier {
    val texture = if (includeTexture) Modifier.paperTexture() else Modifier
    return this
        .background(palette.page)
        .drawBehind {
            drawRect(
                brush = Brush.radialGradient(
                    colors = listOf(Color(0x40FDA870), Color.Transparent),
                    center = Offset(size.width * 0.75f, size.height * 0.24f),
                    radius = size.width * 0.62f,
                ),
            )
            drawRect(
                brush = Brush.linearGradient(
                    colors = listOf(
                        Color.Transparent,
                        Color(0x30FFC390),
                        Color.Transparent,
                        Color(0x1CF9AD74),
                        Color.Transparent,
                    ),
                    start = Offset(size.width * 0.05f, size.height * 0.04f),
                    end = Offset(size.width * 0.95f, size.height * 0.56f),
                ),
            )
        }
        .then(texture)
}

@Composable
fun NekoTheme(darkMode: Boolean, content: @Composable () -> Unit) {
    val palette = if (darkMode) DarkNekoPalette else LightNekoPalette
    val colors = lightColorScheme(
        primary = palette.ink,
        onPrimary = palette.page,
        secondary = palette.dim,
        background = palette.page,
        onBackground = palette.ink,
        surface = palette.page,
        onSurface = palette.ink,
        outline = palette.border,
        error = palette.record,
    )
    CompositionLocalProvider(LocalNekoPalette provides palette) {
        MaterialTheme(colorScheme = colors, content = content)
    }
}

@Composable
fun NekoColors(): NekoPalette = LocalNekoPalette.current
