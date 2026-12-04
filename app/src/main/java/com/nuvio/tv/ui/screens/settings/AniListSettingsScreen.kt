@file:OptIn(androidx.tv.material3.ExperimentalTvMaterial3Api::class)

package com.nuvio.tv.ui.screens.settings

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.nuvio.tv.R
import com.nuvio.tv.core.qr.QrCodeGenerator
import com.nuvio.tv.ui.components.NuvioDialog
import com.nuvio.tv.ui.theme.NuvioTheme

@Composable
fun AniListSettingsContent(initialFocusRequester: FocusRequester? = null) {
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SettingsDetailHeader(title = stringResource(R.string.anilist_name), subtitle = stringResource(R.string.anilist_description))
        SettingsGroupCard(modifier = Modifier.fillMaxWidth().weight(1f)) {
            AniListAccountPanel(initialFocusRequester = initialFocusRequester)
        }
    }
}

@Composable
internal fun AniListAccountPanel(
    viewModel: AniListSettingsViewModel = hiltViewModel(), initialFocusRequester: FocusRequester? = null
) {
    val account by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val message by viewModel.message.collectAsStateWithLifecycle()
    val phoneUrl by viewModel.phoneUrl.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var showToken by remember { mutableStateOf(false) }
    DisposableEffect(viewModel) { onDispose { viewModel.leave() } }
    Column(Modifier.fillMaxWidth().heightIn(max = 480.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (account.connected) {
            Text(stringResource(R.string.anilist_connected_as, account.username.orEmpty()), style = MaterialTheme.typography.titleMedium)
            SettingsToggleRow(title = stringResource(R.string.anilist_report_progress), subtitle = stringResource(R.string.anilist_reporting_description),
                checked = account.reportingEnabled, onToggle = { viewModel.setReporting(!account.reportingEnabled) },
                modifier = initialFocusRequester?.let { Modifier.focusRequester(it) } ?: Modifier)
            Button(onClick = viewModel::disconnect) { Text(stringResource(R.string.anilist_disconnect)) }
        } else {
            if (account.username != null) Text(stringResource(R.string.anilist_expired))
            Text(stringResource(R.string.anilist_connect_description), color = NuvioTheme.colors.TextSecondary)
            Button(onClick = viewModel::startPhone, enabled = !busy && viewModel.repository.pinUrl != null,
                modifier = initialFocusRequester?.let { Modifier.focusRequester(it) } ?: Modifier) {
                Text(stringResource(R.string.anilist_phone_connect))
            }
            Button(onClick = {
                viewModel.beginBrowser()?.let { url ->
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }.onFailure { viewModel.browserUnavailable() }
                }
            }, enabled = !busy && viewModel.repository.callbackConfigured) { Text(stringResource(R.string.anilist_browser_connect)) }
            Button(onClick = { showToken = true }, enabled = !busy) { Text(stringResource(R.string.anilist_paste_token)) }
        }
        if (message.isNotBlank()) Text(message, color = NuvioTheme.colors.TextSecondary)
    }
    if (phoneUrl != null) {
        NuvioDialog(onDismiss = viewModel::stopPhone, title = stringResource(R.string.anilist_phone_connect), width = 680.dp) {
            val bitmap = remember(phoneUrl) { runCatching { QrCodeGenerator.generate(phoneUrl!!, 480, 1) }.getOrNull() }
            Text(stringResource(R.string.anilist_phone_instructions), color = NuvioTheme.colors.TextSecondary)
            bitmap?.let { Image(it.asImageBitmap(), contentDescription = stringResource(R.string.anilist_phone_connect), modifier = Modifier.size(220.dp)) }
            Text(phoneUrl!!, style = MaterialTheme.typography.bodySmall)
            Button(onClick = viewModel::stopPhone) { Text(stringResource(R.string.action_cancel)) }
        }
    }
    if (showToken) {
        var value by remember { mutableStateOf("") }
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { focus.requestFocus() }
        NuvioDialog(onDismiss = { showToken = false }, title = stringResource(R.string.anilist_paste_token), width = 700.dp) {
            Text(stringResource(R.string.anilist_token_instructions), color = NuvioTheme.colors.TextSecondary)
            BasicTextField(value = value, onValueChange = { if (it.length <= 16384) value = it }, singleLine = true,
                visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                cursorBrush = SolidColor(NuvioTheme.colors.Primary), textStyle = MaterialTheme.typography.bodyMedium.copy(color = NuvioTheme.colors.TextPrimary),
                modifier = Modifier.fillMaxWidth().background(NuvioTheme.colors.BackgroundElevated).padding(16.dp).focusRequester(focus))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(onClick = { value = "";showToken = false }) { Text(stringResource(R.string.action_cancel)) }
                Button(onClick = { val token = value;value = "";showToken = false;viewModel.connectToken(token) }, enabled = value.isNotBlank()) {
                    Text(stringResource(R.string.anilist_verify_connect))
                }
            }
        }
    }
}
