package com.cengora.app;

import android.app.Activity;
import android.content.Intent;

import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;

/**
 * Native Google girişi köprüsü.
 * WebView içindeki Firebase JS SDK'sı OAuth'u çalıştıramadığı için
 * kimlik doğrulama Android tarafında yapılır; JS tarafına yalnızca
 * ID token döner ve linkWithCredential/signInWithCredential ile bağlanır.
 * Web istemci kimliği: R.string.google_web_client_id (strings.xml).
 */
@CapacitorPlugin(name = "GoogleAuthBridge")
public class GoogleAuthBridgePlugin extends Plugin {

    private PluginCall pendingCall;

    @PluginMethod
    public void signInWithGoogle(PluginCall call) {
        if (pendingCall != null) {
            call.reject("Zaten bir giriş denemesi sürüyor.");
            return;
        }
        String serverClientId = getContext().getString(R.string.google_web_client_id);
        GoogleSignInOptions options = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestIdToken(serverClientId)
                .requestEmail()
                .build();
        GoogleSignInClient client = GoogleSignIn.getClient(getContext(), options);
        pendingCall = call;
        startActivityForResult(call, client.getSignInIntent(), "onGoogleSignInResult");
    }

    @ActivityCallback
    private void onGoogleSignInResult(PluginCall call, androidx.activity.result.ActivityResult result) {
        pendingCall = null;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Google girişi iptal edildi.");
            return;
        }
        Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
        try {
            GoogleSignInAccount account = task.getResult(ApiException.class);
            JSObject out = new JSObject();
            out.put("idToken", account.getIdToken());
            out.put("email", account.getEmail());
            out.put("name", account.getDisplayName());
            call.resolve(out);
        } catch (ApiException e) {
            call.reject("Google girişi başarısız (kod " + e.getStatusCode() + ").");
        }
    }
}
