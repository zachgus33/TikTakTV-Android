package com.nuvio.tv.livetv.branding

import com.nuvio.tv.R

object LiveTvBranding {
    const val APP_NAME = "TikTakTV"
    const val TAGLINE = "Live TV  ·  On Demand  ·  Streaming"

    /** The "TikTakTV" version of a theme's Nuvio wordmark. */
    fun iptvWordmark(nuvioWordmark: Int): Int = when (nuvioWordmark) {
        R.drawable.app_logo_wordmark_gold -> R.drawable.livetv_wordmark_iptv_gold
        R.drawable.app_logo_wordmark_jade -> R.drawable.livetv_wordmark_iptv_jade
        R.drawable.app_logo_wordmark_rose_gold -> R.drawable.livetv_wordmark_iptv_rose_gold
        R.drawable.app_logo_wordmark_arctic_blue -> R.drawable.livetv_wordmark_iptv_arctic_blue
        R.drawable.app_logo_wordmark_graphite -> R.drawable.livetv_wordmark_iptv_graphite
        else -> R.drawable.livetv_wordmark_iptv
    }
}
