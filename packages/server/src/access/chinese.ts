/**
 * The sign-in pages in Simplified Chinese (Qixi Q0560). They load no page bundle, so the words of `packages/ui/words` don't reach them:
 * the English page is made as ever, and its sentences are exchanged on the way out. A sentence that isn't here stays English.
 * The privacy, rules and account-deletion pages stay English until a person who reads both has written them: people hold Qixi to those.
 * Not checked by a person who reads Chinese yet.
 */
import type { IncomingMessage } from "node:http";
import { DELETE_ACCOUNT_PATH, TERMS_PATH } from "@zhinu/core";
import { type Language, LANGUAGE_KEY, LANGUAGES, languageCookie, languageOf } from "@zhinu/core/words";
import { PRIVACY_PATH } from "./privacy.ts";

/** The language somebody chose in Qixi's settings on this browser, else what the browser asks for. */
export function wantsChinese(req: IncomingMessage): boolean {
  const chosen = /(?:^|;\s*)qixi-language=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
  return languageOf(chosen ?? String(req.headers["accept-language"] ?? "").split(",")[0]!.split(";")[0]!.trim()) === "zh-CN";
}

/** `{0}`: a name or number that is put in. No quotes, `<` or `\` in a translation that the English hasn't: many stand inside a script. */
export const CHINESE: readonly (readonly [english: string, chinese: string])[] = [
  ["Sign in to Qixi", "登录 Qixi"],
  ["Qixi answers only its own computer", "Qixi 只响应它自己的电脑"],
  ["{0}'s account is being deleted, and they are signed in here.", "{0} 的账户正在删除，并且在这里登录着。"],
  ["Keep the account", "保留账户"],
  ["You need a link from the server admin: copy it and paste it here.", "你需要服务器管理员给的链接：请复制并粘贴到这里。"],
  ["You need a link from the server admin: open it in this browser, or paste it here.", "你需要服务器管理员给的链接：请在此浏览器中打开，或粘贴到这里。"],
  [" Or choose an account below.", "或在下面选择一个账户。"],
  [" Without one, choose an account below: for now anyone may come in.", "没有链接时，请在下面选择一个账户：目前任何人都可以进入。"],
  [" Without one, choose an account below: then you can ask to join.", "没有链接时，请在下面选择一个账户：然后可以请求加入。"],
  ["What you shared waits on this device for up to {0} minutes. Once you're signed in, Qixi asks where to put it.", "你分享的内容会在此设备上最多等待 {0} 分钟。登录后，Qixi 会询问放在哪里。"],
  ["Sign-in link", "登录链接"],
  [">Continue<", ">继续<"],
  [" hidden>Sign in<", " hidden>登录<"],
  ["With an account", "使用账户"],
  ["If you have a link, open it first and choose the account here, once. Afterwards it signs you in on any device, without a link. The server admin sees which account it is.", "如果你有链接，请先打开它，并在这里选择一次账户。之后它就能让你在任何设备上登录，无需链接。服务器管理员能看到是哪个账户。"],
  ["An account works for people who were invited: open your link first and choose the account here, once. Afterwards it signs you in on any device, without a link. The server admin sees which account it is.", "账户供受邀请的人使用：请先打开你的链接，并在这里选择一次账户。之后它就能让你在任何设备上登录，无需链接。服务器管理员能看到是哪个账户。"],
  ["There are no passwords here. The server admin makes links in Settings, under Server.", "这里没有密码。服务器管理员在“设置”的“服务器”中创建链接。"],
  ["There are no passwords. The server admin makes links in Settings, under Server.", "没有密码。服务器管理员在“设置”的“服务器”中创建链接。"],
  [">Privacy</a>: what Qixi keeps, and who gets it.", ">隐私</a>（英文）：Qixi 保存什么，谁会得到。"],
  [">Rules</a> for writing to others.", ">规则</a>（英文）：给别人写消息时须遵守。"],
  ["Get the app: ", "获取应用："],
  ["Install Qixi", "安装 Qixi"],
  ["Your Qixi is somewhere else?", "你的 Qixi 在别处？"],
  ["Change server", "更换服务器"],
  ["To use it from a phone or another computer, its owner starts it with ZHINU_LAN=1 (this Wi-Fi only) or with sign-in on, and makes a sign-in link in Settings, under People and devices.", "要从手机或另一台电脑使用，其所有者需要用 ZHINU_LAN=1 启动它（仅限此 Wi-Fi）或启用登录，并在“设置”的“人员与设备”中创建登录链接。"],
  ["This link doesn't work any more: each link works once, and only for a day. Ask the server admin for a new one.", "这个链接已失效：每个链接只能用一次，且只在一天内有效。请向服务器管理员要新的链接。"],
  ["Qixi didn't answer. Reload to try again.", "Qixi 没有响应。请重新加载后再试。"],
  ["Qixi didn't answer. Start again in the app.", "Qixi 没有响应。请在应用中重新开始。"],
  ["Qixi didn't answer. Try again.", "Qixi 没有响应。请重试。"],
  ["That didn't work. Start again in the app.", "没有成功。请在应用中重新开始。"],
  ["That didn't work. Try again.", "没有成功。请重试。"],
  ["That didn't work", "没有成功"],
  ["\"Try again\"", "\"重试\""],
  ["\"This link signs this browser in as \"", "\"这个链接会让此浏览器登录，身份是 \""],
  ["\"). It stays signed in for up to \"", "\")。登录状态最多保持 \""],
  ["\" days, and is signed out when nobody uses it for \"", "\" 天，若连续无人使用则会退出，期限为 \""],
  ["\" days.\"", "\" 天。\""],
  ["\"Sign in as \"", "\"登录：\""],
  ["Tap Share (it may be behind the menu button beside the address), then Add to Home Screen.", "点“共享”（可能在地址旁的菜单按钮中），再点“添加到主屏幕”。"],
  ["Open the browser's menu, then Install app or Add to Home screen.", "打开浏览器菜单，再点“安装应用”或“添加到主屏幕”。"],
  ["Open Edge's menu, then Apps, then Install this site as an app.", "打开 Edge 的菜单，选择“应用”，再选“将此站点作为应用安装”。"],
  ["Open Chrome's menu, then Cast, save, and share, then Install page as app. Another browser may have it in its own menu.", "打开 Chrome 的菜单，选择“投放、保存和分享”，再选“将页面作为应用安装”。其他浏览器可能在自己的菜单中提供此功能。"],
  ["In Safari's menu File, choose Add to Dock.", "在 Safari 的“文件”菜单中选择“添加到程序坞”。"],
  ["This browser can't do it. Open this address in Chrome or Edge, or on your phone.", "此浏览器不支持。请在 Chrome 或 Edge 中，或在手机上打开这个地址。"],
  ["Sign in here first: then the app is signed in too.", "请先在这里登录：这样应用也会是登录状态。"],
  // After a service (Google, GitHub), and asking to join.
  ["Back to Qixi", "返回 Qixi"],
  [">Go on<", ">继续<"],
  [">Ask to join<", ">请求加入<"],
  [">Come in<", ">进入<"],
  [">Add it<", ">添加<"],
  [">Don't add it<", ">不添加<"],
  ["After their yes, sign in with {0} here again and you are in, without a link.", "对方同意后，再次在这里用 {0} 登录即可进入，无需链接。"],
  ["\"This page goes on by itself when you're let in. You can also close it and sign in with \"", "\"获准进入后此页面会自动继续。你也可以关闭它，以后再登录，使用 \""],
  ["\"No answer yet, and this page has stopped looking. You can also close it and sign in with \"", "\"还没有答复，此页面已停止查询。你也可以关闭它，以后再登录，使用 \""],
  ["\" later.\"", "\"。\""],
  ["\"Check again\"", "\"再次查询\""],
  ["\"Sign in with \"", "\"使用此账户登录：\""],
  ["If this keeps happening in the app: sign in to Qixi in Safari, then add it to the Home Screen again. Or go back and paste a link.", "如果在应用中一直这样：请在 Safari 中登录 Qixi，再重新添加到主屏幕。或者返回并粘贴链接。"],
  ["Back to the Qixi app", "返回 Qixi 应用"],
  ["Sign in to the Qixi app", "登录 Qixi 应用"],
  ["One more step: go back to the app, and it signs you in.", "还差一步：返回应用，它会让你登录。"],
  ["One moment…", "请稍候…"],
  ["Open the Qixi app", "打开 Qixi 应用"],
  ["This Qixi doesn't offer that.", "这个 Qixi 不提供此功能。"],
  ["You aren't signed in here any more. Sign in first, then add the account.", "你已不在这里登录。请先登录，再添加账户。"],
  ["Sign in first, then add the account.", "请先登录，再添加账户。"],
  ["That account can't be added", "无法添加该账户"],
  ["{0} hasn't confirmed an address of it, so nobody could tell here whose account it is. Choose another one, or sign in with your link alone.", "{0} 没有确认它的地址，所以这里无法知道它是谁的账户。请另选一个，或只用你的链接登录。"],
  ["Is this your account?", "这是你的账户吗？"],
  ["Add {0} to {1}? Whoever has this {2} account can then sign in here as {3}. If it isn't yours, don't add it.", "将 {0} 添加到 {1}？之后持有此 {2} 账户的人都可以在这里以 {3} 的身份登录。如果不是你的，请不要添加。"],
  ["{0} can sign in with this {1} account ({2}) from now on.", "从现在起，{0} 可以用此 {1} 账户（{2}）登录。"],
  ["{0} can sign in with this {1} account from now on.", "从现在起，{0} 可以用此 {1} 账户登录。"],
  ["Signed in", "已登录"],
  ["You're signed in as {0}. Make one of your own, or ask whoever invited you to let you into theirs.", "你已以 {0} 的身份登录。请创建自己的知识库，或请邀请你的人让你进入他们的知识库。"],
  ["You're signed in as {0}.", "你已以 {0} 的身份登录。"],
  ["This link was used, has ended or was replaced meanwhile. Ask the server admin for a new one.", "这个链接已被使用、已失效或已被替换。请向服务器管理员要新的链接。"],
  ["It was used, has ended or was replaced meanwhile. Ask the server admin for a new one.", "它已被使用、已失效或已被替换。请向服务器管理员要新的链接。"],
  ["This link doesn't work any more", "这个链接已失效"],
  ["Come in?", "进入？"],
  ["Anyone with a {0} account may come in for now. Everybody here sees everything in it, what you make too: put in nothing private. They will see you as {1}.", "目前任何有 {0} 账户的人都可以进入。这里的所有人都能看到其中的一切，包括你创建的内容：请不要放入私密内容。他们看到你的名字是 {1}。"],
  ["Only for people who were invited", "仅限受邀请的人"],
  ["You're signed in with {0} as {1}, but you haven't been let into this Qixi yet.", "你已用 {0} 以 {1} 的身份登录，但还没有获准进入这个 Qixi。"],
  ["You're signed in with {0}, but you haven't been let into this Qixi yet.", "你已用 {0} 登录，但还没有获准进入这个 Qixi。"],
  ["Were you invited? Then open your invitation link and choose {0} there.", "你收到邀请了吗？请打开邀请链接，并在那里选择 {0}。"],
  ["Otherwise ask the server admin for one.", "否则请向服务器管理员要一个链接。"],
  ["{0} hasn't confirmed your address, so you can't ask to join here: the server admin couldn't tell who asks.", "{0} 没有确认你的地址，所以你不能在这里请求加入：服务器管理员无法知道是谁在请求。"],
  ["This {0} account was linked here before. Are you still signed in here in another browser? Then link it there again, in Your account, and don't ask to join.", "此 {0} 账户以前在这里关联过。你是否仍在另一个浏览器中登录着？如果是，请在那里的“你的账户”中重新关联，不要请求加入。"],
  ["Ask to join this Qixi", "请求加入这个 Qixi"],
  ["Ask to join, and the server admin decides: they see this address and since when you wait.", "请求加入，由服务器管理员决定：他们会看到这个地址以及你从何时开始等待。"],
  ["Ask to join, and the server admin decides: they see this handle and since when you wait.", "请求加入，由服务器管理员决定：他们会看到这个用户名以及你从何时开始等待。"],
  ["Many people asked from your network. Try again in an hour, or ask the server admin for a link.", "你的网络中有很多人提出了请求。请一小时后重试，或向服务器管理员要链接。"],
  ["Many people came from your network. Try again in an hour, or ask the server admin for a link.", "你的网络中有很多人进入。请一小时后重试，或向服务器管理员要链接。"],
  ["Sign in to see the answer", "登录以查看答复"],
  ["This page can't look any more. Go back to Qixi and sign in with your account: then you see how it stands.", "此页面不能再查询了。请返回 Qixi 并用你的账户登录：之后就能看到结果。"],
  ["The server admin let you in", "服务器管理员已准许你进入"],
  ["Sign in with {0} once more, and you are in.", "再用 {0} 登录一次即可进入。"],
  ["Your request has ended", "你的请求已结束"],
  ["Nobody waits here any more with your {0} account ({1}). Go back to Qixi and sign in with it to see what you can do.", "这里已没有用你的 {0} 账户（{1}）等待的请求。请返回 Qixi 并用它登录，看看可以做什么。"],
  ["You are here already as {0}, and nothing was changed. To come in as somebody else, use another browser or sign out first.", "你已以 {0} 的身份在这里，没有更改任何内容。要以别的身份进入，请使用另一个浏览器或先退出登录。"],
  ["You are here already", "你已经在这里"],
  ["This Qixi doesn't let everybody in any more. Sign in with {0} again to see what you can do.", "这个 Qixi 不再让所有人进入。请再用 {0} 登录，看看可以做什么。"],
  ["Waiting for the server admin", "正在等待服务器管理员"],
  ["The server admin sees that your {0} account ({1}) asks to join. Without an answer the request ends after {2} days.", "服务器管理员能看到你的 {0} 账户（{1}）请求加入。如果没有答复，请求会在 {2} 天后结束。"],
  ["The server admin said no", "服务器管理员没有同意"],
  ["The server admin didn't let your {0} account ({1}) in, and it can't ask again. If you are signed in here in another browser, link the account there, in Your account: then it works again.", "服务器管理员没有准许你的 {0} 账户（{1}）进入，它也不能再次请求。如果你在另一个浏览器中登录着，请在那里的“你的账户”中关联此账户：之后就能使用。"],
  ["You are in", "你已进入"],
  ["Sign in with {0} again.", "请再用 {0} 登录。"],
  ["This took too long, was used already, or began in another app. Go back to Qixi and start again.", "用时太长、已被使用，或是从另一个应用开始的。请返回 Qixi 重新开始。"],
  ["This took too long, was used already, or began in another browser. Start again.", "用时太长、已被使用，或是从另一个浏览器开始的。请重新开始。"],
  ["{0} couldn't say who you are. Try again, or use a link from the server admin.", "{0} 无法确认你是谁。请重试，或使用服务器管理员给的链接。"],
  ["{0} didn't answer. Try again, or use a link from the server admin.", "{0} 没有响应。请重试，或使用服务器管理员给的链接。"],
  ["This Qixi doesn't offer signing in with {0}.", "这个 Qixi 不提供用 {0} 登录。"],
  ["This Qixi has no public address set, so the app can't sign in with an account here. Use a link from the server admin.", "这个 Qixi 没有设置公开地址，所以应用不能在这里用账户登录。请使用服务器管理员给的链接。"],
  ["You didn't allow it at {0}, so nothing was changed.", "你没有在 {0} 允许，所以没有更改任何内容。"],
  ["Too many people are signing in just now. Try again in a moment.", "现在登录的人太多。请稍后重试。"],
  ["Qixi couldn't read its list of people. The server admin finds why in Qixi's log.", "Qixi 无法读取人员列表。服务器管理员可在 Qixi 的日志中找到原因。"],
  ["Open the link in the browser you want to sign in.", "请在你想登录的浏览器中打开链接。"],
  ["This Qixi answers only its own computer.", "这个 Qixi 只响应它自己的电脑。"],
  // Signed in, and in no knowledge base.
  ["You aren't in a knowledge base here yet", "你还没有加入这里的知识库"],
  ["In Qixi only you see what is in your own. The server admin sees that you have one, its size and when it was last used, and may pause it. Whoever runs this server can get at everything on it, yours too: they can read its files, or sign in as you.", "在 Qixi 中只有你能看到自己知识库的内容。服务器管理员能看到你有一个知识库、它的大小和最近使用时间，并可以暂停它。运行这台服务器的人可以访问其中的一切，包括你的：他们可以读取文件，或以你的身份登录。"],
  ["Make my own", "创建我自己的"],
];

const quote = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#39;)");
// The longest first, so a sentence goes before a part of it.
const SENTENCES = [...CHINESE].sort((a, b) => b[0].length - a[0].length).map(([en, zh]) => ({ zh, re: new RegExp(en.split(/\{\d+\}/).map(quote).join("([^<>\"\\n]{1,200}?)"), "g") }));

/** A sign-in page or one of its sentences, in Chinese as far as it is known. */
export function toChinese(text: string): string {
  // What stands in a <pre> is meant for a program.
  const cut = text.indexOf("<pre>"), rest = cut < 0 ? "" : text.slice(cut);
  let out = cut < 0 ? text : text.slice(0, cut);
  for (const { re, zh } of SENTENCES) out = out.replace(re, (_, ...put: unknown[]) => zh.replace(/\{(\d+)\}/g, (_m, i: string) => String(put[Number(i)])));
  // Google and GitHub ask that their buttons say this.
  return out.replace(/(<\/svg>|data-with="github">)Sign in with (Google|GitHub)/g, "$1使用 $2 登录").replace('<html lang="en">', '<html lang="zh-CN">') + rest;
}

const ENGLISH_ONLY: ReadonlySet<string> = new Set([PRIVACY_PATH, TERMS_PATH, DELETE_ACCOUNT_PATH]);
/**
 * On the sign-in page, for who can't read it: the other language in its own name, where the page is in Chinese or the browser asks for Chinese too.
 * The choice is the one Qixi's settings keep. The link's code goes back into the address, so that the page finds it again (page.ts takes it out).
 */
function withWayOut(html: string, to: Language): string {
  const nonce = /<script nonce="([^"]+)">/.exec(html)?.[1];
  if (!nonce || !html.includes('<form id="paste">')) return html;
  return html.replace("</main>", () => `<p class="muted"><a id="language" href="/" lang="${to}">${LANGUAGES[to]}</a></p>
<script nonce="${nonce}">document.getElementById("language").onclick = (e) => {
  e.preventDefault();
  try { localStorage.setItem(${JSON.stringify(LANGUAGE_KEY)}, ${JSON.stringify(to)}); } catch {}
  document.cookie = ${JSON.stringify(languageCookie(to))};
  if (code) history.replaceState(null, "", location.pathname + location.search + "#" + code);
  location.reload();
};</script>
</main>`);
}
/** A page of the server's own, as the one who asked for it reads it. */
export function pageFor(req: IncomingMessage, html: string): string {
  if (ENGLISH_ONLY.has((req.url ?? "").split("?")[0]!)) return html;
  if (wantsChinese(req)) return withWayOut(toChinese(html), "en");
  return /(^|,)\s*zh\b/i.test(String(req.headers["accept-language"] ?? "")) ? withWayOut(html, "zh-CN") : html;
}

/** What the sign-in page is told: its sentences alone, never a name, an address or a code. */
export function answerFor(req: IncomingMessage, body: unknown): unknown {
  if (!body || typeof body !== "object" || (req.url ?? "").split("?")[0] !== "/sign-in" || !wantsChinese(req)) return body;
  return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, typeof v === "string" && (k === "error" || k === "title" || k === "text") ? toChinese(v) : v]));
}
