/**
 * /privacy (Qixi Q0410): what a Qixi server keeps, who gets what, and how it ends, open to anybody. Google Play and Apple ask for
 * such a page. The program is the same everywhere, but who answers for a server is only known from its settings
 * (`QIXI_OPERATOR`, `QIXI_OPERATOR_CONTACT`): without them the page says so, and isn't called a privacy policy.
 *
 * Each sentence is a claim about the code. Whoever changes what is kept, sent or deleted changes it here, with CHANGED.
 * Nothing of this server is in it but its public name and what its owner wrote for it.
 */
import { REPORT_LIMITS as MOST } from "@zhinu/core";
import { DEVICE_DAYS, IDLE_DAYS, INVITE_HOURS } from "./store.ts";
import { ASK_DAYS } from "./asks.ts";
import { MAIL, type Operator } from "./operator.ts";
import { escape, HEAD, PAGE_CSS } from "./page.ts";

export const PRIVACY_PATH = "/privacy";
const CHANGED = "30 December 2026";

const list = (...items: string[]) => `<ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul>`;

export function privacyPage(o: { nonce: string; operator?: Operator | undefined; host?: string | undefined; /** Whether people delete their account themselves here (Q0400). */ deletes?: boolean }): string {
  const { operator: by } = o, where = o.host ? ` at ${escape(o.host)}` : "", title = by ? "Privacy policy" : "What Qixi keeps, and who gets it";
  const contact = by && `<a href="${escape(MAIL.test(by.contact) ? `mailto:${by.contact}` : by.contact)}">${escape(by.contact)}</a>`;
  const ask = contact ? `write to ${contact}` : "ask whoever runs this server";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${HEAD}<title>${title} · Qixi</title><style nonce="${o.nonce}">${PAGE_CSS}main{max-width:680px}h2{font-size:16px;margin:24px 0 4px}ul{margin:8px 0;padding-left:20px}li{margin:6px 0}</style></head><body><main>
<h1>${title}</h1>
${by ? `<p>For the Qixi server${where}, and for the Qixi app when it shows this server. <b>${escape(by.name)}</b> runs it. Questions about your data, or to see, correct or remove it: ${contact}.</p>${by.note ? `<p>${escape(by.note)}</p>` : ""}`
    : `<p><b>Nobody has filled in who runs this Qixi${where}.</b> So this isn't a privacy policy yet, and no promise of whoever runs it. It says what the program does as it comes. For anything else ask whoever invited you.</p>
<p class="muted">For whoever runs it: QIXI_OPERATOR and QIXI_OPERATOR_CONTACT in the server's settings.</p>`}
<p>Qixi is a program for drawing circuits and mechanical parts. Many people run servers of their own with it. This page is about this one only; in the app, another server has a page of its own.</p>

<h2>What this server keeps</h2>
${list(
    "<b>Who you are here:</b> your name, what you may do, and who invited you. If you sign in with Google or GitHub: that service's number for your account, and its e-mail address (Google) or user name and public picture (GitHub). Never a password. The server admins see which account it is.",
    `<b>Where you are signed in:</b> for each browser or app a name such as “Firefox on Android”, when it signed in and the day it was last used. A sign-in ends after ${DEVICE_DAYS} days, or after ${IDLE_DAYS} days without use. An invitation ends after ${INVITE_HOURS} hours, a request to join after ${ASK_DAYS} days; that a request was refused stays noted.`,
    "<b>What you make:</b> knowledge bases with their designs, notes, drawings, files and results. Their history says who changed what and when, and whether an AI did.",
    "<b>What you write:</b> your chats with an AI, with the pictures, videos and files you add, and your messages in shared rooms. From photos that you add there, the place where they were taken is removed, unless you choose to keep it or your browser can't read the photo. Other files, videos too, stay as they are.",
    "<b>Your settings,</b> and how much you used the server's own AIs. Commands typed with “/” are counted, without names.",
    "<b>What you said once:</b> that you're OK with the <a href=\"/terms\">rules for writing to others</a>, which AI services your chats may go to, and whom you blocked. Your account lists the last two, and you can undo them there.",
    `<b>Reports:</b> who reported what and why, with the message and its files as they were, its writer, when it was written and the room's title, or an answer of an AI with what its person chose to send. A report is deleted ${MOST.doneDays} days after a server admin has marked it as done, and after ${MOST.mostDays} days at the latest. When you leave the server, your name and what you wrote go from the reports you sent, and those about an answer in your own chat go whole; a report about you stays until its time is over.`,
    "<b>Keys for an AI</b> that you enter, until you remove them; if you choose not to have one remembered, until you sign out. They aren't encrypted on the server.",
    "<b>For notifications,</b> if you turn them on: the address your browser's maker gives for it, until you turn them off or sign out there.",
    "<b>Its log</b> of what went wrong. Network addresses are used to hold back floods of requests, in memory only; one that sends far too many can get into the log. The log ends as the server's system is set up.",
  )}
<p>In your browser or app Qixi keeps the sign-in cookie, settings of the page, and what you haven't sent yet. It has no cookies of others.</p>

<h2>Who can see it here</h2>
${list(
    "The people in a knowledge base see what is in it, with the names of who made it. Rooms are read by everybody who is in them. Your chats with an AI are shown to nobody else.",
    "What you report goes to the server admins, with your name; not to one it is about. Of a message they also see when it was written, the room's title and the knowledge base's name, but not the name of a private one. In Qixi, nobody else is told that you reported or blocked somebody.",
    "<b>Whoever runs the server can read everything on it,</b> chats and saved keys too.",
    "A program or agent that you connect sees what you may see, until you disconnect it.",
  )}

<h2>What goes to others, and when</h2>
${list(
    "<b>An AI, when you give it something to do.</b> Before your chat first goes to a service, Qixi asks you and names it; in Your account you can take that back. Then it gets your message, the conversation so far, the pictures you add, and what the AI looks up in your knowledge base to answer. That can hold names of people. Of a video it gets still pictures. It goes to the service whose AI is chosen: with your own key, to the service you entered (for example Google, Anthropic or OpenAI); with an AI of this server, to the service its admin chose, or to none if it runs here. Your account, Your AIs, lists them. What a service does with it is in its own terms.",
    "<b>Speech:</b> where it is set up, everybody signed in can speak instead of typing. This server turns it into words itself, unless its admin chose a service for that. Then only server admins can speak here, and the recording goes to that service, after whoever speaks said yes to it. The recording isn't kept here.",
    "<b>Your own computer,</b> if you connected it with Qixi Connect and chose its AI: your message goes to that computer, and from there to the maker of the AI on it.",
    "<b>The AI of somebody else in a room:</b> an agent can read the rooms that its person may read, and its maker gets what it reads. Its person can also let it use tools there: then its maker gets what it looks up in the knowledge base to answer, and that can stand in its answer, for everybody in the room. When you call an agent yourself, Qixi asks you before the first time.",
    "<b>Discord,</b> if a room is linked with a channel there: each message, its files and your name as shown here. The room says so at the top. Discord keeps it under its own rules, and everybody in that channel can read it. What is written there comes here, with the writer's name and Discord's number for them.",
    "<b>Google or GitHub, when you sign in with them:</b> they learn that you sign in to this Qixi.",
    "<b>Your browser's maker</b> (Google, Apple, Mozilla or Microsoft), if you turn on notifications in a browser: that there is one for you, and when. The words are encrypted for your browser. The Android app doesn't use these services: it asks this server itself.",
    "<b>Shops and libraries of parts,</b> when somebody who may do that searches there: the words they search for, never a design by itself. They see this server's address, not yours.",
  )}
<p>Pages that you open from Qixi in another window are under their own rules.</p>

<h2>What Qixi doesn't do</h2>
<p>It has no ads and no analytics, doesn't follow you to other apps or pages, and sends nothing about you to the people who make the program. No part of it sells data.</p>

<h2>The Android app</h2>
<p>It shows the pages of the one server you choose, over encrypted connections only. On the phone it keeps that server's address, your sign-in and your answers about the camera and notifications, and leaves them out of the phone's backup.</p>
${list(
    "<b>Camera:</b> for photos, videos and scanning codes that you start. <b>Microphone:</b> for the sound of such a video, and for speaking where the server offers that. The app asks you first, for each server, and then Android does.",
    "<b>Notifications,</b> if you turn them on: that an answer is ready, that an AI needs your OK, or that somebody calls you.",
    "<b>Running in the background and after a restart of the phone,</b> only with notifications on: it goes on asking this server while an answer you wait for is being made, with a line that Android shows meanwhile, and looks about every quarter of an hour otherwise.",
    "<b>Files and pictures:</b> only those you pick, or send to Qixi from another app. A photo taken with the phone's own camera app also stays in its gallery.",
    "It doesn't ask for your location, contacts or the list of your apps. Android itself may compare addresses with Google's list of dangerous pages, as it does in other apps.",
  )}

<h2>How long, and how to delete it</h2>
${list(
    "A message in a room that you take back is erased here, with its files. What went to Discord is deleted there too, as long as the room is linked.",
    "<b>A chat, file or knowledge base that you delete in Qixi isn't erased at once:</b> it goes to a trash on the server, so that it can come back. It stays there until whoever runs the server removes it.",
    "The server makes a backup every night and keeps the last eight, if it is set up as Qixi comes. Others, from before an update or asked for, stay until newer ones take their place, and those that whoever runs it makes by hand until they delete them. So does what was here before they put a backup back. What is erased is in all of these until then.",
    o.deletes
      ? `<b>Your account:</b> in Qixi, Your account, <b>Delete my account…</b>, or at <a href="/delete-account">/delete-account</a> without the app. You have 7 days to change your mind. That page says what goes and what stays.`
      : `<b>Your account:</b> ${ask}. They can take you off the server, which ends your sign-ins, linked accounts and saved AI keys. What you made together with others stays, with your name.`,
  )}
<p>To get your designs, open Your account, <b>Download my designs…</b></p>

<h2>Changes</h2>
<p>This page is part of the program and changes with it. Last changed on ${CHANGED}.</p>
<p><a href="/">Back to Qixi</a></p>
</main></body></html>`;
}
