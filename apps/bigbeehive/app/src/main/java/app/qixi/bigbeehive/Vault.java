package app.qixi.bigbeehive;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** What the app keeps: in its own store, each value sealed (AES-GCM) with a key that Android's Keystore made and never gives out. */
final class Vault implements Store {
    private static final String KEYS = "AndroidKeyStore", NAME = "bigbeehive", AES = "AES/GCM/NoPadding";
    private final SharedPreferences file;

    Vault(Context c) {
        file = c.getSharedPreferences("vault", Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws GeneralSecurityException {
        try {
            KeyStore s = KeyStore.getInstance(KEYS);
            s.load(null);
            if (s.getKey(NAME, null) instanceof SecretKey) return (SecretKey) s.getKey(NAME, null);
        } catch (java.io.IOException e) {
            throw new GeneralSecurityException("no keystore");
        }
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYS);
        g.init(new KeyGenParameterSpec.Builder(NAME, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return g.generateKey();
    }

    @Override
    public synchronized String get(String name) {
        String s = file.getString(name, null);
        if (s == null) return null;
        try {
            byte[] b = Base64.getDecoder().decode(s);
            Cipher c = Cipher.getInstance(AES);
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, b, 0, 12));
            c.updateAAD(name.getBytes(StandardCharsets.UTF_8)); // one value can't be put in another's place
            return new String(c.doFinal(b, 12, b.length - 12), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            return null; // as if it weren't there: the person connects again
        }
    }

    @Override
    @SuppressLint("ApplySharedPref") // on the disk before anything goes on
    public synchronized void put(String... pairs) throws Said {
        SharedPreferences.Editor e = file.edit();
        try {
            for (int i = 0; i < pairs.length; i += 2) {
                if (pairs[i + 1] == null) {
                    e.remove(pairs[i]);
                    continue;
                }
                Cipher c = Cipher.getInstance(AES);
                c.init(Cipher.ENCRYPT_MODE, key());
                c.updateAAD(pairs[i].getBytes(StandardCharsets.UTF_8));
                byte[] sealed = c.doFinal(pairs[i + 1].getBytes(StandardCharsets.UTF_8)), iv = c.getIV(), all = Arrays.copyOf(iv, iv.length + sealed.length);
                if (iv.length != 12) throw new GeneralSecurityException("iv");
                System.arraycopy(sealed, 0, all, iv.length, sealed.length);
                e.putString(pairs[i], Base64.getEncoder().encodeToString(all));
            }
        } catch (GeneralSecurityException x) {
            throw new Said("The phone's key store didn't seal what the app has to keep. Start the phone again, then try once more.");
        }
        if (!e.commit()) throw new Said("The phone couldn't keep it: is its storage full? Then try again.");
    }
}
