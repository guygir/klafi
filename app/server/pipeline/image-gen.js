import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findLikenessReferences } from "./likeness-refs.js";
import { buildCardArtPrompt, buildCardArtReference, buildSharedArtSystemPrompt, normalizeStylePreset } from "./weekly-set.js";

function sanitizeFilePart(value) {
  return String(value || "card")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 64);
}

function extensionForMime(contentType) {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("webp")) return "webp";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  if (ct.includes("svg")) return "svg";
  return "png";
}

export async function storeGeneratedArt({
  bytes,
  contentType = "image/png",
  setId,
  cardId,
  dataDir,
  fetchImpl = fetch,
  env = process.env,
}) {
  const ext = extensionForMime(contentType);
  const stamp = Date.now().toString(36);
  const fileName = `${sanitizeFilePart(setId)}-${sanitizeFilePart(cardId)}-${stamp}.${ext}`;

  // Production: upload directly to Vercel Blob via REST API (zero extra dependencies)
  if (env.BLOB_READ_WRITE_TOKEN) {
    const pathname = `klafi-cards/${sanitizeFilePart(setId)}/${fileName}`;
    const response = await fetchImpl(`https://blob.vercel-storage.com/${pathname}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${env.BLOB_READ_WRITE_TOKEN}`,
        "x-content-type": contentType,
        "x-add-random-suffix": "1",
        "content-type": contentType,
      },
      body: bytes,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`BLOB_UPLOAD_HTTP_${response.status}:${detail.slice(0, 120)}`);
    }
    const payload = await response.json();
    if (!payload?.url) throw new Error("BLOB_UPLOAD_MISSING_URL");
    return { url: payload.url, storage: "vercel-blob" };
  }

  // Local dev / test fallback: persist under <dataDir>/generated-art/
  const dir = path.join(dataDir, "generated-art");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, fileName), bytes);
  return { url: `/generated-art/${encodeURIComponent(fileName)}`, storage: "local-disk" };
}

function resolveProvider(preset, env) {
  const requested = preset?.provider && preset.provider !== "auto"
    ? preset.provider
    : (env.IMAGE_GEN_PROVIDER && env.IMAGE_GEN_PROVIDER !== "auto" ? env.IMAGE_GEN_PROVIDER : "auto");
  if (requested !== "auto") return requested;
  if (env.GEMINI_API_KEY) return "gemini";
  if (env.OPENAI_API_KEY) return "openai";
  if (env.FLUX_API_KEY && env.FLUX_API_URL) return "flux";
  return null;
}

const STYLE_REFS_DIR = fileURLToPath(new URL("./style-refs/", import.meta.url));

async function loadStyleReferences(preset) {
  const refs = [];
  for (const name of preset?.styleReferences || []) {
    try {
      const bytes = await readFile(path.join(STYLE_REFS_DIR, path.basename(name)));
      refs.push({ bytes, mimeType: /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg", name });
    } catch {
      // a missing style sheet only weakens the style, never blocks generation
    }
  }
  return refs;
}

/** Tells the model which attached images are the person and which are style only. */
export function describeReferenceImages({ likenessCount = 0, styleCount = 0 } = {}) {
  if (!likenessCount && !styleCount) return "";
  const lines = ["Attached reference images, in order:"];
  if (likenessCount) {
    lines.push(`- Images 1–${likenessCount}: recent PHOTOS of the real person on this card. Use them only for the face and likeness: copy facial structure, hairline, beard/facial hair, eyes, nose, mouth, age and typical expression as faithfully as a caricaturist drawing from life. Ignore their backgrounds, lighting and photo style.`);
  }
  if (styleCount) {
    const from = likenessCount + 1;
    lines.push(`- Images ${from}–${likenessCount + styleCount}: STYLE references only. Copy their line quality and doodle feel; do not copy their content.`);
  }
  return lines.join("\n");
}

export async function callImageProvider({
  prompt,
  preset,
  referenceImages = [],
  fetchImpl = fetch,
  env = process.env,
}) {
  const provider = resolveProvider(preset, env);
  if (!provider) throw new Error("NO_IMAGE_API_KEY_CONFIGURED");

  if (provider === "gemini" && !/^imagen/i.test(preset?.model || env.IMAGE_GEN_MODEL || "")) {
    if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY_MISSING");
    // Gemini image models accept reference images alongside the prompt.
    const model = preset?.model || env.IMAGE_GEN_MODEL || "gemini-2.5-flash-image";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{
          role: "user",
          parts: [
            { text: prompt },
            ...referenceImages.map((ref) => ({ inlineData: { mimeType: ref.mimeType, data: Buffer.from(ref.bytes).toString("base64") } })),
          ],
        }],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:4" } },
      }),
    });
    if (!response.ok) throw new Error(`GEMINI_IMAGE_HTTP_${response.status}`);
    const payload = await response.json();
    const imagePart = (payload?.candidates?.[0]?.content?.parts || []).find((p) => p?.inlineData?.data);
    if (!imagePart) throw new Error("GEMINI_IMAGE_EMPTY");
    return {
      bytes: Buffer.from(imagePart.inlineData.data, "base64"),
      contentType: imagePart.inlineData.mimeType || "image/png",
      provider: "gemini",
      model,
    };
  }

  if (provider === "gemini") {
    if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY_MISSING");
    // Imagen is text-only: reference images cannot be attached.
    const model = preset?.model || env.IMAGE_GEN_MODEL;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:predict?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: {
          sampleCount: 1,
          aspectRatio: "3:4",
          personGeneration: "allow_adult",
        },
      }),
    });
    if (!response.ok) throw new Error(`GEMINI_IMAGE_HTTP_${response.status}`);
    const payload = await response.json();
    const b64 = payload?.predictions?.[0]?.bytesBase64Encoded;
    const mime = payload?.predictions?.[0]?.mimeType || "image/png";
    if (!b64) throw new Error("GEMINI_IMAGE_EMPTY");
    return {
      bytes: Buffer.from(b64, "base64"),
      contentType: mime,
      provider: "gemini",
      model,
    };
  }

  if (provider === "openai") {
    if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY_MISSING");
    const model = preset?.model || env.IMAGE_GEN_MODEL || "gpt-image-1";
    const baseUrl = (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
    let response;
    if (referenceImages.length) {
      // The edits endpoint takes the reference images as inputs.
      const form = new FormData();
      form.append("model", model);
      form.append("prompt", prompt);
      form.append("size", "1024x1536");
      form.append("n", "1");
      referenceImages.forEach((ref, index) => {
        form.append("image[]", new Blob([ref.bytes], { type: ref.mimeType }), `ref-${index + 1}.${extensionForMime(ref.mimeType)}`);
      });
      response = await fetchImpl(`${baseUrl}/images/edits`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` },
        body: form,
      });
    } else {
      response = await fetchImpl(`${baseUrl}/images/generations`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          prompt,
          size: "1024x1536",
          n: 1,
        }),
      });
    }
    if (!response.ok) throw new Error(`OPENAI_IMAGE_HTTP_${response.status}`);
    const payload = await response.json();
    const first = payload?.data?.[0];
    if (first?.b64_json) {
      return {
        bytes: Buffer.from(first.b64_json, "base64"),
        contentType: "image/png",
        provider: "openai",
        model,
      };
    }
    if (first?.url) {
      const imgRes = await fetchImpl(first.url);
      if (!imgRes.ok) throw new Error(`OPENAI_IMAGE_DOWNLOAD_HTTP_${imgRes.status}`);
      return {
        bytes: Buffer.from(await imgRes.arrayBuffer()),
        contentType: imgRes.headers.get("content-type") || "image/png",
        provider: "openai",
        model,
      };
    }
    throw new Error("OPENAI_IMAGE_EMPTY");
  }

  if (provider === "flux") {
    if (!env.FLUX_API_KEY || !env.FLUX_API_URL) throw new Error("FLUX_CONFIG_MISSING");
    const model = preset?.model || env.IMAGE_GEN_MODEL || "flux-pro-1.1";
    const response = await fetchImpl(env.FLUX_API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.FLUX_API_KEY}`,
        "x-key": env.FLUX_API_KEY,
      },
      body: JSON.stringify({
        prompt,
        width: 768,
        height: 1024,
        model,
      }),
    });
    if (!response.ok) throw new Error(`FLUX_IMAGE_HTTP_${response.status}`);
    const payload = await response.json();
    const b64 = payload?.image_base64 || payload?.b64_json;
    if (b64) {
      return {
        bytes: Buffer.from(b64, "base64"),
        contentType: "image/png",
        provider: "flux",
        model,
      };
    }
    if (payload?.url) {
      const imgRes = await fetchImpl(payload.url);
      if (!imgRes.ok) throw new Error(`FLUX_IMAGE_DOWNLOAD_HTTP_${imgRes.status}`);
      return {
        bytes: Buffer.from(await imgRes.arrayBuffer()),
        contentType: imgRes.headers.get("content-type") || "image/png",
        provider: "flux",
        model,
      };
    }
    throw new Error("FLUX_IMAGE_EMPTY");
  }

  throw new Error(`UNSUPPORTED_IMAGE_PROVIDER_${provider}`);
}

export async function generateCardArt({
  weeklySet,
  card,
  customPrompt = null,
  dataDir,
  fetchImpl = fetch,
  env = process.env,
}) {
  const preset = normalizeStylePreset(weeklySet.stylePreset);
  // Final prompt = the set's shared system prompt + this card's reference.
  // card.artPrompt stores only the per-card reference; a legacy full prompt
  // (already starting with the shared style text) is used as-is.
  const reference = String(customPrompt || card.artPrompt || "").trim();
  const shared = buildSharedArtSystemPrompt(preset);
  const textPrompt = !reference
    ? buildCardArtPrompt(preset, card)
    : preset.stylePrompt && reference.startsWith(preset.stylePrompt.slice(0, 48))
      ? reference
      : [shared, reference].filter(Boolean).join("\n");

  // Likeness photos are searched online per generation (latest news first);
  // a search failure never blocks the drawing, it is recorded in artMeta.
  let likeness = { refs: [], verified: false, errors: [] };
  if (env.LIKENESS_SEARCH !== "off") {
    try {
      likeness = await findLikenessReferences({
        nameHe: card.speakerNameHe,
        nameEn: card.speakerNameEn,
        sourceUrl: card.sourceUrl || null,
        fetchImpl,
        env,
      });
    } catch (error) {
      likeness.errors.push(String(error?.message || error));
    }
  }
  const styleRefs = await loadStyleReferences(preset);
  const prompt = [
    describeReferenceImages({ likenessCount: likeness.refs.length, styleCount: styleRefs.length }),
    textPrompt,
    likeness.faceDescription ? `His/her face, as seen in the reference photos (draw exactly this face): ${likeness.faceDescription}` : "",
  ].filter(Boolean).join("\n");
  const generated = await callImageProvider({
    prompt,
    preset,
    referenceImages: [...likeness.refs, ...styleRefs],
    fetchImpl,
    env,
  });
  const stored = await storeGeneratedArt({
    bytes: generated.bytes,
    contentType: generated.contentType,
    setId: weeklySet.id,
    cardId: card.id,
    dataDir,
    fetchImpl,
    env,
  });
  return {
    // Keep the stored prompt as the per-card reference (what Step 2 shows/edits);
    // the full combined prompt is recorded in artMeta for audit.
    artPrompt: reference || buildCardArtReference(card),
    artUrl: stored.url,
    artStatus: "generated",
    artMeta: {
      provider: generated.provider,
      model: generated.model,
      storage: stored.storage,
      styleAnchorUrl: preset.styleAnchorUrl,
      themeName: preset.themeName,
      finalPrompt: prompt,
      likenessRefs: likeness.refs.map(({ imageUrl, pageUrl, origin, verified }) => ({ imageUrl, pageUrl, origin, verified })),
      likenessVerified: likeness.verified,
      faceDescription: likeness.faceDescription || "",
      likenessErrors: likeness.errors.slice(0, 8),
      styleReferences: styleRefs.map((ref) => ref.name),
      generatedAt: new Date().toISOString(),
    },
  };
}

export async function uploadCustomCardArt({
  setId,
  cardId,
  dataUrl,
  dataDir,
  fetchImpl = fetch,
  env = process.env,
}) {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || "").trim());
  if (!match) throw new Error("INVALID_IMAGE_DATA_URL");
  const contentType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (bytes.length > 6 * 1024 * 1024) throw new Error("IMAGE_TOO_LARGE");
  const stored = await storeGeneratedArt({
    bytes,
    contentType,
    setId,
    cardId,
    dataDir,
    fetchImpl,
    env,
  });
  return {
    artUrl: stored.url,
    artStatus: "approved",
    artMeta: {
      provider: "manual-upload",
      storage: stored.storage,
      uploadedAt: new Date().toISOString(),
    },
  };
}
