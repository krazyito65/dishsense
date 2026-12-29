package org.dishsense.googlecredentialauth

import android.util.Log
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class GoogleCredentialAuthModule : Module() {
  private fun isLikelyBackendFailure(message: String?): Boolean {
    val normalized = message?.trim()?.lowercase() ?: return false
    if (normalized.isEmpty()) return false
    val userCancelPhrases = listOf(
      "cancelled by the user",
      "canceled by the user",
      "user cancel",
      "dismissed",
      "aborted by user",
    )
    if (userCancelPhrases.any { normalized.contains(it) }) {
      return false
    }
    val backendErrorMarkers = listOf(
      "[16]",
      "16:",
      "[10]",
      "10:",
      "[8]",
      "8:",
      "reauth",
      "unregistered",
      "api_console",
      "developer",
      "caller",
      "configuration",
      "failed",
      "error",
    )
    return backendErrorMarkers.any { normalized.contains(it) }
  }

  override fun definition() = ModuleDefinition {
    Name("GoogleCredentialAuth")

    AsyncFunction("signIn") Coroutine { webClientId: String ->
      val trimmedClientId = webClientId.trim()
      if (trimmedClientId.isEmpty()) {
        throw CodedException(
          "ERR_INVALID_CONFIG",
          "Missing Google Web Client ID.",
          null,
        )
      }

      val activity = appContext.currentActivity
        ?: throw CodedException(
          "ERR_NO_ACTIVITY",
          "No active Android activity available for Google Sign-In.",
          null,
        )

      val credentialManager = CredentialManager.create(activity)
      // Do not attach a custom nonce: Firebase JS SDK GoogleAuthProvider.credential(idToken)
      // does not accept a rawNonce parameter for Google ID tokens.
      val signInOption = GetSignInWithGoogleOption.Builder(trimmedClientId).build()
      val request = GetCredentialRequest.Builder()
        .addCredentialOption(signInOption)
        .build()

      val result = try {
        withContext(Dispatchers.Main) {
          credentialManager.getCredential(
            request = request,
            context = activity,
          )
        }
      } catch (e: GetCredentialCancellationException) {
        Log.w("GoogleCredentialAuth", "GetCredentialCancellationException: ${e.message}", e)
        if (isLikelyBackendFailure(e.message)) {
          throw CodedException(
            "ERR_CREDENTIAL_BACKEND_CANCEL",
            e.message ?: "Google Sign-In failed inside Google Play Services.",
            e,
          )
        }
        return@Coroutine mapOf("cancelled" to true, "reason" to (e.message ?: ""))
      } catch (e: NoCredentialException) {
        Log.w("GoogleCredentialAuth", "NoCredentialException: ${e.message}", e)
        throw CodedException(
          "ERR_NO_CREDENTIAL",
          e.message ?: "No Google credential available.",
          e,
        )
      } catch (e: GetCredentialException) {
        Log.w("GoogleCredentialAuth", "GetCredentialException: ${e.message}", e)
        throw CodedException(
          "ERR_CREDENTIAL_FAILED",
          e.message ?: "Google Sign-In failed.",
          e,
        )
      }

      val credential = result.credential
      if (
        credential is CustomCredential &&
        credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
      ) {
        val googleCredential = try {
          GoogleIdTokenCredential.createFrom(credential.data)
        } catch (e: GoogleIdTokenParsingException) {
          throw CodedException(
            "ERR_INVALID_TOKEN",
            e.message ?: "Could not parse Google ID token.",
            e,
          )
        }

        mapOf(
          "cancelled" to false,
          "idToken" to googleCredential.idToken,
          "email" to googleCredential.id,
          "displayName" to googleCredential.displayName,
        )
      } else {
        throw CodedException(
          "ERR_UNEXPECTED_CREDENTIAL",
          "Received unexpected credential type: ${credential.type}",
          null,
        )
      }
    }

    AsyncFunction("signOut") Coroutine { ->
      val ctx = appContext.reactContext ?: appContext.currentActivity
      if (ctx != null) {
        runCatching {
          CredentialManager.create(ctx).clearCredentialState(ClearCredentialStateRequest())
        }
      }
    }
  }
}
