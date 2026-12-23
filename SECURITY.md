# Security

## Reporting a problem

Please **don't open a public issue** for a security problem. Report it privately instead:

1. On this repository's GitHub page, open the **Security** tab.
2. Click **Report a vulnerability**.
3. Say what you found, how to reproduce it, and which Qixi version and system you used.

Only the author sees the report. You'll get an answer there, and the fix is credited to you if you like.

## What counts

Anything that lets someone else read, change or run things on your computer through Qixi, for example:

- a web page or another computer reaching the Qixi server or its session;
- a design file, knowledge base, STEP file or datasheet that makes Qixi run code or write outside its folders;
- Qixi Setup changing more than it shows;
- keys or private data leaking (logs, exports, the chat, an AI provider).

Qixi listens only on your own computer (`localhost`) by default. Its AI features send what you ask them to send to the provider you chose; that alone isn't a security problem, but something sent without your asking is.

## Versions

Only the latest release gets fixes for now.
