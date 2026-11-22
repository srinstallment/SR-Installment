package app.instashops.deviceguard

import java.security.MessageDigest
import java.util.Locale

object OfflineReleasePasswordVerifier {
    fun matches(entered: String, expectedHash: String?): Boolean {
        val normalized = normalize(entered) ?: return false
        if (expectedHash == null || !expectedHash.matches(Regex("[a-fA-F0-9]{64}"))) {
            return false
        }
        val actual = MessageDigest.getInstance("SHA-256")
            .digest(normalized.toByteArray(Charsets.UTF_8))
        val expected = runCatching {
            expectedHash.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        }.getOrNull() ?: return false
        return MessageDigest.isEqual(actual, expected)
    }

    fun normalize(password: String): String? {
        val normalized = password
            .trim()
            .uppercase(Locale.ROOT)
            .filterNot { it == '-' || it.isWhitespace() }
        return normalized.takeIf { it.matches(Regex("[A-Z0-9]{8}")) }
    }
}
