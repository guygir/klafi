function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function rarityStars(rarity) {
  const r = String(rarity || "");
  if (r.startsWith("Rare")) return "★★★";
  if (r.startsWith("Uncommon")) return "★★";
  return "★";
}

function renderLikenessRefs(card) {
  const meta = card.artMeta;
  if (!meta?.generatedAt) return "";
  const refs = Array.isArray(meta.likenessRefs) ? meta.likenessRefs : [];
  if (!refs.length) {
    return `<p class="work-note danger-text">לא נמצאו תמונות ייחוס של ${escapeHtml(card.speakerNameHe)} — הדמיון עלול להיות חלש. כדאי ליצור מחדש או להעלות איור ידני.</p>`;
  }
  return `<div class="pipeline-likeness-refs">
    <small>תמונות ייחוס לדמיון (${meta.likenessVerified ? "סוננו אוטומטית" : "לא סוננו — לבדוק שזה האדם הנכון"}):</small>
    <div class="pipeline-likeness-row">
      ${refs.map((ref) => `<a href="${escapeHtml(ref.pageUrl)}" target="_blank" rel="noopener" title="${escapeHtml(ref.origin)}"><img src="${escapeHtml(ref.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></a>`).join("")}
    </div>
    ${meta.faceDescription ? `<small dir="ltr">${escapeHtml(meta.faceDescription)}</small>` : ""}
  </div>`;
}

export function initStudioPipeline({ request, showToast, refreshCatalog, renderCardPreview }) {
  const state = {
    loaded: false,
    filter: "pending",
    candidates: [],
    runs: [],
    speakerCounts: {},
    partyCounts: {},
    parties: [],
    sets: [],
    selectedSetId: null,
    defaultStylePreset: null,
    busy: false,
  };

  const els = {
    quotesSection: document.querySelector("#studio-pipeline-quotes"),
    setsSection: document.querySelector("#studio-pipeline-sets"),
    scrapeSummary: document.querySelector("#pipeline-scrape-summary"),
    candFilter: document.querySelector("#pipeline-cand-filter"),
    runScrape: document.querySelector("#pipeline-run-scrape"),
    toggleAdd: document.querySelector("#pipeline-toggle-add"),
    addForm: document.querySelector("#pipeline-add-quote-form"),
    addParty: document.querySelector("#pipeline-add-party"),
    candidatesList: document.querySelector("#pipeline-candidates-list"),
    setSelect: document.querySelector("#pipeline-set-select"),
    composeCount: document.querySelector("#pipeline-compose-count"),
    composeSet: document.querySelector("#pipeline-compose-set"),
    styleForm: document.querySelector("#pipeline-style-form"),
    saveStyle: document.querySelector("#pipeline-save-style"),
    generateAllArt: document.querySelector("#pipeline-generate-all-art"),
    publishBar: document.querySelector("#pipeline-publish-bar"),
    publishBlockers: document.querySelector("#pipeline-publish-blockers"),
    publishSet: document.querySelector("#pipeline-publish-set"),
    setCards: document.querySelector("#pipeline-set-cards"),
  };

  if (!els.quotesSection || !els.setsSection) {
    return { hydrate: async () => {} };
  }

  function partyOptionsMarkup(selectedId) {
    const opts = [`<option value="">ללא מפלגה</option>`];
    for (const p of state.parties) {
      opts.push(`<option value="${escapeHtml(p.id)}" ${p.id === selectedId ? "selected" : ""}>${escapeHtml(p.displayNameHe)}</option>`);
    }
    return opts.join("");
  }

  function partyById(id) {
    return state.parties.find((p) => p.id === id) || null;
  }

  function renderScrapeSummary() {
    if (!els.scrapeSummary) return;
    const latest = state.runs[0];
    if (!latest) {
      els.scrapeSummary.textContent = "טרם הורצה סריקה אוטומטית. לחצו על 'הרצת סריקה יומית' או הוסיפו ציטוט ידנית.";
      return;
    }
    const when = new Date(latest.finishedAt || latest.startedAt).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" });
    els.scrapeSummary.textContent = `סריקה אחרונה: ${when} · ${latest.sourcesFetched} מקורות · ${latest.articlesScanned} כתבות · ${latest.candidatesInserted} ציטוטים חדשים (${latest.duplicatesSkipped} כפילויות סוננו)${latest.errors?.length ? ` · ${latest.errors.length} שגיאות` : ""}`;
  }

  function renderCandidates() {
    if (!els.candidatesList) return;
    if (els.addParty) els.addParty.innerHTML = partyOptionsMarkup("");
    const visible = state.filter === "all"
      ? state.candidates
      : state.candidates.filter((c) => c.status === state.filter);
    if (!visible.length) {
      els.candidatesList.innerHTML = `<p class="work-note">אין ציטוטים בסטטוס הנבחר.</p>`;
      return;
    }
    els.candidatesList.innerHTML = visible.map((cand) => {
      const spCount = state.speakerCounts[cand.speakerNameHe] || 0;
      const pCount = state.partyCounts[cand.partyId] || 0;
      const coverageLabel = `כיסוי: ${spCount} קלפים לדובר · ${pCount} למפלגה · עדיפות ${Math.round(cand.coverageScore || 0)}`;
      return `<article class="pipeline-cand-card status-${escapeHtml(cand.status)}" data-cand-id="${escapeHtml(cand.id)}">
        <div class="pipeline-cand-head">
          <div>
            <strong>${escapeHtml(cand.speakerNameHe)}</strong>
            <span class="status-chip">${escapeHtml(cand.status)}</span>
            <span class="status-chip">${escapeHtml(cand.quoteStatus || "exact")}</span>
            ${cand.cardKind === "moment" ? `<span class="status-chip">רגע</span>` : ""}
            <span class="pipeline-coverage-chip">${escapeHtml(coverageLabel)}</span>
          </div>
          <a href="${escapeHtml(cand.sourceUrl)}" target="_blank" rel="noopener">${escapeHtml(cand.publisher || "מקור")} ↗</a>
        </div>
        <div class="pipeline-cand-fields">
          <label>ציטוט לקלף
            <textarea data-field="displayText" rows="2">${escapeHtml(cand.displayText)}</textarea>
          </label>
          <div class="pipeline-inline-row">
            <label>מפלגה <select data-field="partyId">${partyOptionsMarkup(cand.partyId)}</select></label>
            <label>סטטוס ציטוט
              <select data-field="quoteStatus">
                ${["exact", "shortened", "disputed"].map((s) => `<option value="${s}" ${cand.quoteStatus === s ? "selected" : ""}>${s}</option>`).join("")}
              </select>
            </label>
          </div>
          ${cand.rationaleHe ? `<p class="work-note">למה יוחס לדובר/ת: ${escapeHtml(cand.rationaleHe)}</p>` : ""}
          <label>הקשר בעברית <input data-field="contextHe" value="${escapeHtml(cand.contextHe)}" /></label>
          <label>רמז סצנה לאיור <input data-field="suggestedScene" value="${escapeHtml(cand.suggestedScene)}" /></label>
        </div>
        <div class="pipeline-cand-actions">
          <button type="button" class="primary-action" data-cand-action="approved">אישור לסט השבועי ✓</button>
          <button type="button" class="secondary-action" data-cand-action="save">שמירת עריכה</button>
          <button type="button" class="secondary-action" data-cand-action="hold">המתנה</button>
          <button type="button" class="secondary-action danger" data-cand-action="rejected">דחייה ✕</button>
        </div>
      </article>`;
    }).join("");
  }

  function selectedSet() {
    return state.sets.find((s) => s.id === state.selectedSetId) || state.sets[0] || null;
  }

  function renderSets() {
    if (!els.setSelect) return;
    if (!state.sets.length) {
      els.setSelect.innerHTML = `<option value="">אין עדיין סטים שבועיים</option>`;
      if (els.styleForm) els.styleForm.hidden = true;
      if (els.publishBar) els.publishBar.hidden = true;
      if (els.setCards) els.setCards.innerHTML = `<p class="work-note">אשרו ציטוטים בתור היומי למעלה ולאחר מכן לחצו "בניית סט שבועי מציטוטים מאושרים".</p>`;
      return;
    }
    if (!state.selectedSetId || !state.sets.some((s) => s.id === state.selectedSetId)) {
      state.selectedSetId = state.sets[0].id;
    }
    els.setSelect.innerHTML = state.sets.map((s) => (
      `<option value="${escapeHtml(s.id)}" ${s.id === state.selectedSetId ? "selected" : ""}>${escapeHtml(s.nameHe)} (${escapeHtml(s.status)} · ${(s.cards || []).length} קלפים)</option>`
    )).join("");

    const set = selectedSet();
    if (!set) return;
    const preset = set.stylePreset || state.defaultStylePreset || {};
    if (els.styleForm) {
      els.styleForm.hidden = false;
      els.styleForm.elements.nameHe.value = set.nameHe || "";
      els.styleForm.elements.packWeight.value = set.packWeight ?? 30;
      els.styleForm.elements.themeName.value = preset.themeName || "";
      els.styleForm.elements.provider.value = preset.provider || "auto";
      els.styleForm.elements.model.value = preset.model || "";
      els.styleForm.elements.styleAnchorUrl.value = preset.styleAnchorUrl || "";
      els.styleForm.elements.visualContext.value = preset.visualContext || "";
      els.styleForm.elements.paletteNotes.value = preset.paletteNotes || "";
      els.styleForm.elements.stylePrompt.value = preset.stylePrompt || "";
      els.styleForm.elements.negativePrompt.value = preset.negativePrompt || "";
    }

    if (els.publishBar && els.publishBlockers && els.publishSet) {
      els.publishBar.hidden = false;
      const check = set.publishCheck || { ok: false, blockers: [] };
      if (set.status === "published") {
        els.publishBlockers.innerHTML = `<strong class="publish-live-tag">הסט פורסם וחי במשחק ✓</strong> · פורסם בתאריך ${escapeHtml(new Date(set.publishedAt).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" }))}`;
        els.publishSet.disabled = true;
        els.publishSet.textContent = "פורסם במשחק החי ✓";
      } else if (check.ok) {
        els.publishBlockers.innerHTML = `<strong class="publish-ready-tag">כל ${(set.cards || []).length} הקלפים מאושרים ומוכנים לפרסום!</strong>`;
        els.publishSet.disabled = false;
        els.publishSet.textContent = "פרסום הסט למשחק החי";
      } else {
        els.publishBlockers.innerHTML = `<strong>שער פרסום חסום (${check.blockers.length} סעיפים):</strong><ul>${check.blockers.slice(0, 6).map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>`;
        els.publishSet.disabled = true;
        els.publishSet.textContent = "פרסום הסט למשחק החי";
      }
    }

    if (els.setCards) {
      els.setCards.innerHTML = (set.cards || []).map((card) => {
        const party = partyById(card.partyId);
        const pip = party?.pip || "#1B3A6B";
        return `<article class="pipeline-sheet-item art-${escapeHtml(card.artStatus)}" data-set-card-id="${escapeHtml(card.id)}">
          ${typeof renderCardPreview === "function"
            ? `<div class="pipeline-card-real">${renderCardPreview(card, set)}<span class="pipeline-art-badge">${escapeHtml(card.artStatus)}</span></div>`
            : `<div class="pipeline-card-mockup" style="--card-pip:${escapeHtml(pip)}">
            <div class="pipeline-card-art">
              ${card.artUrl
                ? `<img src="${escapeHtml(card.artUrl)}" alt="${escapeHtml(card.speakerNameHe)}" />`
                : `<div class="pipeline-art-placeholder">ממתין ליצירת איור</div>`}
              <span class="pipeline-art-badge">${escapeHtml(card.artStatus)}</span>
            </div>
            <div class="pipeline-card-meta">
              <div class="pipeline-card-top">
                <span class="pipeline-card-code">${escapeHtml(card.displayCode)}</span>
                <span class="pipeline-card-stars">${rarityStars(card.rarity)}</span>
              </div>
              <strong>${escapeHtml(card.speakerNameHe)}${card.cardKind === "moment" ? " · רגע" : ""}</strong>
              <small>${escapeHtml(party?.displayNameHe || card.partyId || set.nameHe)}</small>
              <blockquote>״${escapeHtml(card.quoteText)}״</blockquote>
            </div>
          </div>`}
          <div class="pipeline-card-controls">
            <label>התייחסות לקלף הזה בלבד (הפוליטיקאי + סצנה מהציטוט) — פרומפט המערכת המשותף של הסט יצורף אוטומטית
              <textarea data-card-field="artPrompt" rows="3">${escapeHtml(card.artPrompt)}</textarea>
            </label>
            <div class="pipeline-card-btn-row">
              <button type="button" class="primary-action" data-card-action="approve-art" ${card.artUrl ? "" : "disabled"}>אישור איור ✓</button>
              <button type="button" class="secondary-action" data-card-action="regen-art">יצירה מחדש (API)</button>
              <label class="secondary-action pipeline-upload-label">
                העלאת איור ידני
                <input type="file" accept="image/png,image/jpeg,image/webp" data-card-upload="${escapeHtml(card.id)}" hidden />
              </label>
            </div>
            <div class="pipeline-card-links">
              ${card.sourceUrl ? `<a href="${escapeHtml(card.sourceUrl)}" target="_blank" rel="noopener">בדיקת מקור ↗</a>` : `<span class="danger-text">חסר מקור!</span>`}
              ${card.artMeta?.model ? `<small>${escapeHtml(card.artMeta.provider || "")} · ${escapeHtml(card.artMeta.model)}</small>` : ""}
            </div>
            ${renderLikenessRefs(card)}
          </div>
        </article>`;
      }).join("");
    }
  }

  async function hydrate() {
    try {
      const [candRes, setsRes] = await Promise.all([
        request("/api/studio/pipeline/candidates?status=all&limit=200"),
        request("/api/studio/pipeline/sets?status=all"),
      ]);
      state.candidates = candRes.candidates || [];
      state.runs = candRes.runs || [];
      state.speakerCounts = candRes.speakerCounts || {};
      state.partyCounts = candRes.partyCounts || {};
      state.parties = candRes.parties || [];
      state.defaultStylePreset = candRes.defaultStylePreset || setsRes.defaultStylePreset || null;
      state.sets = setsRes.sets || [];
      state.loaded = true;
      renderScrapeSummary();
      renderCandidates();
      renderSets();
    } catch {
      // Studio key may not be active yet
    }
  }

  els.candFilter?.addEventListener("change", () => {
    state.filter = els.candFilter.value;
    renderCandidates();
  });

  els.toggleAdd?.addEventListener("click", () => {
    if (els.addForm) els.addForm.hidden = !els.addForm.hidden;
  });

  els.addForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(els.addForm);
    try {
      await request("/api/studio/pipeline/candidates", {
        method: "POST",
        body: JSON.stringify({
          speakerNameHe: form.get("speakerNameHe"),
          partyId: form.get("partyId"),
          publisher: form.get("publisher"),
          sourceUrl: form.get("sourceUrl"),
          displayText: form.get("displayText"),
          contextHe: form.get("contextHe"),
          suggestedScene: form.get("suggestedScene"),
          status: "pending",
        }),
      });
      els.addForm.reset();
      els.addForm.hidden = true;
      showToast("הציטוט נוסף לתור היומי.");
      await hydrate();
    } catch {
      showToast("לא הצלחנו לשמור את הציטוט (בדקו URL ושדות חובה).");
    }
  });

  els.runScrape?.addEventListener("click", async () => {
    els.runScrape.disabled = true;
    showToast("מריצים סריקת חדשות וציטוטים…");
    try {
      const res = await request("/api/studio/pipeline/scrape", {
        method: "POST",
        body: JSON.stringify({ maxArticles: 16 }),
      });
      showToast(`הסריקה הושלמה: ${res.inserted} ציטוטים חדשים נוספו${res.unverifiedSkipped ? ` · ${res.unverifiedSkipped} ציטוטים סוננו (דובר מחוץ לרשימה או ייחוס לא מאומת)` : ""}.`);
      await hydrate();
    } catch (error) {
      showToast(`שגיאה בסריקה: ${error?.message || "בדקו מפתחות API בשרת"}`);
    } finally {
      els.runScrape.disabled = false;
    }
  });

  els.candidatesList?.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-cand-action]");
    if (!btn) return;
    const cardEl = btn.closest("[data-cand-id]");
    if (!cardEl) return;
    const id = cardEl.dataset.candId;
    const action = btn.dataset.candAction;
    const patch = {
      displayText: cardEl.querySelector("[data-field='displayText']")?.value?.trim(),
      partyId: cardEl.querySelector("[data-field='partyId']")?.value ?? "",
      quoteStatus: cardEl.querySelector("[data-field='quoteStatus']")?.value ?? "exact",
      contextHe: cardEl.querySelector("[data-field='contextHe']")?.value?.trim() ?? "",
      suggestedScene: cardEl.querySelector("[data-field='suggestedScene']")?.value?.trim() ?? "",
    };
    if (action !== "save") patch.status = action;
    btn.disabled = true;
    try {
      await request(`/api/studio/pipeline/candidates/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      showToast(action === "approved" ? "אושר למאגר השבועי ✓" : action === "rejected" ? "הציטוט נדחה." : "השינויים נשמרו.");
      await hydrate();
    } catch {
      showToast("לא הצלחנו לעדכן את הציטוט.");
    } finally {
      btn.disabled = false;
    }
  });

  els.setSelect?.addEventListener("change", () => {
    state.selectedSetId = els.setSelect.value;
    renderSets();
  });

  els.composeSet?.addEventListener("click", async () => {
    els.composeSet.disabled = true;
    try {
      const targetCount = Number(els.composeCount?.value) || 10;
      const res = await request("/api/studio/pipeline/sets/compose", {
        method: "POST",
        body: JSON.stringify({ targetCount }),
      });
      state.selectedSetId = res.set?.id || null;
      showToast(`נבנתה טיוטת סט: ${res.set?.nameHe} (${res.set?.cards?.length || 0} קלפים).`);
      await hydrate();
    } catch (error) {
      showToast(error?.message === "NO_APPROVED_CANDIDATES"
        ? "אין ציטוטים מאושרים! אשרו קודם ציטוטים בשלב 1."
        : "לא הצלחנו ליצור טיוטת סט.");
    } finally {
      els.composeSet.disabled = false;
    }
  });

  els.saveStyle?.addEventListener("click", async () => {
    const set = selectedSet();
    if (!set || !els.styleForm) return;
    els.saveStyle.disabled = true;
    try {
      const f = els.styleForm.elements;
      await request(`/api/studio/pipeline/sets/${encodeURIComponent(set.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          nameHe: f.nameHe.value,
          packWeight: Number(f.packWeight.value) || 30,
          rebuildPrompts: Boolean(f.rebuildPrompts.checked),
          stylePreset: {
            themeName: f.themeName.value,
            provider: f.provider.value,
            model: f.model.value,
            styleAnchorUrl: f.styleAnchorUrl.value,
            visualContext: f.visualContext.value,
            paletteNotes: f.paletteNotes.value,
            stylePrompt: f.stylePrompt.value,
            negativePrompt: f.negativePrompt.value,
          },
        }),
      });
      showToast("סגנון הסט השבועי נשמר.");
      await hydrate();
    } catch {
      showToast("לא הצלחנו לשמור את הגדרות הסגנון.");
    } finally {
      els.saveStyle.disabled = false;
    }
  });

  els.generateAllArt?.addEventListener("click", async () => {
    const set = selectedSet();
    if (!set) return;
    els.generateAllArt.disabled = true;
    showToast("מייצרים איורים באמצעות Image API…");
    try {
      const res = await request(`/api/studio/pipeline/sets/${encodeURIComponent(set.id)}/generate-art`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showToast(`נוצרו ${res.generatedCount || 0} איורים${res.errors?.length ? ` (${res.errors.length} שגיאות)` : ""}.`);
      await hydrate();
    } catch (error) {
      showToast(`יצירת האמנות נכשלה: ${error?.message || "בדקו מפתח Image API בשרת"}`);
    } finally {
      els.generateAllArt.disabled = false;
    }
  });

  els.setCards?.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-card-action]");
    if (!btn) return;
    const set = selectedSet();
    const cardEl = btn.closest("[data-set-card-id]");
    if (!set || !cardEl) return;
    const cardId = cardEl.dataset.setCardId;
    const action = btn.dataset.cardAction;
    const artPrompt = cardEl.querySelector("[data-card-field='artPrompt']")?.value || "";
    btn.disabled = true;
    try {
      if (action === "approve-art") {
        await request(`/api/studio/pipeline/sets/${encodeURIComponent(set.id)}/cards/${encodeURIComponent(cardId)}`, {
          method: "PATCH",
          body: JSON.stringify({ artStatus: "approved", artPrompt }),
        });
        showToast("האיור אושר ✓");
      } else if (action === "regen-art") {
        showToast("מייצר גרסה חדשה לקלף…");
        await request(`/api/studio/pipeline/sets/${encodeURIComponent(set.id)}/generate-art`, {
          method: "POST",
          body: JSON.stringify({ cardId, artPrompt }),
        });
        showToast("גרסת איור חדשה מוכנה לבדיקה.");
      }
      await hydrate();
    } catch (error) {
      showToast(`שגיאה בפעולה: ${error?.message || "נסו שוב"}`);
    } finally {
      btn.disabled = false;
    }
  });

  els.setCards?.addEventListener("change", async (event) => {
    const input = event.target.closest("[data-card-upload]");
    if (!input || !input.files?.[0]) return;
    const set = selectedSet();
    const cardId = input.dataset.cardUpload;
    if (!set || !cardId) return;
    const file = input.files[0];
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("READ_FAILED"));
      reader.readAsDataURL(file);
    });
    try {
      await request(`/api/studio/pipeline/sets/${encodeURIComponent(set.id)}/cards/${encodeURIComponent(cardId)}/upload-art`, {
        method: "POST",
        body: JSON.stringify({ dataUrl }),
      });
      showToast("האיור הידני הועלה ואושר ✓");
      await hydrate();
    } catch {
      showToast("העלאת האיור נכשלה (PNG/JPG/WebP עד 6MB).");
    }
  });

  els.publishSet?.addEventListener("click", async () => {
    const set = selectedSet();
    if (!set) return;
    if (!window.confirm(`לפרסם את "${set.nameHe}" למשחק החי עכשיו? הקלפים ייכנסו מיידית לחבילות, לאלבום ולהישגים.`)) return;
    els.publishSet.disabled = true;
    try {
      const res = await request(`/api/studio/pipeline/sets/${encodeURIComponent(set.id)}/publish`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showToast(`הסט פורסם בהצלחה! סך הכל ${res.liveCardsCount} קלפים חיים.`);
      if (typeof refreshCatalog === "function") await refreshCatalog();
      await hydrate();
    } catch (error) {
      showToast(`הפרסום נחסם: ${error?.message || "ודאו שכל הקלפים מאושרים"}`);
    } finally {
      els.publishSet.disabled = false;
    }
  });

  return { hydrate };
}
