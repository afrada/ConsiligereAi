// server.js
const express = require("express");
const axios = require("axios");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Penyimpanan riwayat percakapan per session (berdasarkan IP)
const chatHistories = {};

// Konfigurasi API Copilot
const COPILOT_API_URL = "https://api.obscuraworks.org/api/ai/copilot";
const COPILOT_API_KEY = "Bearer obs-N9GacfsE5SDVNuAMk4Wu"; // Ganti jika perlu

// Helper: mendapatkan identitas unik dari request (IP address atau header)
const getSessionId = (req) => {
  // Gunakan IP address atau 'x-forwarded-for' jika ada
  const ip = req.headers["x-forwarded-for"] || req.socket.remoteAddress;
  return ip;
};

// Helper: membuat pesan konteks dari riwayat
const buildContextMessage = (history, currentPrompt) => {
  let contextString = "";
  if (history && history.length > 0) {
    // Ambil maksimal 8 pesan terakhir
    const recent = history.slice(-8);
    contextString = recent
      .map((msg) => `${msg.role === "user" ? "User" : "AI"}: ${msg.content}`)
      .join("\n");
  }

  // Tambahkan pesan user saat ini
  return `Percakapan Sebelumnya:\n${contextString || "(Tidak ada percakapan sebelumnya)"}\n\nPesan User Sekarang:\n${currentPrompt}\n\nJawab natural, singkat, dan sesuai konteks.`;
};

// Endpoint utama AI
app.post("/api/getsuzoai", async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) {
    return res.status(400).send("Prompt required");
  }

  const sessionId = getSessionId(req);

  // Inisialisasi riwayat jika belum ada
  if (!chatHistories[sessionId]) {
    chatHistories[sessionId] = [];
  }

  // Simpan pesan user
  chatHistories[sessionId].push({
    role: "user",
    content: prompt,
  });

  // Bangun pesan konteks
  const finalPrompt = buildContextMessage(chatHistories[sessionId], prompt);

  try {
    // Panggil API Copilot
    const response = await axios.post(
      COPILOT_API_URL,
      {
        message: finalPrompt,
        model: "default",
      },
      {
        headers: {
          Accept: "application/json",
          Authorization: COPILOT_API_KEY,
          "Content-Type": "application/json",
        },
        timeout: 30000, // 30 detik timeout
      },
    );

    // Ekstrak respons AI
    let aiResponse = "Maaf, format respons tidak dikenali.";
    let citations = [];

    if (response.data?.status === true && response.data?.data) {
      aiResponse = response.data.data.answer || aiResponse;
      citations = response.data.data.citations || [];
    } else if (typeof response.data === "string") {
      aiResponse = response.data;
    } else if (response.data?.result) {
      aiResponse = response.data.result;
    } else if (response.data?.message) {
      aiResponse = response.data.message;
    }

    // Ringkas respons untuk disimpan ke riwayat (opsional, agar tidak terlalu panjang)
    const shortAI = aiResponse.replace(/\n/g, " ").split(".")[0].slice(0, 120);

    // Simpan respons AI ke riwayat
    chatHistories[sessionId].push({
      role: "assistant",
      content: shortAI,
    });

    // Batasi riwayat maksimal 8 pesan terakhir
    if (chatHistories[sessionId].length > 8) {
      chatHistories[sessionId] = chatHistories[sessionId].slice(-8);
    }

    // Format teks (opsional: ubah markdown sederhana)
    let formattedText = aiResponse
      .replace(/^#+\s*(.*)$/gm, "*$1*")
      .replaceAll("**", "*");

    // Tambahkan sumber referensi jika ada
    let sourcesText = "";
    if (citations && citations.length > 0) {
      sourcesText = "\n\n*Sumber Referensi:*";
      citations.slice(0, 3).forEach((cit, index) => {
        if (cit.title && cit.url) {
          sourcesText += `\n${index + 1}. *${cit.title}* _${cit.url}_`;
        }
      });
    }

    const finalMessage = formattedText + sourcesText;
    res.send(finalMessage.trim());
  } catch (error) {
    console.error("Error calling Copilot API:", error.message);

    // Tangani error timeout / payload terlalu besar
    if (
      error.code === "ECONNABORTED" ||
      (error.response && error.response.status === 413) ||
      (error.response &&
        error.response.data &&
        JSON.stringify(error.response.data)
          .toLowerCase()
          .includes("terlalu panjang"))
    ) {
      // Hapus riwayat session untuk reset konteks
      delete chatHistories[sessionId];

      try {
        // Kirim ulang hanya dengan prompt sederhana tanpa riwayat
        const retryPrompt = `User:\n${prompt}\n\nJawab natural dan singkat.`;
        const retryResponse = await axios.post(
          COPILOT_API_URL,
          { message: retryPrompt, model: "default" },
          {
            headers: {
              Accept: "application/json",
              Authorization: COPILOT_API_KEY,
              "Content-Type": "application/json",
            },
            timeout: 30000,
          },
        );

        let retryAnswer = "Berhasil reconnect tetapi respons kosong.";
        let retryCitations = [];
        if (retryResponse.data?.status === true && retryResponse.data?.data) {
          retryAnswer = retryResponse.data.data.answer || retryAnswer;
          retryCitations = retryResponse.data.data.citations || [];
        } else if (typeof retryResponse.data === "string") {
          retryAnswer = retryResponse.data;
        }

        // Simpan riwayat baru (hanya pesan ini)
        chatHistories[sessionId] = [
          { role: "user", content: prompt },
          {
            role: "assistant",
            content: retryAnswer
              .replace(/\n/g, " ")
              .split(".")[0]
              .slice(0, 120),
          },
        ];

        let retryFormatted = retryAnswer
          .replace(/^#+\s*(.*)$/gm, "*$1*")
          .replaceAll("**", "*");

        let retrySources = "";
        if (retryCitations && retryCitations.length > 0) {
          retrySources = "\n\n*Sumber Referensi:*";
          retryCitations.slice(0, 3).forEach((cit, index) => {
            if (cit.title && cit.url) {
              retrySources += `\n${index + 1}. *${cit.title}* _${cit.url}_`;
            }
          });
        }

        return res.send(retryFormatted + retrySources);
      } catch (retryErr) {
        console.error("Retry error:", retryErr.message);
        return res
          .status(500)
          .send(
            "Context berhasil direset tetapi gagal reconnect ke AI server.",
          );
      }
    }

    // Error lain
    res.status(500).send("Terjadi kesalahan koneksi ke server AI.");
  }
});

// Jalankan server
app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Server running on port ${PORT}`);
});
