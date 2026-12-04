package com.nuvio.tv.data.setup

import org.junit.Assert.*
import org.junit.Test

class SharedSetupAuthorityTest {
    @Test fun legacyRestoreWaitsForTheAccountAndDoesNotOverwriteFriendSetup() {
        val authority = SharedSetupAuthority()
        authority.loading("account",1)
        assertFalse(authority.allowsLegacy("account"))
        authority.checked("account",1,true)
        assertFalse(authority.allowsLegacy("account"))
        authority.checked("account",1,false)
        assertTrue(authority.allowsLegacy("account"))
    }
    @Test fun oldAccountAndProfileRepliesCannotEnableACompetingRestore() {
        val authority = SharedSetupAuthority()
        authority.loading("first",1)
        authority.loading("second",2)
        authority.checked("first",1,false)
        assertFalse(authority.allowsLegacy("first"))
        assertFalse(authority.allowsLegacy("second"))
        authority.checked("second",2,true)
        authority.signedOut()
        assertFalse(authority.allowsLegacy("second"))
    }
}
