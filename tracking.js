/* Central tracking for 1000 Words — Supabase (anonymous student auth).
   No-op until config.js is filled, so the site keeps working offline/local. */
(function () {
  const cfg = window.TRACKING_CONFIG || {};
  const enabled = !!(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase);
  let client = null, user = null, timer = null, lastPayload = null;

  function statusEl() {
    let el = document.getElementById("syncStatus");
    if (!el) {
      el = document.createElement("p");
      el.id = "syncStatus";
      el.style.cssText = "text-align:center;font-weight:800;color:var(--muted,#666);margin:8px 0";
      const card = document.getElementById("reportCard");
      if (card) card.appendChild(el);
    }
    return el;
  }
  function setStatus(msg) { const el = statusEl(); if (el) el.textContent = msg; }

  async function init() {
    if (!enabled) { setStatus("التتبّع المركزي غير مفعّل بعد — تقدّمك محفوظ على هذا الجهاز."); return false; }
    if (client && user) return true;
    client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
    const { data } = await client.auth.getSession();
    if (data.session) { user = data.session.user; return true; }
    const { data: anon, error } = await client.auth.signInAnonymously();
    if (error) { setStatus("تعذّر الاتصال بخادم المتابعة — تقدّمك محفوظ على الجهاز."); return false; }
    user = anon.user;
    return true;
  }

  function studentId(profile) {
    if (!profile.centralId) {
      profile.centralId = (crypto.randomUUID ? crypto.randomUUID()
        : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0, v = c === "x" ? r : (r & 0x3 | 0x8);
            return v.toString(16);
          }));
    }
    return profile.centralId;
  }

  async function syncNow(profile, stats) {
    if (!profile) return;
    lastPayload = { profile, stats };
    if (!(await init())) return;
    const q = profile.quizzes || {};
    let attempts = 0, correct = 0, questions = 0;
    Object.values(q).forEach(x => { attempts += x.attempts||0; correct += x.correct||0; questions += x.questions||0; });
    const row = {
      id: studentId(profile),
      owner: user.id,
      name: profile.name,
      class_name: profile.className,
      learned: profile.learned || [],
      words_count: stats ? stats.words : (profile.learned || []).length,
      completed_days: stats ? stats.completedDays : 0,
      current_day: profile.currentDay || 0,
      quizzes: q,
      quiz_attempts: attempts,
      quiz_avg: questions ? Math.round(correct / questions * 100) : null,
      last_activity: new Date(profile.lastActivity || Date.now()).toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await client.from("students").upsert(row);
    setStatus(error ? "تعذّرت المزامنة الآن — سيُحاول مجددًا." :
      "✅ تقدّمك يصل إلى مستر محمود تلقائيًا.");
  }

  window.CentralTracking = {
    enabled,
    sync(profile, stats) {
      clearTimeout(timer);
      timer = setTimeout(() => syncNow(profile, stats).catch(() => {}), 1200);
    },
    async uploadRecording(profile, word, blob) {
      if (!profile || !blob) return false;
      if (!(await init())) return false;
      await syncNow(profile, lastPayload && lastPayload.stats);
      const ext = (blob.type || "").includes("mp4") ? "m4a"
        : (blob.type || "").includes("ogg") ? "ogg" : "webm";
      const path = user.id + "/" + studentId(profile) + "/" + Date.now() + "-" +
        String(word.word).replace(/[^a-z0-9]+/gi, "-") + "." + ext;
      const up = await client.storage.from("recordings").upload(path, blob, {
        contentType: blob.type || "audio/webm", upsert: false
      });
      if (up.error) { setStatus("تم التسجيل على الجهاز، لكن تعذّر رفعه الآن."); return false; }
      const { error } = await client.from("recordings").insert({
        student_id: studentId(profile), owner: user.id,
        word: word.word, sentence: word.sentence, day: word.day,
        storage_path: path
      });
      setStatus(error ? "رُفع الصوت وتعذّر تسجيله في القائمة." :
        "✅ وصل تسجيلك إلى مستر محمود.");
      return !error;
    }
  };
})();
