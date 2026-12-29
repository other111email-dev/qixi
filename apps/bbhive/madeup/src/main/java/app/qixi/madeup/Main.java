package app.qixi.madeup;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** Shows the text it is given ("say", or by the share sheet) and shares it, as words or as a file. What it was given is also written down. */
public final class Main extends Activity {
    private TextView text;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setFitsSystemWindows(true);
        l.addView(button("Share the answer", v -> share(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text.getText().toString()))));
        l.addView(button("Share as a file", v -> share(file("notes.md"))));
        l.addView(button("Share a picture", v -> share(file("picture.bin").setType("application/octet-stream"))));
        text = new TextView(this);
        text.setTextSize(18);
        text.setTextIsSelectable(true);
        text.setId(1); // Android offers other apps' actions on marked text only for a view with an id
        ScrollView s = new ScrollView(this);
        s.addView(text);
        l.addView(s);
        setContentView(l);
        take(getIntent());
    }

    private Button button(String s, View.OnClickListener tap) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setOnClickListener(tap);
        return b;
    }

    private void share(Intent i) {
        startActivity(Intent.createChooser(i, null));
    }

    private Intent file(String name) {
        write(name, name.endsWith(".bin") ? new byte[] {(byte) 0x89, 'P', 'N', 'G', 0, (byte) 0xff} : text.getText().toString().getBytes(StandardCharsets.UTF_8));
        return new Intent(Intent.ACTION_SEND).setType("text/markdown").putExtra(Intent.EXTRA_STREAM, Uri.parse("content://" + getPackageName() + ".files/" + name)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    private void write(String name, byte[] b) {
        try (FileOutputStream o = openFileOutput(name, MODE_PRIVATE)) {
            o.write(b);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        take(i);
    }

    private void take(Intent i) {
        boolean given = Intent.ACTION_SEND.equals(i.getAction());
        String s = i.getStringExtra(given ? Intent.EXTRA_TEXT : "say");
        if (s != null) text.setText(s);
        if (given && s != null) write("given.txt", s.getBytes(StandardCharsets.UTF_8));
    }
}
