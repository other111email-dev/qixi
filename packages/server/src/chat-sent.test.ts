/**
 * What a person sends in the chat is theirs (batch 32 review of g11, D0509, Y finding 5): ids chosen by the page can't
 * replace another person's attachment, a PDF over the size cap isn't kept, and only the sender (or an agent acting
 * for them) reads it back.
 */
import type { ChatAttachment } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { CHAT_FILE_MAX, keepSent, type SentStore, sentTo, withAttachments } from "./chat.ts";

const pdf = (id: string, data = "JVBERi0=", name = "amp.pdf"): ChatAttachment => ({ kind: "file", id, source: "drop", file: { name, data } } as ChatAttachment);

describe("PDFs and images sent in the chat", () => {
  it("keeps the bytes by id for the sender, out of the message", () => {
    const store: SentStore = { files: new Map(), images: new Map() };
    const a = [pdf("pdf-ab12")];
    keepSent(a, "Ben", store);
    expect(store.files.get("pdf-ab12")).toEqual({ data: "JVBERi0=", name: "amp.pdf", person: "Ben" });
    expect(a[0]!.file).toBeUndefined();
    expect(a[0]!.title).toBe("amp.pdf");
    expect(sentTo(store.files.get("pdf-ab12"), "Ben")).toBeDefined();
    expect(sentTo(store.files.get("pdf-ab12"), "Alice")).toBeUndefined();
    expect(sentTo(store.files.get("pdf-ab12"), undefined)).toBeUndefined();
  });

  it("another person's id gets a fresh one, so nothing of Ben's is replaced; the model is told the new id", () => {
    const store: SentStore = { files: new Map(), images: new Map() };
    keepSent([pdf("pdf-ab12")], "Ben", store);
    const theirs = [pdf("pdf-ab12", "T1RIRVI=", "other.pdf")];
    keepSent(theirs, "Alice", store);
    expect(store.files.get("pdf-ab12")!.person).toBe("Ben");
    expect(store.files.get("pdf-ab12")!.data).toBe("JVBERi0=");
    const fresh = theirs[0]!.id!;
    expect(fresh).toMatch(/^pdf-[0-9a-f]{8}$/);
    expect(store.files.get(fresh)).toMatchObject({ person: "Alice", name: "other.pdf" });
    expect(withAttachments("Port this", theirs)).toContain(`image: "${fresh}"`);
    // The same person sending again under their own id replaces their own.
    keepSent([pdf("pdf-ab12", "TkVX", "amp-v2.pdf")], "Ben", store);
    expect(store.files.get("pdf-ab12")).toMatchObject({ person: "Ben", name: "amp-v2.pdf" });
    // An image id another person has: also a fresh one.
    const img: ChatAttachment = { kind: "image", id: "pdf-ab12", source: "paste", image: { mediaType: "image/png", data: "iVBO" } };
    keepSent([img], "Alice", store);
    expect(img.id).toMatch(/^img-/);
  });

  it("a PDF over the cap isn't kept, and the model is told to ask for its path", () => {
    const store: SentStore = { files: new Map(), images: new Map() };
    const big = [pdf("pdf-big", "A".repeat(Math.ceil(CHAT_FILE_MAX / 3) * 4 + 4))];
    keepSent(big, "Ben", store);
    expect(store.files.size).toBe(0);
    expect(big[0]!.file).toBeUndefined();
    expect(big[0]!.id).toBeUndefined();
    expect(big[0]!.text).toMatch(/over 40 MB, so it wasn't kept/);
    expect(withAttachments("Port this", big)).toMatch(/\[PDF from the person \(dropped in\): amp\.pdf, not kept\.\]\nThis PDF is over 40 MB/);
  });
});
