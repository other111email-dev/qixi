package app.qixi.mobile.trial;

/** The made-up OpenAI of the tests (tests/e2e/android/trial.ts), only in the build "forTests"; check-apk.sh looks that it isn't in the other. */
final class OpenAi {
    static final String ISSUER = "https://other.test:7446";
    static final String AUTHORIZE = ISSUER + "/api/accounts/authorize", TOKEN = ISSUER + "/api/accounts/oauth/token";
    static final String DISCOVERY = ISSUER + "/.well-known/openid-configuration";
    static final String API = ISSUER + "/v1";

    private OpenAi() {}
}
