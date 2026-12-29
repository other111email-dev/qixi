package app.qixi.mobile.trial;

/** Where OpenAI is (developers.openai.com/siwc/token-sharing-open-source/sign-in, read 2026-12-29). The only copy in the app people get. */
final class OpenAi {
    static final String ISSUER = "https://auth.openai.com";
    static final String AUTHORIZE = ISSUER + "/api/accounts/authorize", TOKEN = ISSUER + "/api/accounts/oauth/token";
    static final String DISCOVERY = ISSUER + "/.well-known/openid-configuration";
    static final String API = "https://api.openai.com/v1";

    private OpenAi() {}
}
