package app.instashops.deviceguard

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.text.method.PasswordTransformationMethod
import android.view.Gravity
import android.widget.EditText
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

object OfflineReleaseDialog {
    fun show(
        activity: Activity,
        prefs: AgentPrefs,
        policy: DevicePolicyController,
        onReleased: () -> Unit,
    ) {
        if (!policy.isDeviceOwner() || prefs.deviceToken.isNullOrBlank()) {
            Toast.makeText(
                activity,
                "This device is not enrolled as an active Device Owner.",
                Toast.LENGTH_LONG,
            ).show()
            return
        }
        val fields = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(activity, 20), dp(activity, 8), dp(activity, 20), dp(activity, 2))
        }
        val warning = TextView(activity).apply {
            text = "Permanent device release: Removes device-owner controls and restrictions from this phone. This cannot be undone from the app."
            textSize = 14f
            setTextColor(Color.rgb(255, 205, 205))
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setPadding(dp(activity, 13), dp(activity, 12), dp(activity, 13), dp(activity, 12))
            background = rounded(activity, Color.rgb(72, 29, 43), 12)
        }
        fields.addView(warning)
        fields.addView(spacer(activity, 12))
        fields.addView(label(activity, "Offline admin password"))
        val passwordRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val password = EditText(activity).apply {
            hint = "Example: IS-4928-KP"
            setSingleLine(true)
            inputType = InputType.TYPE_CLASS_TEXT or
                InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            transformationMethod = PasswordTransformationMethod.getInstance()
            setTextColor(Color.WHITE)
            setHintTextColor(Color.rgb(137, 153, 180))
            background = rounded(activity, Color.rgb(29, 43, 69), 12)
            setPadding(dp(activity, 12), dp(activity, 11), dp(activity, 12), dp(activity, 11))
        }
        passwordRow.addView(
            password,
            LinearLayout.LayoutParams(0, dp(activity, 52), 1f),
        )
        val visibilityButton = ImageButton(activity).apply {
            setImageResource(R.drawable.ic_visibility_off)
            contentDescription = "Show password"
            background = rounded(activity, Color.rgb(38, 51, 74), 12)
            scaleType = android.widget.ImageView.ScaleType.CENTER
            setPadding(dp(activity, 12), dp(activity, 12), dp(activity, 12), dp(activity, 12))
            layoutParams = LinearLayout.LayoutParams(dp(activity, 48), dp(activity, 48)).apply {
                leftMargin = dp(activity, 8)
            }
        }
        visibilityButton.setOnClickListener {
            val visible = password.transformationMethod != null
            password.transformationMethod =
                if (visible) null else PasswordTransformationMethod.getInstance()
            visibilityButton.setImageResource(
                if (visible) R.drawable.ic_visibility else R.drawable.ic_visibility_off,
            )
            visibilityButton.contentDescription = if (visible) "Hide password" else "Show password"
            password.setSelection(password.text.length)
        }
        passwordRow.addView(visibilityButton)
        fields.addView(passwordRow)
        fields.addView(spacer(activity, 7))
        fields.addView(label(
            activity,
            "If released on the server, cancel and tap Check In With Server Now first.",
            Color.rgb(245, 184, 68),
        ))
        fields.addView(spacer(activity, 5))
        fields.addView(label(
            activity,
            "After an offline release, keep this app installed until it reconnects and confirms the release.",
            Color.rgb(158, 176, 207),
            11f,
        ))

        val dialog = AlertDialog.Builder(activity)
            .setTitle("Release phone")
            .setView(fields)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Release", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (!prefs.mayTryOfflineReleasePassword()) {
                    Toast.makeText(
                        activity,
                        "Too many attempts. Wait 5 minutes and try again.",
                        Toast.LENGTH_LONG,
                    ).show()
                    return@setOnClickListener
                }
                val matches = OfflineReleasePasswordVerifier.matches(
                    password.text.toString(),
                    prefs.offlineReleasePasswordHash,
                )
                if (!matches) {
                    val failures = prefs.recordOfflineReleasePasswordFailure()
                    Toast.makeText(
                        activity,
                        if (failures >= 5) {
                            "Too many attempts. Wait 5 minutes before trying again."
                        } else {
                            "That offline admin password is not correct."
                        },
                        Toast.LENGTH_LONG,
                    ).show()
                    password.text?.clear()
                    return@setOnClickListener
                }
                prefs.clearOfflineReleasePasswordFailures()
                if (!policy.releaseDeviceOwner()) {
                    Toast.makeText(
                        activity,
                        "Android could not clear Device Owner controls. The device was not marked released.",
                        Toast.LENGTH_LONG,
                    ).show()
                    return@setOnClickListener
                }
                prefs.cachedStatus = "Released"
                prefs.pendingOfflineRelease = true
                prefs.consentAccepted = false
                prefs.consentVersion = ""
                dialog.dismiss()
                onReleased()
            }
        }
        dialog.show()
    }

    private fun label(
        activity: Activity,
        value: String,
        color: Int = Color.rgb(218, 228, 246),
        size: Float = 12f,
    ) = TextView(activity).apply {
        text = value
        textSize = size
        setTextColor(color)
        setPadding(0, dp(activity, 2), 0, dp(activity, 2))
    }

    private fun spacer(activity: Activity, height: Int) = android.view.View(activity).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(activity, height))
    }

    private fun rounded(activity: Activity, color: Int, radius: Int) =
        GradientDrawable().apply {
            setColor(color)
            cornerRadius = dp(activity, radius).toFloat()
        }

    private fun dp(activity: Activity, value: Int): Int =
        (value * activity.resources.displayMetrics.density).toInt()
}
