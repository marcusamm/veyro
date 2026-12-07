package dk.veyro.mail;

import android.content.Intent;
import android.os.Bundle;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

/** Opens the verified mail origin in the browser that owns its login session. */
public final class MailActivity extends LauncherActivity {
    @Override
    protected void onCreate(Bundle state) {
        // This launcher accepts only the configured mail entry point, including
        // when another Android app explicitly starts the exported activity.
        Intent launch = new Intent(Intent.ACTION_MAIN)
                .setComponent(getComponentName())
                .setFlags(getIntent().getFlags());
        setIntent(launch);
        super.onCreate(state);
    }
}
