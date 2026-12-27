/** What to send a person with their link (Q0082): the steps in the order they do them, Tailscale's when the address needs it. */
export function inviteMessage(o: { name: string; url: string; owner: string; expires: string }): string {
  const tailnet = /^https:\/\/[^/]+\.ts\.net(:\d+)?\//.test(o.url);
  const steps = [
    ...(tailnet
      ? ["Install Tailscale from https://tailscale.com/download and sign in to it.", `Accept the invitation to ${o.owner}'s server that comes separately, from Tailscale. Leave Tailscale on while you use Qixi.`]
      : []),
    `Open this link in the browser you want to use Qixi in, on a computer. It works once, until ${o.expires}:\n   ${o.url}`,
    `Next time, open ${new URL(o.url).origin} in the same browser.`,
  ];
  return [`Hi ${o.name},`, `you're invited to ${o.owner}'s Qixi: circuits and mechanics, in the browser.${tailnet ? " It is on a private network, so there is one thing to install first." : ""}`, steps.map((s, i) => `${i + 1}. ${s}`).join("\n"), "The link is for you alone. If it has ended, ask me for a new one."].join("\n\n") + "\n";
}
