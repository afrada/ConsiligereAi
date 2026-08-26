const express = require("express");
const path = require("path");

const app = express();
const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const AI_API_URL = "https://gateway.gencipta.com/api/ai/groq";
const AI_API_KEY = "gencipta_live_dWSdI_WQC3Ox2LS5I_CncOAtloutjYhi";
const AI_MODEL = "openai/gpt-oss-120b";
const AI_SYSTEM_PROMPT = "Nama Anda Adalah ConsigliereAi";
const chatHistories = new Map();

app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(__dirname, "public")));

function getSessionId(req) {
  return req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress || "anonymous";
}

function buildPrompt(history, prompt) {
  const context = history.slice(-8).map((message) => `${message.role === "user" ? "User" : "AI"}: ${message.content}`).join("\n");
  return `Percakapan Sebelumnya:\n${context || "(Tidak ada percakapan sebelumnya)"}\n\nPesan User Sekarang:\n${prompt}\n\nJawab natural, singkat, dan sesuai konteks.`;
}

function extractAnswer(payload) {
  if (typeof payload === "string") return payload;
  return (
    payload?.data?.answer ||
    (typeof payload?.data === "string" ? payload.data : null) ||
    payload?.answer ||
    payload?.result ||
    payload?.data?.result ||
    payload?.message ||
    "Maaf, respons AI kosong."
  );
}

async function requestAI(prompt) {
  const params = new URLSearchParams({ prompt, model: AI_MODEL, system: AI_SYSTEM_PROMPT });
  const response = await fetch(`${AI_API_URL}?${params}`, {
    method: "GET",
    headers: {
      Accept: "application/json, image/*, audio/*, video/*, application/pdf, application/zip, text/html, */*",
      Authorization: `Bearer ${AI_API_KEY}`,
    },
    signal: AbortSignal.timeout(30000),
  });

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) throw Object.assign(new Error(`Gencipta API HTTP ${response.status}`), { status: response.status, details: payload });
  return extractAnswer(payload);
}

app.post("/api/getsuzoai", async (req, res) => {
  const prompt = req.body?.prompt;
  if (typeof prompt !== "string" || !prompt.trim()) return res.status(400).send("Prompt required");

  const sessionId = getSessionId(req);
  const history = chatHistories.get(sessionId) || [];
  const cleanPrompt = prompt.trim();

  try {
    const answer = await requestAI(buildPrompt(history, cleanPrompt));
    chatHistories.set(sessionId, [...history, { role: "user", content: cleanPrompt }, { role: "assistant", content: answer }].slice(-8));
    return res.type("text/plain").send(answer.trim());
  } catch (error) {
    console.error("Error calling Gencipta API:", error.message);
    return res.status(error.status || 502).json({ error: "Terjadi kesalahan koneksi ke server AI.", details: process.env.NODE_ENV === "development" ? error.details : undefined });
  }
});

app.get("/", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, "public", "index.html")));

app.listen(PORT, "0.0.0.0", () => console.log(`✅ Server running on port ${PORT}`));
