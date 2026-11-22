package app.instashops.deviceguard

import android.util.Base64
import java.nio.ByteBuffer
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

object OfflinePinVerifier {
    const val WINDOW_MS = 15 * 60 * 1000L

    fun matchingCurrentSlot(
        enteredPin: String,
        encodedSeed: String?,
        imei: String,
        epochMillis: Long,
    ): Long? {
        if (!enteredPin.matches(Regex("[0-9]{6}")) || imei.isBlank()) return null
        val seed = runCatching {
            Base64.decode(encodedSeed ?: return null, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        }.getOrNull() ?: return null
        val slot = epochMillis / WINDOW_MS
        return slot.takeIf { constantTimeEquals(enteredPin, pinFor(seed, imei, it)) }
    }

    private fun pinFor(seed: ByteArray, imei: String, slot: Long): String {
        val counter = ByteBuffer.allocate(Long.SIZE_BYTES).putLong(slot).array()
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(seed, "HmacSHA256"))
        val digest = mac.doFinal(imei.toByteArray(Charsets.UTF_8) + byteArrayOf(':'.code.toByte()) + counter)
        val offset = digest.last().toInt() and 0x0f
        val binary =
            ((digest[offset].toInt() and 0x7f) shl 24) or
                ((digest[offset + 1].toInt() and 0xff) shl 16) or
                ((digest[offset + 2].toInt() and 0xff) shl 8) or
                (digest[offset + 3].toInt() and 0xff)
        return (binary % 1_000_000).toString().padStart(6, '0')
    }

    private fun constantTimeEquals(a: String, b: String): Boolean {
        if (a.length != b.length) return false
        var difference = 0
        for (index in a.indices) difference = difference or (a[index].code xor b[index].code)
        return difference == 0
    }
}
