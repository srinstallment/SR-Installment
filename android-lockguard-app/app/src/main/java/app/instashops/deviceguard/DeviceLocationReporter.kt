package app.instashops.deviceguard

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.Looper
import java.time.Instant
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

data class DeviceLocationSnapshot(
    val latitude: Double,
    val longitude: Double,
    val accuracy: Double,
    val capturedAt: String,
)

/**
 * Reads a one-time location only after the customer enabled sharing in the app.
 * No continuous listener is registered; the latest known fix is the fallback.
 */
object DeviceLocationReporter {
    private const val MAX_LOCATION_AGE_MS = 24 * 60 * 60 * 1000L
    private const val LOCATION_REQUEST_TIMEOUT_MS = 3_000L

    fun latest(context: Context): DeviceLocationSnapshot? {
        val prefs = AgentPrefs(context)
        if (
            !prefs.locationSharingEnabled ||
            prefs.deviceToken.isNullOrBlank() ||
            prefs.cachedStatus !in setOf("Active", "Grace Period", "Locked", "Lock Queued", "Unlock Queued")
        ) return null

        val fineGranted =
            context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
                PackageManager.PERMISSION_GRANTED
        val coarseGranted =
            context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ==
                PackageManager.PERMISSION_GRANTED
        if (!fineGranted && !coarseGranted) return null
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) !=
                PackageManager.PERMISSION_GRANTED
        ) return null

        val manager =
            context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .filter { provider -> runCatching { manager.isProviderEnabled(provider) }.getOrDefault(false) }
        if (providers.isEmpty()) return null

        val executor = Executors.newSingleThreadExecutor()
        try {
            val freshLocations = providers.mapNotNull { provider ->
                requestCurrentLocation(manager, provider, executor)
            }
            val cachedLocations = providers.mapNotNull { provider ->
                runCatching { manager.getLastKnownLocation(provider) }.getOrNull()
            }
            return (freshLocations + cachedLocations)
                .asSequence()
                .filter(::isUsable)
                .maxByOrNull { it.time }
                ?.let { location ->
                    DeviceLocationSnapshot(
                        latitude = location.latitude,
                        longitude = location.longitude,
                        accuracy = location.accuracy.toDouble(),
                        capturedAt = Instant.ofEpochMilli(location.time).toString(),
                    )
                }
        } finally {
            executor.shutdownNow()
        }
    }

    @Suppress("DEPRECATION")
    private fun requestCurrentLocation(
        manager: LocationManager,
        provider: String,
        executor: java.util.concurrent.Executor,
    ): Location? {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val signal = CancellationSignal()
            val result = CompletableFuture<Location?>()
            return try {
                manager.getCurrentLocation(provider, signal, executor) { result.complete(it) }
                result.get(LOCATION_REQUEST_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            } catch (_: Exception) {
                signal.cancel()
                null
            }
        }

        val result = CompletableFuture<Location?>()
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                result.complete(location)
            }
        }
        return try {
            manager.requestSingleUpdate(provider, listener, Looper.getMainLooper())
            result.get(LOCATION_REQUEST_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        } catch (_: Exception) {
            null
        } finally {
            runCatching { manager.removeUpdates(listener) }
        }
    }

    private fun isUsable(location: Location): Boolean {
        val age = System.currentTimeMillis() - location.time
        return location.latitude.isFinite() &&
            location.longitude.isFinite() &&
            location.latitude in -90.0..90.0 &&
            location.longitude in -180.0..180.0 &&
            location.hasAccuracy() &&
            location.accuracy.isFinite() &&
            location.accuracy >= 0f &&
            location.accuracy <= 100_000f &&
            age in 0..MAX_LOCATION_AGE_MS
    }
}
