package app.qixi.madeup;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** The files that Main shares. */
public final class Files extends ContentProvider {
    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor query(Uri u, String[] what, String a, String[] b, String c) {
        MatrixCursor m = new MatrixCursor(new String[] {OpenableColumns.DISPLAY_NAME});
        m.addRow(new Object[] {u.getLastPathSegment()});
        return m;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(new File(getContext().getFilesDir(), u.getLastPathSegment()), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri u) {
        return u.getPath().endsWith(".md") ? "text/markdown" : "application/octet-stream";
    }

    @Override
    public Uri insert(Uri u, ContentValues v) {
        return null;
    }

    @Override
    public int delete(Uri u, String a, String[] b) {
        return 0;
    }

    @Override
    public int update(Uri u, ContentValues v, String a, String[] b) {
        return 0;
    }
}
