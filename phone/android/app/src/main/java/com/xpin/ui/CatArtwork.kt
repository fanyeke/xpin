package com.xpin.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.xpin.R

/**
 * Original dual-cat launcher artwork reused as the home mark. The black cat zone covers the
 * outer silhouette; the white cat zone sits on top in the lower centre. Tapping either zone
 * selects that cat as the reply persona and opens the shared chat.
 */
@Composable
fun DualCatArtwork(
    onSelectPersona: (CatPersona) -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.size(292.dp)) {
        Image(
            painter = painterResource(R.drawable.ic_neko_launcher_foreground),
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier
                .fillMaxSize()
                .padding(4.dp),
        )
        val blackSource = remember { MutableInteractionSource() }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .clickable(
                    interactionSource = blackSource,
                    indication = null,
                    role = Role.Button,
                    onClickLabel = "选择黑猫并进入共享对话",
                    onClick = { onSelectPersona(CatPersona.BLACK) },
                )
                .semantics {
                    contentDescription = "黑猫：整理与安排，点按进入共享对话"
                },
        )
        val whiteSource = remember { MutableInteractionSource() }
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 26.dp)
                .size(width = 138.dp, height = 122.dp)
                .clickable(
                    interactionSource = whiteSource,
                    indication = null,
                    role = Role.Button,
                    onClickLabel = "选择白猫并进入共享对话",
                    onClick = { onSelectPersona(CatPersona.WHITE) },
                )
                .semantics {
                    contentDescription = "白猫：倾听与陪伴，点按进入共享对话"
                },
        )
    }
}
