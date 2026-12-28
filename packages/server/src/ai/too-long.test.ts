/** Which refusals of a service mean that the chat doesn't fit it (Q0080, Q0091): only then does a new chat help. */
import { expect, it } from "vitest";
import { TOO_LONG } from "./calls.ts";

it.each([
  "prompt is too long: 210000 tokens > 200000 maximum",
  "Input is too long for requested model.",
  "This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.",
  "the request exceeds the available context size, try increasing it",
  "too many tokens in the request",
])("a chat that doesn't fit: %s", (why) => expect(TOO_LONG.test(why)).toBe(true));

it.each([
  "Invalid 'tools[0].function.description': string too long. Expected a string with maximum length 1024, but got a string with length 1126 instead.",
  "The tool name is too long",
])("not that: %s", (why) => expect(TOO_LONG.test(why)).toBe(false));
