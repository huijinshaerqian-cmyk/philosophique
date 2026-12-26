package com.philosophique.reader;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EmbeddedWebViewPlugin.class);
        registerPlugin(GoogleOAuthPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
