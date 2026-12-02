package org.echowilds.chest;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Pair only from a DUMP-authorized sender, e.g. the ADB shell. */
public final class MicProvisionReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        setResultCode(Activity.RESULT_CANCELED);
        if (!"org.echowilds.chest.PROVISION".equals(intent.getAction())) return;
        String token = intent.getStringExtra("token");
        if (token == null || !token.matches("[a-f0-9]{64}")) return;
        if (context.getSharedPreferences("robot_mic", Context.MODE_PRIVATE)
                .edit().putString("token", token).commit()) setResultCode(Activity.RESULT_OK);
    }
}
