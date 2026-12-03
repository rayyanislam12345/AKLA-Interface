// A voice note turned into the words of a request. The recording goes to
// Deepgram (the service the meeting recorder already uses) as WhatsApp made
// it, and comes back as text. People here speak English, Urdu, or both in
// one sentence: the Urdu setting writes the English words as English and
// the Urdu ones in Devanagari, so a request with Urdu in it is then put
// into plain English by the AI model, which is what the searches and the
// request log read.
//
// Nothing here knows about WhatsApp: bot.js hands in the recording's bytes.

// Words the firm's requests are full of, so they are heard as written.
export const KEYTERMS = [
  "SharePoint", "Data Room", "concession agreement", "direct agreement", "risk allocation matrix", "term sheet",
  "due diligence", "RFP", "legal opinion", "engagement letter", "memorandum", "first draft", "final draft", "tracked changes", "AKLA",
];

const NOT_LATIN = /[\p{Script=Devanagari}\p{Script=Arabic}]/u;

const INTO_ENGLISH = `This is the transcript of a WhatsApp voice note sent to a law firm's file finder. The speaker mixes Urdu and English and is asking for a document or an email.

Write the request in plain English, in one or two sentences. Keep every name, project name and document title as it was said. Add nothing that was not said, and do not answer the request. Reply with the request only.`;

/**
 * @param deepgramKey    the transcription service's key
 * @param anthropicJson  (body) => the AI provider's reply; used only for a request with Urdu in it
 * @param model          the model that puts such a request into English
 * @param keyterms       extra names to listen for (matters, clients)
 * @returns hear(bytes, mime) => the request's words ("" when nothing was said)
 */
export function createHearing({ deepgramKey, anthropicJson, model, keyterms = [], fetchImpl = fetch, log = () => {} }) {
  async function transcribe(bytes, mime) {
    const params = new URLSearchParams({ model: "nova-3", language: "hi", smart_format: "true" });
    for (const term of [...KEYTERMS, ...keyterms]) params.append("keyterm", term);
    const resp = await fetchImpl(`https://api.deepgram.com/v1/listen?${params}`, {
      method: "POST",
      headers: { Authorization: `Token ${deepgramKey}`, "Content-Type": mime || "audio/ogg" },
      body: bytes,
      signal: AbortSignal.timeout(60000),
    });
    if (!resp.ok) throw new Error(`the transcription service answered ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
    const data = await resp.json();
    return String(data.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "").replace(/\s+/g, " ").trim();
  }

  async function intoEnglish(said) {
    const reply = await anthropicJson({
      model,
      max_tokens: 300,
      system: INTO_ENGLISH,
      messages: [{ role: "user", content: said }],
    });
    return String(reply.content?.find((b) => b.type === "text")?.text ?? "").replace(/\s+/g, " ").trim();
  }

  return async function hear(bytes, mime) {
    const said = await transcribe(bytes, mime);
    if (!said || !NOT_LATIN.test(said)) return said;
    try {
      return (await intoEnglish(said)) || said;
    } catch (err) {
      // The searches read Urdu too, so the words as heard are still worth sending on.
      log(`could not put a voice note into English: ${err?.message ?? err}`);
      return said;
    }
  };
}

/** The recording's bytes and type from what WhatsApp's library hands back: a "data:" address or plain base64. */
export function recordingFrom(media, fallbackMime = "audio/ogg") {
  if (Buffer.isBuffer(media) || media instanceof Uint8Array) return { bytes: Buffer.from(media), mime: fallbackMime };
  const m = /^data:([^;,]+)[^,]*,(.*)$/s.exec(String(media ?? ""));
  const bytes = Buffer.from(m ? m[2] : String(media ?? ""), "base64");
  return { bytes, mime: (m ? m[1] : fallbackMime).trim() || fallbackMime };
}
